import json
import math
import re
from xml.etree import ElementTree
from pathlib import Path
from typing import Any

from .images import content_sprite_name


QUALIFIED_ID = re.compile(r"^[a-z0-9][a-z0-9_-]*:[a-z0-9][a-z0-9_./-]*$")


def get_float(xml_elem: ElementTree.Element, tag: str) -> float | None:
    node = xml_elem.find(tag)
    if node is not None and node.text and node.text.strip():
        try:
            return float(node.text)
        except ValueError:
            return None
    return None


def get_string(xml_elem: ElementTree.Element, tag: str) -> str | None:
    node = xml_elem.find(tag)
    if node is not None and node.text:
        return node.text.strip()
    return None


def load_animation_config(path: Path | None = None) -> dict[str, Any]:
    from . import ANIMATION_CONFIG
    return json.loads((path or ANIMATION_CONFIG).read_text(encoding='utf-8'))


def load_anim_xml(xml_dir: Path, anim_name: str) -> ElementTree.Element:
    file_path = xml_dir / f"{anim_name}.reanim"
    with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
        raw = f.read()
    root = ElementTree.fromstring(f"<root>{raw}</root>")
    return root


def parse_track_data(track_node: ElementTree.Element) -> tuple[str, int, list[dict[str, Any]]]:
    name_node = track_node.find('name')
    if name_node is None or name_node.text is None:
        raise ValueError(
            "Track is missing required <name> element or it has no text")
    name = name_node.text.strip()
    if not name:
        raise ValueError("Track name must not be empty")

    curr = {
        'x': 0.0, 'y': 0.0, 'sx': 1.0, 'sy': 1.0,
        'kx': 0.0, 'ky': 0.0, 'alpha': 1.0, 'image': None,
        'frameIndex': 0
    }
    is_active = True
    frames = []
    t_nodes = track_node.findall('t')
    duration = len(t_nodes)

    if duration > 0:
        f_init = get_float(t_nodes[0], 'f')
        if f_init == -1:
            is_active = False

    for i, frame_node in enumerate(t_nodes):
        curr['frameIndex'] = i

        f_val = get_float(frame_node, 'f')
        if f_val == 0:
            is_active = True
        elif f_val == -1:
            is_active = False

        def update_tag(tag, key):
            val = get_float(frame_node, tag)
            if val is not None:
                curr[key] = val

        update_tag('x', 'x')
        update_tag('y', 'y')
        update_tag('sx', 'sx')
        update_tag('sy', 'sy')
        update_tag('kx', 'kx')
        update_tag('ky', 'ky')
        update_tag('a', 'alpha')

        val_i = get_string(frame_node, 'i')
        if val_i is not None:
            if not val_i.startswith('IMAGE_REANIM_'):
                raise ValueError(f"Unexpected image format: {val_i}")
            # Match the converted file names, e.g. 'Tanglekelp_arm 8' -> tanglekelp_arm_8.png.
            curr['image'] = content_sprite_name(val_i.replace('IMAGE_REANIM_', '', 1))

        if is_active:
            frames.append(curr.copy())

    return name, duration, frames


def warn_missing_track(anim_name: str, node_name: str, track_name: str, usage: str) -> None:
    print(
        f"[reanim] WARN: {anim_name}.{node_name} {usage} track '{track_name}' "
        "not found; skipping it"
    )


def get_animation_data(
    tracks: dict[str, dict[str, Any]],
    source_anim_name: str,
    node_name: str,
    anim_name: str,
    fps: int,
) -> dict[str, Any] | None:
    anim_track = tracks.get(anim_name)
    if anim_track is None:
        warn_missing_track(source_anim_name, node_name, anim_name, "animation")
        return None

    start_frame, end_frame = None, None
    for frame in anim_track['frames']:
        if frame is not None:
            if start_frame is None:
                start_frame = frame['frameIndex']
            end_frame = frame['frameIndex']

    if start_frame is None or end_frame is None:
        print(
            f"[reanim] WARN: {source_anim_name}.{node_name} animation track "
            f"'{anim_name}' has no active frames; skipping it"
        )
        return None

    return {
        'fps': fps,
        'duration': end_frame - start_frame + 1,
        'startFrame': start_frame,
        'endFrame': end_frame,
    }


