#!/usr/bin/env python3
"""Convert original PvZ particle XML to the single full-feature particle schema."""
from __future__ import annotations
import json
import re
from pathlib import Path
from typing import Any
from xml.etree import ElementTree

TRACK_FIELDS = {
    "SystemDuration": "systemDuration",
    "SpawnRate": "spawnRate",
    "SpawnMinActive": "spawnMinActive",
    "SpawnMaxActive": "spawnMaxActive",
    "SpawnMaxLaunched": "spawnMaxLaunched",
    "EmitterRadius": "emitterRadius",
    "EmitterOffsetX": "emitterOffsetX",
    "EmitterOffsetY": "emitterOffsetY",
    "EmitterBoxX": "emitterBoxX",
    "EmitterBoxY": "emitterBoxY",
    "EmitterSkewX": "emitterSkewX",
    "EmitterSkewY": "emitterSkewY",
    "EmitterPath": "emitterPath",
    "ParticleDuration": "particleDuration",
    "SystemRed": "systemRed",
    "SystemGreen": "systemGreen",
    "SystemBlue": "systemBlue",
    "SystemAlpha": "systemAlpha",
    "SystemBrightness": "systemBrightness",
    "LaunchSpeed": "launchSpeed",
    "LaunchAngle": "launchAngle",
    "ParticleRed": "particleRed",
    "ParticleGreen": "particleGreen",
    "ParticleBlue": "particleBlue",
    "ParticleAlpha": "particleAlpha",
    "ParticleBrightness": "particleBrightness",
    "ParticleSpinAngle": "particleSpinAngle",
    "ParticleSpinSpeed": "particleSpinSpeed",
    "ParticleScale": "particleScale",
    "ParticleStretch": "particleStretch",
    "CollisionReflect": "collisionReflect",
    "CollisionSpin": "collisionSpin",
    "AnimationRate": "animationRate",
    "ClipTop": "clipTop",
    "ClipBottom": "clipBottom",
    "ClipLeft": "clipLeft",
    "ClipRight": "clipRight",
}

FLAG_FIELDS = {
    "RandomLaunchSpin": "randomLaunchSpin",
    "AlignLaunchSpin": "alignLaunchSpin",
    "ParticleLoops": "particleLoops",
    "SystemLoops": "systemLoops",
    "RandomStartTime": "randomStartTime",
    "ParticlesDontFollow": "particlesDontFollow",
    "Additive": "additive",
    "Animated": "animated",
    # A flash over the whole screen in the particle's color (IceTrap's IceFlash, Doom's DoomFlash).
    "FullScreen": "fullScreen",
}

FIELD_TYPES = {
    "Friction": "friction",
    "Acceleration": "acceleration",
    "Attractor": "attractor",
    "MaxVelocity": "max-velocity",
    "Velocity": "velocity",
    "Position": "position",
    "SystemPosition": "system-position",
    "GroundConstraint": "ground-constraint",
    "Shake": "shake",
    "Circle": "circle",
    "Away": "away",
}

CURVES = {'Linear': 'linear', 'EaseIn': 'ease-in', 'EaseOut': 'ease-out',
          'EaseInOutWeak': 'ease-in-out', 'FastInOutWeak': 'fast-in-out', 'Bounce': 'bounce'}

NUMBER = r"[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?"
PVZ_TRACK_TOKEN_RE = re.compile(
    rf"\s*(?P<value>\[[^\]]+\]|{NUMBER})(?:,(?P<time>{NUMBER}))?(?:\s+(?P<curve>EaseInOutWeak|FastInOutWeak|EaseIn|EaseOut|Bounce|Linear)\b)?"
)


def normalize_number(value: float) -> int | float:
    return int(value) if value.is_integer() else value


def parse_pvz_track(text: str | None, default: float = 0.0) -> dict[str, Any]:
    """Parse the original PvZ XML form: [low high],time."""
    if not text or not text.strip():
        return {"nodes": [{"time": 0, "low": default, "high": default}]}

    nodes: list[dict[str, Any]] = []
    position = 0
    while position < len(text):
        if not text[position:].strip():
            break
        match = PVZ_TRACK_TOKEN_RE.match(text, position)
        if not match:
            raise ValueError(f"invalid PvZ particle track: {text!r}")
        token = match.group("value")
        values = [float(value) for value in re.findall(NUMBER, token)]
        if len(values) not in (1, 2):
            raise ValueError(f"unsupported PvZ particle track value: {token!r}")
        node = {
            "time": None,
            "low": normalize_number(values[0]),
            "high": normalize_number(values[-1]),
        }
        distribution = re.sub(NUMBER, '', token).strip('[] ')
        if distribution:
            if distribution not in CURVES:
                raise ValueError(f'unsupported PvZ particle distribution: {distribution}')
            node['distribution'] = CURVES[distribution]
        if match.group('curve'):
            node['curve'] = CURVES[match.group('curve')]
        if match.group("time") is not None:
            node["time"] = normalize_number(round(float(match.group("time")) * 0.01, 10))
        nodes.append(node)
        position = match.end()

    if text[position:].strip():
        raise ValueError(f"invalid PvZ particle track: {text!r}")
    _fill_track_times(nodes)
    return {"nodes": nodes}


