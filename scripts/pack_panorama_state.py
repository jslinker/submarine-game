"""Pack a rendered state against a base manifest; only changed regions ship.

Requires Pillow: python3 -m pip install -r scripts/requirements-assets.txt
"""

import argparse
import hashlib
from io import BytesIO
import json
import math
import os
from pathlib import Path
import re
import sys


def identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-z][a-z0-9]*(?:_[a-z0-9]+)*", value):
        raise ValueError("State and camera IDs must use lowercase letters, digits and single underscores.")
    return value


def pillow():
    try:
        from PIL import Image, ImageChops
    except ImportError as error:
        raise RuntimeError(
            "State packing requires Pillow. Run: python3 -m pip install -r scripts/requirements-assets.txt"
        ) from error
    return Image, ImageChops


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return (json.dumps(value, separators=(",", ":"), allow_nan=False) + "\n").encode()


def local_image(root, filename):
    if not isinstance(filename, str):
        raise ValueError("Each render needs an image filename.")
    path = (root / filename).resolve()
    if not path.is_relative_to(root.resolve()) or path.suffix.lower() not in (".jpg", ".jpeg", ".png", ".webp"):
        raise ValueError(f"Invalid image filename: {filename!r}")
    return path


def read_rgb(path, size):
    Image, _ = pillow()
    with Image.open(path) as image:
        if image.size != size:
            raise ValueError(f"Image dimensions differ from the manifest: {path}")
        if image.mode == "RGBA" and image.getextrema()[3] != (255, 255):
            raise ValueError(f"Panoramas must be opaque: {path}")
        return image.convert("RGB")


def changed_regions(base, variant, tile_size=64, threshold=0):
    """Bound changes within each tile. Longitude edges stay separate, never span the sphere."""
    _, ImageChops = pillow()
    difference = ImageChops.difference(base, variant)
    r, g, b = difference.split()
    maximum = ImageChops.lighter(ImageChops.lighter(r, g), b)
    mask = maximum.point([255 if value > threshold else 0 for value in range(256)])
    bounds = []
    width, height = base.size
    for y in range(0, height, tile_size):
        for x in range(0, width, tile_size):
            box = mask.crop((x, y, min(x + tile_size, width), min(y + tile_size, height))).getbbox()
            if box:
                bounds.append((x + box[0], y + box[1], x + box[2], y + box[3]))
    return bounds, mask.histogram()[255]