def get_slot_data(
    tracks: dict[str, dict[str, Any]],
    source_anim_name: str,
    node_name: str,
    slot_name: str,
) -> dict[str, Any] | None:
    slot_track = tracks.get(slot_name)
    if slot_track is None:
        warn_missing_track(source_anim_name, node_name, slot_name, "slot")
        return None
    return {
        'frames': [
            {
                'frameIndex': frame['frameIndex'],
                'x': frame['x'],
                'y': frame['y'],
                'sx': frame['sx'],
                'sy': frame['sy'],
                'kx': frame['kx'],
                'ky': frame['ky'],
            }
            for frame in slot_track['frames']
        ]
    }


def resolve_animation_config(config: dict[str, Any], xml: ElementTree.Element) -> dict[str, Any]:
    markers = [track.findtext('name') for track in xml.findall('track')
               if (track.findtext('name') or '').startswith('anim_')]
    return {name: {'slots': [], 'animations': list(markers), **settings}
            for name, settings in config.items()}


def get_anim_nodes(
    source_anim_name: str,
    anim_info: dict[str, Any],
    anim_xml: ElementTree.Element,
) -> dict[str, Any]:
    anim_info = resolve_animation_config(anim_info, anim_xml)
    fps_node = anim_xml.find('fps')
    fps = int(fps_node.text) if fps_node is not None and fps_node.text else 12

    tracks: dict[str, dict[str, Any]] = {}
    anim_duration = None

    def unique_track_name(track_name: str) -> str:
        if track_name not in tracks:
            return track_name

        index = 2
        while f"{track_name}_{index}" in tracks:
            index += 1
        return f"{track_name}_{index}"

    for z, t_node in enumerate(anim_xml.findall('track')):
        track_name, track_duration, track_frames = parse_track_data(t_node)
        resolved_track_name = unique_track_name(track_name)
        tracks[resolved_track_name] = {
            'frames': track_frames,
            'zIndex': z
        }
        if anim_duration is None:
            anim_duration = track_duration
        elif track_duration != anim_duration:
            raise ValueError(
                f"Track '{track_name}' has duration {track_duration} which differs from expected {anim_duration}.")

    if anim_duration is None:
        raise ValueError(
            "No tracks found in XML, cannot determine animation duration.")

    anim_nodes = {}
    for node_name, node_info in anim_info.items():
        anim_names = node_info['animations']
        slot_names = node_info.get('slots', [])

        animations = {}
        for anim_name in anim_names:
            anim_data = get_animation_data(
                tracks,
                source_anim_name,
                node_name,
                anim_name,
                fps,
            )
            if anim_data is not None:
                animations[anim_name] = anim_data

        if not animations:
            animations = {
                'default': {
                    'fps': fps,
                    'duration': anim_duration,
                    'startFrame': 0,
                    'endFrame': anim_duration - 1
                }
            }
        slots = {}
        for slot_name in slot_names:
            slot_data = get_slot_data(
                tracks,
                source_anim_name,
                node_name,
                slot_name,
            )
            if slot_data is not None:
                slots[slot_name] = slot_data

        anim_ranges = [
            (anim_data['startFrame'], anim_data['endFrame'])
            for anim_data in animations.values()
        ]

        def filter_frames_in_range(track_data: dict[str, Any]) -> list[dict[str, Any]]:
            filtered = []
            for frame in track_data['frames']:
                fi = frame['frameIndex']
                for start, end in anim_ranges:
                    if start <= fi <= end:
                        filtered.append(frame)
                        break
            return filtered

        related_tracks = {}
        for k, v in tracks.items():
            filtered = filter_frames_in_range(v)
            if filtered:
                related_tracks[k] = {
                    'frames': filtered,
                    'zIndex': v['zIndex']
                }

        anim_nodes[node_name] = {
            'animations': animations,
            'slots': slots,
            'tracks': related_tracks
        }

    return anim_nodes