def _fill_track_times(nodes: list[dict[str, Any]]) -> None:
    block_start = 0
    previous_time = 0.0
    while block_start < len(nodes):
        explicit = next(
            (index for index in range(block_start, len(nodes)) if nodes[index]["time"] is not None),
            len(nodes),
        )
        next_time = float(nodes[explicit]["time"]) if explicit < len(nodes) else 1.0
        missing_count = explicit - block_start
        for offset in range(missing_count):
            if missing_count == 1 and block_start == 0:
                ratio = 0.0
            elif missing_count == 1:
                ratio = 1.0
            else:
                ratio = offset / (missing_count - 1)
            nodes[block_start + offset]["time"] = normalize_number(
                previous_time + (next_time - previous_time) * ratio
            )
        if explicit == len(nodes):
            break
        previous_time = next_time
        block_start = explicit + 1


def load_image_grid_metadata(resources_xml: Path) -> dict[str, dict[str, int]]:
    if not resources_xml.exists():
        return {}

    root = ElementTree.fromstring(resources_xml.read_text(encoding="utf-8", errors="ignore"))
    image_grids: dict[str, dict[str, int]] = {}
    for image_node in root.findall(".//Image"):
        image_id = image_node.attrib.get("id")
        if not image_id:
            continue
        grid: dict[str, int] = {}
        if image_node.attrib.get("cols"):
            grid["imageColumns"] = int(image_node.attrib["cols"])
        if image_node.attrib.get("rows"):
            grid["imageRows"] = int(image_node.attrib["rows"])
        if grid:
            image_grids[image_id.upper()] = grid
    return image_grids


def strip_image_prefix(raw: str) -> str:
    return raw.removeprefix("IMAGE_REANIM_").removeprefix("IMAGE_")


def parse_bool(text: str | None) -> bool:
    return text is None or text.strip().lower() not in {"0", "false", "no", "off"}


def build_particle(source: Path, content_id: str, namespace: str = "pvz",
                   image_grids: dict[str, dict[str, int]] | None = None) -> dict[str, Any]:
    root = ElementTree.fromstring(f"<root>{source.read_text(encoding='utf-8')}</root>")
    grids = image_grids if image_grids is not None else load_image_grid_metadata(source.parent.parent / "properties/resources.xml")
    emitters = []
    for node in root.findall("Emitter"):
        image = strip_image_prefix((node.findtext("Image") or "").strip())
        if not image:
            continue
        grid = grids.get(image.upper(), grids.get("IMAGE_" + image.upper(), {}))
        frames = int(node.findtext("ImageFrames") or 1)
        columns, rows = grid.get("imageColumns", frames), grid.get("imageRows", 1)
        if min(frames, columns, rows) <= 0:
            raise ValueError("particle image grid must be positive")
        emitter = {
            "sprite": f"{namespace}:{image.lower()}", "columns": columns, "rows": rows,
            "firstFrame": min(rows - 1, max(0, int(node.findtext("ImageRow") or 0))) * columns + min(columns - 1, max(0, int(node.findtext("ImageCol") or 0))),
            "frameCount": frames,
        }
        if node.findtext("Name"):
            emitter["name"] = node.findtext("Name").strip()
        if node.findtext("EmitterType"):
            emitter["emitterType"] = node.findtext("EmitterType").strip().lower()
        for xml_name, key in FLAG_FIELDS.items():
            if node.find(xml_name) is not None:
                emitter[key] = parse_bool(node.findtext(xml_name))
        for xml_name, key in TRACK_FIELDS.items():
            if node.find(xml_name) is not None:
                emitter[key] = parse_pvz_track(node.findtext(xml_name))
        for xml_name, key in (("Field", "fields"), ("SystemField", "systemFields")):
            emitter[key] = [{
                "type": FIELD_TYPES.get((field.findtext("FieldType") or "").strip(), "unknown"),
                "x": parse_pvz_track(field.findtext("X") or field.findtext("x")),
                "y": parse_pvz_track(field.findtext("Y") or field.findtext("y")),
            } for field in node.findall(xml_name)]
        emitters.append(emitter)
    return {"schemaVersion": 3, "id": content_id, "emitters": emitters}


