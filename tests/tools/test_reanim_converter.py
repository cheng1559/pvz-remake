import unittest
from pathlib import Path
from xml.etree import ElementTree

import sys

sys.path.insert(0, str(Path(__file__).parents[2] / "tools"))

from pvz.reanim import build_reanim_clip, parse_track_data, get_anim_nodes


class ReanimConverterTest(unittest.TestCase):

    def test_marker_discovery_preserves_explicit_clip_selection(self):
        xml = ElementTree.fromstring('<root><fps>10</fps>\n<track><name>anim_idle</name><t><f>0</f></t><t/><t><f>-1</f></t></track>\n<track><name>anim_shoot</name><t><f>-1</f></t><t/><t><f>0</f></t></track>\n<track><name>body</name><t><i>IMAGE_REANIM_BODY</i></t><t/><t/></track></root>')
        automatic = get_anim_nodes('example', {'body': {}}, xml)
        explicit = get_anim_nodes('example', {'body': {'slots': [], 'animations': ['anim_idle', 'anim_shoot']}}, xml)
        self.assertEqual(automatic, explicit)
        selected = get_anim_nodes('example', {'body': {'animations': ['anim_idle']}}, xml)
        self.assertEqual(list(selected['body']['animations']), ['anim_idle'])

    def test_track_images_use_converted_file_names(self):
        track = ElementTree.fromstring('<track><name>arm</name><t><i>IMAGE_REANIM_TANGLEKELP_ARM 8</i></t></track>')
        self.assertEqual(parse_track_data(track)[2][0]["image"], "tanglekelp_arm_8")

    def test_extracts_one_clip_with_zero_based_seconds(self):
        source = Path(__file__).parents[2] / "tests" / "fixtures" / "reanim" / "phase2.reanim"
        data = build_reanim_clip(
            source,
            {"body": {"animations": ["back"], "slots": []}},
            "body",
            "back",
            "pvz:phase2_clip",
            {"pvz:phase2_checker"},
        )
        self.assertEqual([data["schemaVersion"], data["fps"], data["durationSeconds"]], [3, 10, 0.2])
        self.assertEqual([track["id"] for track in data["tracks"]], ["back", "face"])
        self.assertEqual(data["tracks"][0]["keyframes"][0]["timeSeconds"], 0)

    def test_excludes_configured_hidden_track_prefixes(self):
        source = Path(__file__).parents[2] / "tests" / "fixtures" / "reanim" / "phase2.reanim"
        data = build_reanim_clip(
            source,
            {"body": {"animations": ["back"], "slots": [], "hiddenTrackPrefixes": ["face"]}},
            "body",
            "back",
            "pvz:back",
            {"pvz:phase2_checker"},
        )
        self.assertNotIn("face", {track["id"] for track in data["tracks"]})

    # A walk (frames 0-1) and a swim (2-3) on one ground, a body that turns a quarter in the swim's second frame, a door
    # held 3 right and 4 down of the body in the walk (4 right in its second frame) and none in the swim, and foam.
    SWIMMER = (
        '<fps>10</fps>'
        '<track><name>anim_walk</name><t><f>0</f></t><t/><t><f>-1</f></t><t/></track>'
        '<track><name>anim_swim</name><t><f>-1</f></t><t/><t><f>0</f></t><t/></track>'
        '<track><name>_ground</name><t><x>0</x></t><t><x>10</x></t><t><x>0</x></t><t><x>10</x></t></track>'
        '<track><name>body</name><t><x>0</x><y>0</y><i>IMAGE_REANIM_BODY</i></t><t><x>1</x></t>'
        '<t><x>10</x><y>2</y></t><t><x>12</x><kx>90</kx><ky>90</ky></t></track>'
        '<track><name>door</name><t><x>3</x><y>4</y><i>IMAGE_REANIM_DOOR</i></t><t><x>5</x></t><t><f>-1</f></t><t/></track>'
        '<track><name>foam</name><t><f>-1</f></t><t/><t><f>0</f><i>IMAGE_REANIM_FOAM</i></t><t/></track>'
    )

    def swimmer_clip(self, settings):
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "swimmer.reanim"
            source.write_text(self.SWIMMER, encoding="utf-8")
            return build_reanim_clip(source, {"body": {"animations": ["anim_walk", "anim_swim"], **settings}}, "body", "anim_swim",
                                     "pvz:swimmer_swim", {"pvz:body", "pvz:door", "pvz:foam"})

    def test_made_tracks_hold_their_place_against_a_track_at_the_other_clips_same_step(self):
        data = self.swimmer_clip({"madeTracks": {"anim_swim": {"from": "anim_walk", "against": "body", "tracks": ["door"]}}})
        door = next(track for track in data["tracks"] if track["id"] == "door")
        frames = [(round(key["x"], 6), round(key["y"], 6), round(key["skewX"], 6), key["sprite"]) for key in door["keyframes"]]
        # On the swim's body: 3 right and 4 down of (10, 2); the next step's 4 right and 4 down of (12, 2) turned a
        # quarter, so 4 left and 4 down, turned with it.
        self.assertEqual(frames, [(13, 6, 0, "pvz:door"), (8, 6, 90, "pvz:door")])

    def test_only_tracks_exports_those_tracks_alone(self):
        data = self.swimmer_clip({"onlyTracks": ["foam"]})
        self.assertEqual([track["id"] for track in data["tracks"]], ["foam"])

    # An eat (frames 0-3) with legs and a dry tube 1 left of its start on average, and a swim (4-5) with a wet tube 1
    # right and 1 down and foam 2 right and 10 down of it on average.
    EATER = (
        '<fps>10</fps>'
        '<track><name>anim_eat</name><t><f>0</f></t><t/><t/><t/><t><f>-1</f></t><t/></track>'
        '<track><name>anim_swim</name><t><f>-1</f></t><t/><t/><t/><t><f>0</f></t><t/></track>'
        '<track><name>leg</name><t><i>IMAGE_REANIM_LEG</i></t><t/><t/><t/><t/><t/></track>'
        '<track><name>tube</name><t><x>0</x><i>IMAGE_REANIM_TUBE</i></t><t/><t><x>-2</x></t><t/>'
        '<t><x>1</x><y>1</y><i>IMAGE_REANIM_TUBE_WET</i></t><t/></track>'
        '<track><name>foam</name><t><f>-1</f></t><t/><t/><t/><t><f>0</f><x>2</x><y>10</y><i>IMAGE_REANIM_FOAM1</i></t>'
        '<t><x>4</x><y>12</y><i>IMAGE_REANIM_FOAM2</i></t></track>'
    )

    def test_made_clips_hide_swap_and_borrow_tracks_held_where_they_are_on_average_against_a_track(self):
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "eater.reanim"
            source.write_text(self.EATER, encoding="utf-8")
            made = {"from": "anim_eat", "hiddenTrackPrefixes": ["leg"], "sprites": {"tube": "tube_wet"},
                    "borrowedTracks": {"from": "anim_swim", "every": 2, "against": "tube", "tracks": ["foam"]}}
            data = build_reanim_clip(source, {"body": {"animations": ["anim_eat", "anim_swim"]}}, "body", "anim_eat",
                                     "pvz:eater_swim_eat", {"pvz:leg", "pvz:tube", "pvz:tube_wet", "pvz:foam1", "pvz:foam2"},
                                     made=made)
        tracks = {track["id"]: track["keyframes"] for track in data["tracks"]}
        self.assertEqual(sorted(tracks), ["anim_eat", "foam", "tube"])
        self.assertEqual({key["sprite"] for key in tracks["tube"]}, {"pvz:tube_wet"})
        # The swim's two foam frames, each for two of the eat's, all 2 right and 10 down of the eat's tube on average.
        self.assertEqual([(key["sprite"], key["x"], key["y"]) for key in tracks["foam"]],
                         [("pvz:foam1", 1, 10), ("pvz:foam1", 1, 10), ("pvz:foam2", 1, 10), ("pvz:foam2", 1, 10)])
        self.assertEqual(data["durationSeconds"], 0.4)

    # A clip (frames 0-1): its arm reaches out with a quarter turn, its leg moves. Frame 2 is another clip's.
    WADER = (
        '<fps>10</fps>'
        '<track><name>anim_eat</name><t><f>0</f></t><t/><t><f>-1</f></t></track>'
        '<track><name>anim_idle</name><t><f>-1</f></t><t/><t><f>0</f></t></track>'
        '<track><name>leg</name><t><x>1</x><y>2</y><i>IMAGE_REANIM_LEG</i></t><t><x>3</x><y>4</y></t><t><x>50</x><y>60</y></t></track>'
        '<track><name>arm</name><t><x>10</x><y>0</y><kx>0</kx><ky>0</ky><i>IMAGE_REANIM_ARM</i></t><t><x>20</x><y>0</y><kx>90</kx><ky>90</ky></t><t/></track>'
    )

    def wader(self, made):
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "wader.reanim"
            source.write_text(self.WADER, encoding="utf-8")
            data = build_reanim_clip(source, {"body": {"animations": ["anim_eat", "anim_idle"]}}, "body", "anim_eat", "pvz:wader_made",
                                     {"pvz:leg", "pvz:arm"}, made={"from": "anim_eat", **made})
        return {track["id"]: [(round(key["x"], 6), round(key["y"], 6), round(key["skewX"], 6)) for key in track["keyframes"]] for track in data["tracks"]}

    def test_made_clips_play_backwards(self):
        forwards, backwards = self.wader({}), self.wader({"reverse": True})
        self.assertEqual(backwards["arm"], forwards["arm"][::-1])
        self.assertEqual(backwards["leg"], [(3, 4, 0), (1, 2, 0)])

    # A run (frames 0-1): its body goes 20 forward, 40 down and a quarter turn, its arm with it and 4 out from it by then.
    # Standing (2-3) its body is at (5, 30), its head 10 over it.
    RUNNER = (
        '<fps>10</fps>'
        '<track><name>anim_walk</name><t><f>0</f></t><t/><t><f>-1</f></t><t/></track>'
        '<track><name>anim_idle</name><t><f>-1</f></t><t/><t><f>0</f></t><t/></track>'
        '<track><name>_ground</name><t><x>0</x></t><t><x>9</x></t><t/><t/></track>'
        '<track><name>body</name><t><x>0</x><y>0</y><i>IMAGE_REANIM_BODY</i></t><t><x>20</x><y>40</y>{turn}</t>'
        '<t><x>99</x><y>99</y><kx>0</kx><ky>0</ky></t><t><x>5</x><y>30</y></t></track>'
        '<track><name>arm</name><t><x>2</x><y>0</y><i>IMAGE_REANIM_ARM</i></t><t>{arm}</t><t><x>50</x><y>50</y></t><t/></track>'
        '<track><name>head</name><t><x>7</x><y>-9</y><i>IMAGE_REANIM_HEAD</i></t><t/><t/><t><x>5</x><y>20</y><kx>0</kx></t></track>'
    )

    def runner_swim(self, turn='', arm='<x>26</x><y>40</y>', **parts):
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "runner.reanim"
            source.write_text(self.RUNNER.format(turn=turn, arm=arm), encoding="utf-8")
            still = {"from": "anim_idle", "frame": 1, "against": "body", "middle": [0, 0], "moving": ["arm"], "about": [0, 0],
                     "surge": 0, "bob": 0, "lean": 0, **parts}
            data = build_reanim_clip(source, {"body": {"animations": ["anim_walk", "anim_idle"]}}, "body", "anim_walk", "pvz:runner_swim",
                                     {"pvz:body", "pvz:arm", "pvz:head"}, made={"from": "anim_walk", "still": still})
        self.shapes = {track["id"]: [tuple(round(key[name], 6) for name in ("scaleX", "scaleY", "skewX", "skewY")) for key in track["keyframes"]] for track in data["tracks"]}
        return {track["id"]: [(round(key["x"], 6), round(key["y"], 6)) for key in track["keyframes"]] for track in data["tracks"]}

    def test_made_clips_stand_still_as_another_clip_with_the_moving_tracks_as_they_are_against_a_track(self):
        tracks = self.runner_swim()
        self.assertEqual([tracks[track] for track in ("body", "head")], [[(5, 30)] * 2, [(5, 20)] * 2])
        # 2 from the body, then 6.
        self.assertEqual(tracks["arm"], [(7, 30), (11, 30)])
        self.assertEqual([x for x, _ in tracks["_ground"]], [0, 9], "its ground is its own")
        # Half its 10 forward and back of its middle, and a quarter of its 20 up and down; the arm and the head with it.
        tracks = self.runner_swim(surge=0.5, bob=0.25)
        self.assertEqual(tracks["body"], [(0, 25), (10, 35)])
        self.assertEqual(tracks["head"], [(0, 15), (10, 25)])
        self.assertEqual(tracks["arm"], [(2, 25), (16, 35)])

    def test_made_clips_that_stand_still_lean_with_part_of_the_turn_about_a_point(self):
        # It turns 60 degrees; half of it, 15 either way of its middle, about (5, 30): the body stays, the head swings.
        tracks = self.runner_swim(turn='<kx>60</kx><ky>60</ky>', lean=0.5, about=[5, 30])
        self.assertEqual(tracks["body"], [(5, 30)] * 2)
        (left, up), (right, down) = tracks["head"]
        self.assertEqual((round((left + right) / 2, 5), up), (5, down))
        self.assertAlmostEqual(abs(left - 5), 10 * 0.2588190, places=5)

    def test_made_clips_that_stand_still_turn_their_joints_with_part_of_what_they_turn_each_on_the_last(self):
        # A leg (a thigh, and a shin on it) standing straight down from (5, 40), each 10 long. In the run the thigh turns a
        # right angle against the body by its second frame, the shin as much back against the thigh, the long way round 360.
        runner = (
            '<fps>10</fps>'
            '<track><name>anim_walk</name><t><f>0</f></t><t/><t><f>-1</f></t></track>'
            '<track><name>anim_idle</name><t><f>-1</f></t><t/><t><f>0</f></t></track>'
            '<track><name>body</name><t><x>0</x><y>0</y><i>IMAGE_REANIM_BODY</i></t><t/><t><x>5</x><y>30</y></t></track>'
            '<track><name>thigh</name><t><x>1</x><y>2</y><i>IMAGE_REANIM_THIGH</i></t><t><kx>90</kx><ky>90</ky></t><t><x>5</x><y>40</y><kx>0</kx><ky>0</ky></t></track>'
            '<track><name>shin</name><t><x>8</x><y>8</y><i>IMAGE_REANIM_SHIN</i></t><t><kx>360</kx><ky>360</ky></t><t><x>5</x><y>50</y><kx>0</kx><ky>0</ky></t></track>'
        )

        def swim(thigh, shin, **hip):
            import tempfile
            joints = [{"track": "thigh", "on": "body", "at": [0, 0], "keep": thigh, **hip}, {"track": "shin", "on": "thigh", "at": [0, 0], "keep": shin}]
            still = {"from": "anim_idle", "frame": 0, "against": "body", "middle": [0, 0], "moving": [], "about": [0, 0],
                     "surge": 0, "bob": 0, "lean": 0, "joints": joints}
            with tempfile.TemporaryDirectory() as directory:
                source = Path(directory) / "runner.reanim"
                source.write_text(runner, encoding="utf-8")
                data = build_reanim_clip(source, {"body": {"animations": ["anim_walk", "anim_idle"]}}, "body", "anim_walk", "pvz:runner_swim",
                                         {"pvz:body", "pvz:thigh", "pvz:shin"}, made={"from": "anim_walk", "still": still})
            tracks = {track["id"]: track["keyframes"] for track in data["tracks"]}
            places = [[(round(key["x"], 5), round(key["y"], 5)) for key in tracks[track]] for track in ("thigh", "shin")]
            return places + [[round((tracks[track][1]["skewX"] + 180) % 360 - 180, 5) for track in ("thigh", "shin")]]

        # The thigh stays on the body and swings the shin's joint round with it.
        (thigh, shin, turns) = swim(1, 0)
        self.assertEqual((thigh, turns[0]), ([(5, 40)] * 2, 90))
        self.assertEqual((shin[0], abs(shin[1][0] - 5), shin[1][1], turns[1]), ((5, 50), 10, 40, 90), "with it, as it stands on it")
        # The shin alone turns back, half as far; together it ends upright where the thigh takes it.
        self.assertEqual(swim(0, 0.5)[1:], [[(5, 50)] * 2, [0, -45]])
        self.assertEqual(swim(1, 1)[2], [90, 0])
        # A joint that slides is where the run has it on the body, (1, 2), however far it turns.
        self.assertEqual([swim(keep, 0, slides=True)[0] for keep in (0, 1)], [[(6, 32)] * 2] * 2)

    def test_made_clips_that_stand_still_keep_the_shape_of_what_moves(self):
        # Hips the run squashes and shears: against the body just as it has them.
        tracks = self.runner_swim(arm='<x>26</x><y>40</y><sx>0.5</sx><sy>1.5</sy><kx>30</kx><ky>10</ky>')
        self.assertEqual(tracks["arm"], [(7, 30), (11, 30)])
        self.assertEqual([tuple(abs(value) for value in shape) for shape in self.shapes["arm"]], [(1, 1, 0, 0), (0.5, 1.5, 30, 10)])

if __name__ == "__main__":
    unittest.main()