def plant_display_nodes(seed_id: int, nodes: dict) -> list[dict]:
    """The same pose selection and attachments drive live displays and offline packet caches."""
    parts = []
    for node, config in nodes.items():
        if node == 'glow':
            continue
        animations = list(config['animations'])
        if not animations:
            continue
        if node == 'body':
            clip = {4: 'anim_armed', 9: 'anim_bigidle', 44: 'anim_idle'}.get(seed_id, 'anim_idle')
            if clip not in animations:
                clip = animations[0]
            body = {'name': node, 'animation': clip}
            packet_clip = {9: 'anim_idle', 19: 'anim_idle_aquarium'}.get(seed_id)
            if packet_clip in animations and packet_clip != clip:
                body['packetAnimation'] = packet_clip
            parts.append(body)
            continue
        clip = next((name for name in animations if 'idle' in name or 'blink' in name.lower()), animations[0])
        if node.startswith('head'):
            parent = 'body'
            track = 'anim_stem' if 'anim_stem' in nodes[parent]['slots'] else f'anim_{node}'
            if track not in nodes[parent]['slots']:
                track = 'anim_idle'
        elif node in ('backHead', 'backFace'):
            parent, track = 'body', 'anim_idle'
        elif node.startswith('face'):
            suffix = node.removeprefix('face')
            parent = f'head{suffix}' if f'head{suffix}' in nodes else 'body'
            track = f'anim_face{suffix}'
            if track not in nodes[parent]['slots']:
                track = next(iter(nodes[parent]['slots']), 'anim_idle')
        else:
            continue
        parts.append({'name': node, 'animation': clip, 'parent': parent, 'track': track, 'blink': 'blink' in clip.lower()})
    if seed_id == 18:
        order = ['body', 'head1', 'face1', 'head3', 'face3', 'head2', 'face2']
        parts.sort(key=lambda item: order.index(item['name']))
    return parts