def write_particle(source: Path, output: Path, content_id: str, namespace: str = "pvz",
                   image_grids: dict[str, dict[str, int]] | None = None) -> dict[str, Any]:
    data = build_particle(source, content_id, namespace, image_grids)
    _write(output, data)
    return data


def _write(output: Path, data: dict[str, Any]) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8", newline="\n")


#: Effects made for water where the original has none: (the effect, the plain one, its pool version, the effect made, the
#: ticks emitters of it last, by name, where not the pool version's). The Newspaper Zombie's head and glasses going under
#: (the original never lets it into water, and Zombie::DropHead gives it PARTICLE_ZOMBIE_NEWSPAPER_HEAD wherever it is):
#: the glasses fly off faster, so they take 70 ticks to start to fade as far down as the head does in 50, and go under.
POOL_VERSIONS = [("zombienewspaperhead", "zombiehead", "zombieheadpool", "zombienewspaperheadpool", {"Glasses": 70})]


def pool_version(effect: dict[str, Any], plain: dict[str, Any], pool: dict[str, Any], content_id: str,
                 durations: dict[str, int] | None = None) -> dict[str, Any]:
    """
    `effect` as it is in water, made as the original makes `pool` of `plain` (PARTICLE_ZOMBIE_HEAD_POOL of
    PARTICLE_ZOMBIE_HEAD, of one emitter each): every emitter of it takes the pool one's settings where the two differ
    (no ground nor bounce, a shorter life, a fade, a shift), leaving those out the pool one has not, and keeps its own
    picture, name and the rest (the glasses flying off faster than the head). One named in `durations` lasts that long.
    """
    [plain_emitter], [pool_emitter] = plain["emitters"], pool["emitters"]
    changed = {key for key in (plain_emitter.keys() | pool_emitter.keys()) - {"name", "sprite"}
               if plain_emitter.get(key) != pool_emitter.get(key)}
    emitters = [{**{key: value for key, value in emitter.items() if key not in changed},
                 **{key: pool_emitter[key] for key in changed if key in pool_emitter}} for emitter in effect["emitters"]]
    for emitter in emitters:
        if emitter.get("name") in (durations or {}):
            emitter["systemDuration"] = parse_pvz_track(str(durations[emitter["name"]]))
    return {**effect, "id": content_id, "emitters": emitters}


def _track(*nodes: tuple) -> dict[str, Any]:
    """A track of (time, low, high[, curve]) nodes."""
    return {"nodes": [{"time": node[0], "low": node[1], "high": node[2], **({"curve": node[3]} if len(node) > 3 else {})} for node in nodes]}


#: Effects made of the original's pictures where it has none. The bobsled's wreck: differs from the original, whose leader draws
#: it as it crashes (Zombie::DrawBobsledReanim's PHASE_BOBSLED_CRASHING), a particle of its own going as that does over
#: its 150 ticks: left at half a crashing team's speed (0.23 to 0.37 a tick) and 50 px more easing out, coming down 5 px
#: over the first half of them, and fading out over the last 30.
MADE_EFFECTS: dict[str, dict[str, Any]] = {
    "bobsledwreck": {"emitters": [{
        "sprite": "pvz:zombie_bobsled4", "columns": 1, "rows": 1, "firstFrame": 0, "frameCount": 1,
        "systemDuration": _track((0, 150, 150)), "particleDuration": _track((0, 150, 150)),
        "spawnMinActive": _track((0, 1, 1)), "spawnMaxLaunched": _track((0, 1, 1)),
        "launchAngle": _track((0, 270, 270)), "launchSpeed": _track((0, 11.5, 18.5)),
        "particleAlpha": _track((0, 1, 1), (0.8, 1, 1), (1, 0, 0)),
        "fields": [{"type": "position", "x": _track((0, 0, 0, "ease-out"), (1, -50, -50)), "y": _track((0, 0, 0), (0.5, 5, 5), (1, 5, 5))}],
        "systemFields": [],
    }]},
}


def convert_directory(src_dir: Path, dst_dir: Path,
                      resources_xml: Path | None = None) -> int:
    grids = load_image_grid_metadata(resources_xml or src_dir.parent / "properties/resources.xml")
    sources = sorted(src_dir.glob("*.xml"))
    built = {}
    for source in sources:
        built[source.stem.lower()] = write_particle(source, dst_dir / (source.stem.lower() + ".json"), "pvz:" + source.stem.lower(), image_grids=grids)
    for name, plain, pool, made, durations in POOL_VERSIONS:
        _write(dst_dir / f"{made}.json", pool_version(built[name], built[plain], built[pool], f"pvz:{made}", durations))
    for made, effect in MADE_EFFECTS.items():
        _write(dst_dir / f"{made}.json", {"schemaVersion": 3, "id": f"pvz:{made}", **effect})
    return len(sources) + len(POOL_VERSIONS) + len(MADE_EFFECTS)
