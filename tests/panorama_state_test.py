"""Asset packing and reconstruction checks; install scripts/requirements-assets.txt."""

from copy import deepcopy
import json
from pathlib import Path
import random
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import pack_panorama_state as packer
import diff_renders

try:
    from PIL import Image, ImageChops
except ImportError:
    Image = None


@unittest.skipIf(Image is None, "Install scripts/requirements-assets.txt for state image tests.")
class StatePackingTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.images = self.root / "panoramas"
        self.images.mkdir()
        self.size = (256, 128)
        self.before = Image.frombytes("RGB", self.size, random.Random(18).randbytes(256 * 128 * 3))
        self.before.save(self.images / "stand_00.png")
        self.base = {
            "schema_version": 1, "projection": "equirectangular", "width": 256, "height": 128,
            "axes": {"east": "+X", "north": "+Y", "up": "+Z"}, "camera_rotation_degrees": [90, 0, 0],
            "state": "default", "locations": {"stand_00": {
                "file": "stand_00.png", "position": [0, 0, 1], "width": 256, "height": 128,
            }},
        }
        self.base_path = self.images / "manifest.json"
        self.base_path.write_text(json.dumps(self.base))
        self.variant = deepcopy(self.base)
        self.variant["state"] = "door_open"
        self.variant["locations"]["stand_00"]["file"] = "stand_00__door_open.png"
        self.variant_path = self.images / "manifest__door_open.json"

    def pack(self, after, **options):
        after.save(self.images / "stand_00__door_open.png")
        self.variant_path.write_text(json.dumps(self.variant))
        report = packer.pack_state(self.base_path, self.variant_path, **options)
        path = self.images / "states/door_open/manifest.json"
        state = json.loads(path.read_bytes())
        entry = state["locations"]["stand_00"]
        if entry["mode"] == "full":
            with Image.open(path.parent / entry["file"]) as image:
                reconstructed = image.convert("RGB")
        else:
            reconstructed = self.before.copy()
            if entry["mode"] == "delta":
                with Image.open(path.parent / entry["atlas"]["file"]) as atlas:
                    for sx, sy, x, y, width, height in entry["tiles"]:
                        reconstructed.paste(atlas.crop((sx, sy, sx + width, sy + height)), (x, y))
        return report, entry, reconstructed

    def test_unchanged_camera_stores_no_image(self):
        report, entry, reconstructed = self.pack(self.before)
        self.assertEqual(entry["mode"], "base")
        self.assertEqual(report["asset_bytes"], 0)
        self.assertIsNone(ImageChops.difference(self.before, reconstructed).getbbox())

    def test_sparse_door_change_is_lossless_and_smaller(self):
        after = self.before.copy()
        after.paste((25, 80, 130), (110, 45, 128, 85))
        report, entry, reconstructed = self.pack(after)
        self.assertEqual(entry["mode"], "delta")
        self.assertIsNone(ImageChops.difference(after, reconstructed).getbbox())
        self.assertLess(report["packed_bytes"], report["original_bytes"] / 10)
        self.assertEqual(report["locations"]["stand_00"]["changed_pixels"], 18 * 40)

    def test_wrap_and_pole_changes_reconstruct_without_a_world_spanning_patch(self):
        after = self.before.copy()
        for box in [(0, 0, 3, 10), (253, 0, 256, 10), (100, 126, 120, 128)]:
            after.paste((4, 7, 9), box)
        _, entry, reconstructed = self.pack(after)
        self.assertEqual(entry["mode"], "delta")
        self.assertEqual(len(entry["tiles"]), 3)
        self.assertTrue(all(tile[4] <= 20 for tile in entry["tiles"]))
        self.assertIsNone(ImageChops.difference(after, reconstructed).getbbox())

    def test_tolerance_has_a_bounded_reconstruction_error(self):
        after = ImageChops.add(self.before, Image.new("RGB", self.size, (2, 2, 2)))
        _, entry, reconstructed = self.pack(after, threshold=2)
        self.assertEqual(entry["mode"], "base")
        self.assertLessEqual(max(high for low, high in ImageChops.difference(after, reconstructed).getextrema()), 2)
        _, exact_entry, exact = self.pack(after, threshold=0)
        self.assertNotEqual(exact_entry["mode"], "base")
        self.assertIsNone(ImageChops.difference(after, exact).getbbox())

    def test_global_change_falls_back_when_atlas_and_metadata_cost_more(self):
        after = Image.new("RGB", self.size, (180, 50, 30))
        _, entry, reconstructed = self.pack(after, tile_size=8)
        self.assertEqual(entry["mode"], "full")
        self.assertIsNone(ImageChops.difference(after, reconstructed).getbbox())

    def test_alignment_and_paths_are_validated_before_publication(self):
        for key, value in [("position", [0, 0, 1.001]), ("file", "../../escape.png"), ("width", 512)]:
            with self.subTest(key=key):
                self.variant["locations"]["stand_00"] = {**self.base["locations"]["stand_00"], key: value}
                with self.assertRaises(ValueError):
                    self.pack(self.before)
                self.assertFalse((self.images / "states.json").exists())

    def test_build_copies_only_referenced_state_assets_and_rejects_stale_base(self):
        if not shutil.which("node"):
            self.skipTest("Node.js is needed for the build integration check.")
        after = self.before.copy()
        after.paste((1, 2, 3), (60, 50, 80, 90))
        _, entry, _ = self.pack(after)
        for file in ["index.html", "style.css", "game.js", "navigation.js", "panorama.js", "panorama-states.js"]:
            (self.root / file).write_text("fixture")
        (self.root / "assets").mkdir()
        (self.root / "assets/fixture.txt").write_text("asset")
        (self.root / "map.mmd").write_text('flowchart LR\nstand_00["Test camera"]\n')
        (self.images / "states/door_open/stale.png").write_text("not referenced")
        result = subprocess.run(["node", str(ROOT / "scripts/build.mjs")], cwd=self.root, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        built = self.root / "dist/panoramas"
        self.assertTrue((built / "states/door_open" / entry["atlas"]["file"]).is_file())
        self.assertFalse((built / "states/door_open/stale.png").exists())
        self.assertFalse((built / "stand_00__door_open.png").exists())
        # Even a JPEG replaced without rewriting its manifest must invalidate patches.
        self.before.paste((90, 90, 90), (0, 0, 5, 5))
        self.before.save(self.images / "stand_00.png")
        result = subprocess.run(["node", str(ROOT / "scripts/build.mjs")], cwd=self.root, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("outdated base image", result.stderr)
        self.assertTrue((built / "states/door_open/manifest.json").is_file())

    def test_standalone_image_cli_supports_tolerance_and_exact_reconstruction(self):
        after = ImageChops.add(self.before, Image.new("RGB", self.size, (2, 2, 2)))
        after.paste((80, 90, 100), (120, 40, 130, 80))
        compare = self.root / "comparison.png"
        after.save(compare)
        output = self.root / "patches"
        result = subprocess.run([
            sys.executable, "-B", str(ROOT / "scripts/diff_renders.py"), "--base", str(self.images / "stand_00.png"),
            "--compare", str(compare), "--output", str(output), "--tolerance", "2",
        ], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("tolerance 2", result.stdout)
        metadata = json.loads((output / "delta.json").read_bytes())
        self.assertEqual(metadata["projection"], "equirectangular")
        restored = self.root / "restored.png"
        diff_renders.reconstruct(output / "delta.json", restored)
        with Image.open(restored) as image:
            self.assertLessEqual(max(high for low, high in ImageChops.difference(image, after).getextrema()), 2)
        diff_renders.diff_images(self.images / "stand_00.png", compare, output, tolerance=0, position=[1, 2, 3], yaw_offset=30)
        diff_renders.reconstruct(output / "delta.json", restored)
        with Image.open(restored) as image:
            self.assertIsNone(ImageChops.difference(image, after).getbbox())
        metadata = json.loads((output / "delta.json").read_bytes())
        self.assertEqual(metadata["sphere"]["camera_position"], [1, 2, 3])
        self.assertEqual(metadata["sphere"]["longitude_at_center_degrees"], 30)

    def test_standalone_flat_images_and_invalid_tolerance(self):
        flat = self.before.crop((0, 0, 200, 100 + 1))
        source = self.root / "flat.png"
        flat.save(source)
        output = self.root / "flat_diff"
        report = diff_renders.diff_images(source, source, output, tolerance=3)
        self.assertEqual(report["projection"], "flat")
        self.assertEqual(report["mode"], "base")
        for tolerance in (-1, 256, 1.5):
            with self.assertRaises(ValueError):
                diff_renders.diff_images(source, source, output, tolerance=tolerance)
        with self.assertRaises(ValueError):
            diff_renders.diff_images(source, source, output, projection="equirectangular")
        source.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "base image has changed"):
            diff_renders.reconstruct(output / "delta.json", self.root / "restored.png")


if __name__ == "__main__":
    unittest.main()