def build_reanim_clip(
    source: Path,
    anim_info: dict[str, Any],
    node_id: str,
    clip_id: str,
    content_id: str,
    available_sprites: set[str],
    namespace: str = "pvz",
    *,
    nodes: dict[str, Any] | None = None,
    made: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    The clip `clip_id` of the node, or with `made` (a node's `madeClips` entry, `clip_id` its `from`) a new clip made from
    it: `made.hiddenTrackPrefixes` left out besides the node's, `made.sprites` (content image names) swapped, its body
    still by `made.still` (still_tracks), `made.borrowedTracks` put in (borrowed_tracks), and played backwards with
    `made.reverse` (reversed_tracks).
    """
    if not QUALIFIED_ID.fullmatch(content_id):
        raise ValueError(f"invalid reanim id: {content_id}")
    if nodes is None:
        root = ElementTree.fromstring(f"<root>{source.read_text(encoding='utf-8')}</root>")
        nodes = get_anim_nodes(source.stem, anim_info, root)
    node = nodes.get(node_id)
    if node is None:
        raise ValueError(f"unknown reanim node: {node_id}")
    clip = node["animations"].get(clip_id)
    if clip is None:
        raise ValueError(f"unknown reanim clip: {node_id}/{clip_id}")

    fps = clip["fps"]
    start = clip["startFrame"]
    end = clip["endFrame"]
    node_tracks = node["tracks"]
    made_from = anim_info[node_id].get("madeTracks", {}).get(clip_id)
    if made_from is not None:
        node_tracks = {**node_tracks, **made_tracks(node, clip_id, made_from)}
    made = made or {}
    if "still" in made:
        node_tracks = still_tracks({**node, "tracks": node_tracks}, clip_id, made["still"])
    if "borrowedTracks" in made:
        node_tracks = {**node_tracks, **borrowed_tracks({**node, "tracks": node_tracks}, clip_id, made["borrowedTracks"])}
    if made.get("reverse"):
        node_tracks = reversed_tracks({**node, "tracks": node_tracks}, clip_id)
    hidden = [*anim_info[node_id].get("hiddenTrackPrefixes", []), *made.get("hiddenTrackPrefixes", [])]
    swaps = made.get("sprites", {})
    only = anim_info[node_id].get("onlyTracks")
    tracks = []
    missing_sprites: set[str] = set()
    for track_id, track in sorted(node_tracks.items(), key=lambda item: (item[1]["zIndex"], item[0])):
        if any(track_id.startswith(prefix) for prefix in hidden):
            continue
        if only is not None and track_id not in only:
            continue
        frames = [frame for frame in track["frames"] if start <= frame["frameIndex"] <= end]
        if not frames:
            continue
        keyframes = []
        previous = None
        for frame in frames:
            if previous is not None and frame["frameIndex"] > previous["frameIndex"] + 1:
                keyframes.append(_legacy_frame(previous, previous["frameIndex"] + 1, start, fps, None))
            name = content_sprite_name(frame["image"]) if frame["image"] else None
            sprite = f"{namespace}:{swaps.get(name, name)}" if name else None
            if sprite is not None and sprite not in available_sprites:
                missing_sprites.add(sprite)
            keyframes.append(_legacy_frame(frame, frame["frameIndex"], start, fps, sprite))
            previous = frame
        if previous is not None and previous["frameIndex"] < end:
            keyframes.append(_legacy_frame(previous, previous["frameIndex"] + 1, start, fps, None))
        tracks.append({"id": track_id, "zIndex": track["zIndex"], "keyframes": keyframes})

    if missing_sprites:
        raise ValueError(f"missing sprite references: {', '.join(sorted(missing_sprites))}")
    # Reanimation::DrawRenderGroup draws the shield and over-shield groups after every normal track, in this order.
    # A clip without frames on one of these tracks (the eat clip's door arm) simply leaves it out.
    draw_last = [track for track_id in anim_info[node_id].get("drawLastTracks", [])
                 for track in tracks if track["id"] == track_id]
    if draw_last:
        top = max(track["zIndex"] for track in tracks)
        for offset, track in enumerate(draw_last, start=1):
            track["zIndex"] = top + offset
        tracks.sort(key=lambda track: (track["zIndex"], track["id"]))
    return {
        "schemaVersion": 3,
        "id": content_id,
        "fps": fps,
        "durationSeconds": (end - start + 1) / fps,
        "tracks": tracks,
    }


def _transform_matrix(frame: dict[str, Any]) -> list[list[float]]:
    """Reanimation's MatrixFromTransform: a frame's skews (degrees), scales and place as a 2x3 matrix."""
    kx, ky = -math.radians(frame["kx"]), -math.radians(frame["ky"])
    return [
        [math.cos(kx) * frame["sx"], math.sin(ky) * frame["sy"], frame["x"]],
        [-math.sin(kx) * frame["sx"], math.cos(ky) * frame["sy"], frame["y"]],
    ]


def _compose(a: list[list[float]], b: list[list[float]]) -> list[list[float]]:
    return [[a[i][0] * b[0][j] + a[i][1] * b[1][j] + (a[i][2] if j == 2 else 0) for j in range(3)] for i in range(2)]


def _invert(m: list[list[float]]) -> list[list[float]]:
    (a, b, c), (d, e, f) = m
    det = a * e - b * d
    return [[e / det, -b / det, (b * f - c * e) / det], [-d / det, a / det, (c * d - a * f) / det]]


def _transform_of(m: list[list[float]]) -> dict[str, float]:
    """The frame fields of a matrix MatrixFromTransform makes, its scales taken as positive."""
    (a, b, x), (d, e, y) = m
    return {
        "x": x, "y": y, "sx": math.hypot(a, d), "sy": math.hypot(b, e),
        "kx": -math.degrees(math.atan2(-d, a)), "ky": -math.degrees(math.atan2(b, e)),
    }


def made_tracks(node: dict[str, Any], clip_id: str, made: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """
    Tracks the clip `clip_id` has no frames of, made from another clip of the node (`made.from`): each of `made.tracks`
    is put where it is in that clip against `made.against`, at the frame whose `_ground` is nearest the made frame's
    (the first of those), on the clip's own `against`. The screen door zombie swims with its door so, from its walk:
    the original's swim has no door, as the original never lets it into water.
    """
    animations, tracks = node["animations"], node["tracks"]
    target, source = animations[clip_id], animations[made["from"]]

    def by_frame(track_id: str) -> dict[int, dict[str, Any]]:
        if track_id not in tracks:
            raise ValueError(f"made track needs '{track_id}'")
        return {frame["frameIndex"]: frame for frame in tracks[track_id]["frames"]}

    ground, against = by_frame("_ground"), by_frame(made["against"])
    sources = range(source["startFrame"], source["endFrame"] + 1)
    result = {}
    for track_id in made["tracks"]:
        frames_of = by_frame(track_id)
        frames = []
        for index in range(target["startFrame"], target["endFrame"] + 1):
            step = min(sources, key=lambda candidate: abs(ground[candidate]["x"] - ground[index]["x"]))
            if step not in frames_of:
                raise ValueError(f"'{track_id}' has no frame {step} of '{made['from']}' to make '{clip_id}' from")
            relative = _compose(_invert(_transform_matrix(against[step])), _transform_matrix(frames_of[step]))
            frames.append({**frames_of[step], **_transform_of(_compose(_transform_matrix(against[index]), relative)), "frameIndex": index})
        result[track_id] = {
            "frames": [frame for frame in tracks.get(track_id, {"frames": []})["frames"]
                       if not target["startFrame"] <= frame["frameIndex"] <= target["endFrame"]] + frames,
            "zIndex": tracks[track_id]["zIndex"],
        }
    return result


def _clip_frames(node: dict[str, Any], track_id: str, clip_id: str) -> list[dict[str, Any]]:
    """A track's frames at each of a clip's, which it must all have."""
    clip = node["animations"][clip_id]
    by_frame = {frame["frameIndex"]: frame for frame in node["tracks"].get(track_id, {"frames": []})["frames"]}
    frames = [by_frame.get(index) for index in range(clip["startFrame"], clip["endFrame"] + 1)]
    if None in frames:
        raise ValueError(f"'{track_id}' has no frame {clip['startFrame'] + frames.index(None)} of '{clip_id}' to make a clip by")
    return frames


def _average(frames: list[dict[str, Any]], key: str) -> float:
    return sum(frame[key] for frame in frames) / len(frames)


def _turned(x: float, y: float, degrees: float, dx: float = 0, dy: float = 0) -> list[list[float]]:
    """A turn about a point, and a move."""
    cos, sin = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
    return [[cos, -sin, x - cos * x + sin * y + dx], [sin, cos, y - sin * x - cos * y + dy]]


def _turn(m: list[list[float]]) -> float:
    return math.degrees(math.atan2(m[1][0], m[0][0]))


def _at(m: list[list[float]], point: list[float]) -> tuple[float, float]:
    return m[0][0] * point[0] + m[0][1] * point[1] + m[0][2], m[1][0] * point[0] + m[1][1] * point[1] + m[1][2]


def still_tracks(node: dict[str, Any], clip_id: str, still: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """
    The node's tracks with the clip `clip_id` on a still body, which keeps part of the clip's motion. Its pictures stand as
    they do in frame `still.frame` of the clip `still.from`, but for:

    - those of `still.moving` (track prefixes), which are against the track `still.against` as the clip has them, their
      shape too;
    - those of `still.joints`, in order, each a `track` on another (`on`) by the point `at` of its own picture, with the
      tracks `with` fixed to it: it turns about that point by `keep` of what it turns in the clip against the track `by`
      (its `on` without), from how it stands, or from that turn's average (`rest: average`), and `on` carries it. With
      `slides` the point is where the clip has it on `on`, not where it stands.

    The whole goes with part of what `still.against` does in the clip, from its average: the middle of its picture
    (`still.middle`) by `still.surge` of its way forward and back and `still.bob` of it up and down, turned by `still.lean`
    of its turn about `still.about`. The clip keeps its time and its ground. The football zombie's swim is so made from its
    run, whose body turns 20 degrees every step and kicks its legs out of the water: its arms pump and its hips go as it
    runs, each leg some of the way from the same place, in time with its steps.
    """
    clip, source = node["animations"][clip_id], node["animations"][still["from"]]
    indices, stands, base = range(clip["startFrame"], clip["endFrame"] + 1), source["startFrame"] + still["frame"], still["against"]

    def standing(track_id: str) -> dict[str, Any]:
        frame = next((frame for frame in node["tracks"][track_id]["frames"] if frame["frameIndex"] == stands), None)
        if frame is None:
            raise ValueError(f"'{track_id}' has no frame {stands} of '{still['from']}' to stand as")
        return frame

    def here(track_id: str) -> list[list[list[float]]]:
        return [_transform_matrix(frame) for frame in _clip_frames(node, track_id, clip_id)]

    own, body = here(base), _transform_matrix(standing(base))
    middles, turns = [_at(m, still["middle"]) for m in own], [_turn(m) for m in own]
    mean_x, mean_y, mean_turn = (sum(values) / len(own) for values in ([x for x, _ in middles], [y for _, y in middles], turns))
    leans = [(turn - mean_turn) * still["lean"] for turn in turns]

    # Where each jointed track is, and how far each turns from how it stands, at each of the clip's frames.
    placed: dict[str, list[list[list[float]]]] = {base: [body] * len(own)}
    faced: dict[str, list[float]] = {base: [0.0] * len(own)}
    for joint in still.get("joints", []):
        track, on, by = joint["track"], joint["on"], joint.get("by", joint["on"])
        m, held = _transform_matrix(standing(track)), _transform_matrix(standing(on))
        rest = last = _turn(_compose(_invert(_transform_matrix(standing(by))), m))
        follow = []
        # Its turn followed from frame to frame, so that none of it goes round the other way.
        for mine, theirs in zip(here(track), here(by)):
            turn = _turn(_compose(_invert(theirs), mine))
            last += (turn - last + 180) % 360 - 180
            follow.append(last)
        mean = sum(follow) / len(follow)
        around = round((mean - rest) / 360) * 360
        zero = mean if joint.get("rest") == "average" else rest + around
        faced[track] = [faced[by][at] + (turn - zero) * joint["keep"] for at, turn in enumerate(follow)]
        x, y = _at(m, joint["at"])
        if joint.get("slides"):
            hangs = [_at(_invert(theirs), list(_at(mine, joint["at"]))) for mine, theirs in zip(here(track), here(on))]
        else:
            hangs = [_at(_invert(held), [x, y])] * len(own)
        for part in (track, *joint.get("with", [])):
            stood = _transform_matrix(standing(part))
            placed[part] = []
            for at, carrier in enumerate(placed[on]):
                to_x, to_y = _at(carrier, list(hangs[at]))
                placed[part].append(_compose(_turned(x, y, faced[track][at], to_x - x, to_y - y), stood))

    result = {}
    for track_id, track in node["tracks"].items():
        if not any(frame["image"] for frame in track["frames"] if frame["frameIndex"] in indices):
            result[track_id] = track
            continue
        moving = any(track_id.startswith(prefix) for prefix in still["moving"])
        frames = _clip_frames(node, track_id, clip_id) if moving else [standing(track_id)] * len(indices)
        made = []
        for at, (index, frame) in enumerate(zip(indices, frames)):
            if moving:
                place = _compose(body, _compose(_invert(own[at]), _transform_matrix(frame)))
            else:
                place = placed[track_id][at] if track_id in placed else _transform_matrix(frame)
            move = _turned(*still["about"], leans[at], (middles[at][0] - mean_x) * still["surge"], (middles[at][1] - mean_y) * still["bob"])
            made.append({**frame, **_transform_of(_compose(move, place)), "frameIndex": index})
        result[track_id] = {**track, "frames": [frame for frame in track["frames"] if frame["frameIndex"] not in indices] + made}
    return result


def borrowed_tracks(node: dict[str, Any], clip_id: str, borrowed: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """
    Tracks of another clip of the node (`borrowed.from`) put in the clip `clip_id`: each of `borrowed.tracks` steps
    through its frames there once every `borrowed.every` frames of the clip, from the start, held still. It is put
    against `borrowed.against`'s average place in the clip as it is on average against that track's in its own. The tube
    swimmers' eat in water so has the swim's foam under the tube at the swim's pace (the eat plays at three times its
    frame rate): the original's eat has none, as its zombies eat in water with the foam clipped away.
    """
    tracks, target, every = node["tracks"], node["animations"][clip_id], borrowed.get("every", 1)

    def average(track_id: str, clip: str) -> tuple[float, float]:
        frames = _clip_frames(node, track_id, clip)
        return _average(frames, "x"), _average(frames, "y")

    (here_x, here_y), (there_x, there_y) = average(borrowed["against"], clip_id), average(borrowed["against"], borrowed["from"])
    result = {}
    for track_id in borrowed["tracks"]:
        own = _clip_frames(node, track_id, borrowed["from"])
        own_x, own_y = average(track_id, borrowed["from"])
        x, y = here_x + own_x - there_x, here_y + own_y - there_y
        frames = [{**own[(index - target["startFrame"]) // every % len(own)], "x": x, "y": y, "frameIndex": index}
                  for index in range(target["startFrame"], target["endFrame"] + 1)]
        result[track_id] = {
            "frames": [frame for frame in tracks[track_id]["frames"]
                       if not target["startFrame"] <= frame["frameIndex"] <= target["endFrame"]] + frames,
            "zIndex": tracks[track_id]["zIndex"],
        }
    return result


def reversed_tracks(node: dict[str, Any], clip_id: str) -> dict[str, dict[str, Any]]:
    """Every track's frames of the clip `clip_id` in the other order, its last frame first (the snorkel zombie going back down: anim_uptoeat at a rate of -24)."""
    clip = node["animations"][clip_id]
    start, end = clip["startFrame"], clip["endFrame"]
    return {
        track_id: {**track, "frames": sorted(
            ({**frame, "frameIndex": start + end - frame["frameIndex"]} if start <= frame["frameIndex"] <= end else frame for frame in track["frames"]),
            key=lambda frame: frame["frameIndex"])}
        for track_id, track in node["tracks"].items()
    }


def _legacy_frame(
    frame: dict[str, Any],
    frame_index: int,
    start_frame: int,
    fps: int,
    sprite: str | None,
) -> dict[str, Any]:
    return {
        "timeSeconds": (frame_index - start_frame) / fps,
        "x": frame["x"],
        "y": frame["y"],
        "scaleX": frame["sx"],
        "scaleY": frame["sy"],
        "skewX": frame["kx"],
        "skewY": frame["ky"],
        "alpha": frame["alpha"],
        "sprite": sprite,
        "interpolation": "linear",
    }