def make_atlas(variant, bounds, tile_size):
    Image, _ = pillow()
    columns = min(len(bounds), math.ceil(math.sqrt(len(bounds))))
    atlas = Image.new("RGB", (columns * tile_size, math.ceil(len(bounds) / columns) * tile_size))
    tiles = []
    for index, (left, top, right, bottom) in enumerate(bounds):
        sx, sy = (index % columns) * tile_size, (index // columns) * tile_size
        atlas.paste(variant.crop((left, top, right, bottom)), (sx, sy))
        tiles.append([sx, sy, left, top, right - left, bottom - top])
    buffer = BytesIO()
    atlas.save(buffer, format="PNG", optimize=True)
    return buffer.getvalue(), atlas.size, tiles


def validate_pair(base, variant):
    for manifest in (base, variant):
        width, height = manifest.get("width"), manifest.get("height")
        if (manifest.get("projection") != "equirectangular" or type(width) is not int or
                type(height) is not int or height <= 0 or width != height * 2):
            raise ValueError("Both manifests must describe 2:1 equirectangular panoramas.")
        if not isinstance(manifest.get("locations"), dict) or not manifest["locations"]:
            raise ValueError("Both manifests must contain camera locations.")
        if manifest.get("axes") != {"east": "+X", "north": "+Y", "up": "+Z"} or manifest.get("camera_rotation_degrees") != [90, 0, 0]:
            raise ValueError("State packing requires axes +X east, +Y north, +Z up and camera rotation [90, 0, 0].")
    for key in ("projection", "width", "height", "axes", "camera_rotation_degrees"):
        if base.get(key) != variant.get(key):
            raise ValueError(f"Images have different {key}; use matching cameras/settings.")
    if set(base["locations"]) != set(variant["locations"]):
        raise ValueError("Base and variant must contain exactly the same location IDs.")
    for location_id, original in base["locations"].items():
        identifier(location_id)
        other = variant["locations"][location_id]
        for asset, manifest in ((original, base), (other, variant)):
            position = asset.get("position")
            if not isinstance(position, list) or len(position) != 3 or not all(
                    isinstance(value, (int, float)) and math.isfinite(value) for value in position):
                raise ValueError(f"Invalid camera position for {location_id}.")
            if (asset.get("width", manifest["width"]), asset.get("height", manifest["height"])) != (base["width"], base["height"]):
                raise ValueError(f"Image dimensions do not match for {location_id}.")
        if original["position"] != other["position"]:
            raise ValueError(f"Camera moved at {location_id}; deltas require identical positions.")


def atomic_write(path, data):
    temporary = path.with_name(f".{path.name}.tmp")
    temporary.write_bytes(data)
    os.replace(temporary, path)


def pack_state(base_path, variant_path, state=None, tile_size=64, threshold=0):
    if type(tile_size) is not int or not 8 <= tile_size <= 512:
        raise ValueError("tile_size must be an integer from 8 to 512.")
    if type(threshold) is not int or not 0 <= threshold <= 255:
        raise ValueError("threshold must be an integer from 0 to 255.")
    base_path, variant_path = Path(base_path).resolve(), Path(variant_path).resolve()
    if base_path.name != "manifest.json":
        raise ValueError("The base must be the viewer's default manifest.json.")
    base_data = base_path.read_bytes()
    base, variant = json.loads(base_data), json.loads(variant_path.read_bytes())
    validate_pair(base, variant)
    state = identifier(state or variant.get("state"))
    if state == "default":
        raise ValueError("A packed state needs a name other than 'default'.")
    registry_path = base_path.parent / "states.json"
    registry = json.loads(registry_path.read_bytes()) if registry_path.exists() else {"schema_version": 1, "states": {}}
    if registry.get("schema_version") != 1 or not isinstance(registry.get("states"), dict):
        raise ValueError("Invalid states.json registry.")
    output = base_path.parent / "states" / state
    packed = {key: base[key] for key in ("projection", "width", "height", "axes", "camera_rotation_degrees")}
    packed.update(schema_version=1, type="panorama-delta", state=state,
                  base_manifest=os.path.relpath(base_path, output).replace(os.sep, "/"),
                  base_manifest_sha256=sha256(base_data), tile_size=tile_size,
                  threshold=threshold, locations={})
    assets, report = {}, {"state": state, "original_bytes": 0, "asset_bytes": 0, "locations": {}}
    size = base["width"], base["height"]
    # Read and validate the complete pass before publishing any new state files.
    for location_id, original in base["locations"].items():
        before_path = local_image(base_path.parent, original["file"])
        after_path = local_image(variant_path.parent, variant["locations"][location_id]["file"])
        before, after = read_rgb(before_path, size), read_rgb(after_path, size)
        raw = after_path.read_bytes()
        report["original_bytes"] += len(raw)
        bounds, changed_pixels = changed_regions(before, after, tile_size, threshold)
        entry = {"mode": "base", "base_sha256": sha256(before_path.read_bytes())}
        data = b""
        if bounds:
            data, atlas_size, tiles = make_atlas(after, bounds, tile_size)
            filename = f"{location_id}.{sha256(data)[:16]}.png"
            delta = {**entry, "mode": "delta", "atlas": {"file": filename, "width": atlas_size[0], "height": atlas_size[1]}, "tiles": tiles}
            full_name = f"{location_id}.{sha256(raw)[:16]}{after_path.suffix.lower()}"
            full = {**entry, "mode": "full", "file": full_name}
            # Count metadata too. No state should be expanded into thousands of PNG tiles.
            if len(data) + len(json_bytes(delta)) < len(raw) + len(json_bytes(full)):
                entry = delta
            else:
                entry, data, filename = full, raw, full_name
            assets[filename] = data
        packed["locations"][location_id] = entry
        report["asset_bytes"] += len(data)
        report["locations"][location_id] = {"mode": entry["mode"], "changed_pixels": changed_pixels,
                                           "regions": len(bounds), "original_bytes": len(raw), "stored_bytes": len(data)}
    manifest_data = json_bytes(packed)
    report["manifest_bytes"] = len(manifest_data)
    report["packed_bytes"] = len(manifest_data) + report["asset_bytes"]
    report["saved_bytes"] = report["original_bytes"] - report["packed_bytes"]
    output.mkdir(parents=True, exist_ok=True)
    for filename, data in assets.items():
        atomic_write(output / filename, data)
    atomic_write(output / "manifest.json", manifest_data)
    registry["states"][state] = {"file": f"states/{state}/manifest.json"}
    atomic_write(registry_path, json_bytes(registry))
    atomic_write(output / "report.json", json.dumps(report, indent=2).encode() + b"\n")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="panoramas/manifest.json")
    parser.add_argument("--variant", required=True, help="Manifest of the full comparative render pass.")
    parser.add_argument("--state", help="State ID; defaults to the variant manifest's state.")
    parser.add_argument("--tile-size", type=int, default=64)
    parser.add_argument("--tolerance", "--threshold", dest="threshold", type=int, default=0, help="Ignore per-channel differences <= this value, 0..255 (default: 0, exact).")
    args = parser.parse_args()
    report = pack_state(args.base, args.variant, args.state, args.tile_size, args.threshold)
    for location_id, entry in report["locations"].items():
        print(f"{location_id}: {entry['mode']}, {entry['changed_pixels']} changed pixels, {entry['stored_bytes']:,} bytes")
    print(f"State {report['state']}: {report['original_bytes']:,} -> {report['packed_bytes']:,} bytes including manifest; {report['saved_bytes']:,} bytes saved.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, RuntimeError) as error:
        print(f"State packing stopped: {error}", file=sys.stderr)
        sys.exit(1)
