"""Compare existing images, store replacement regions and metadata, or reconstruct.

python3 scripts/diff_renders.py --base closed.jpg --compare open.jpg --output patches/door_open --tolerance 6
python3 scripts/diff_renders.py --reconstruct patches/door_open/delta.json --output restored.png
"""

import argparse
import json
import math
import os
from pathlib import Path
import sys

from pack_panorama_state import atomic_write, changed_regions, json_bytes, make_atlas, pillow, read_rgb, sha256


def diff_images(base_path, compare_path, output, tolerance=0, tile_size=64,
                projection="auto", position=None, yaw_offset=0):
    if type(tolerance) is not int or not 0 <= tolerance <= 255:
        raise ValueError("tolerance must be an integer from 0 to 255.")
    if type(tile_size) is not int or not 8 <= tile_size <= 512:
        raise ValueError("tile-size must be an integer from 8 to 512.")
    if not math.isfinite(yaw_offset) or (position is not None and not all(math.isfinite(value) for value in position)):
        raise ValueError("Camera position and yaw must be finite numbers.")
    Image, _ = pillow()
    base_path, compare_path, output = Path(base_path).resolve(), Path(compare_path).resolve(), Path(output).resolve()
    with Image.open(base_path) as image:
        size = image.size
    before, after = read_rgb(base_path, size), read_rgb(compare_path, size)
    if projection == "auto":
        projection = "equirectangular" if size[0] == 2 * size[1] else "flat"
    if projection not in ("flat", "equirectangular") or (projection == "equirectangular" and size[0] != size[1] * 2):
        raise ValueError("Equirectangular input must be a full 360 x 180 degree image with a 2:1 aspect ratio.")
    bounds, changed_pixels = changed_regions(before, after, tile_size, tolerance)
    metadata = {"schema_version": 1, "type": "image-delta", "projection": projection,
                "width": size[0], "height": size[1], "pixel_origin": "top-left",
                "base": {"file": os.path.relpath(base_path, output).replace(os.sep, "/"),
                         "sha256": sha256(base_path.read_bytes())},
                "comparison_sha256": sha256(compare_path.read_bytes()),
                "tolerance": tolerance, "tile_size": tile_size, "mode": "base"}
    if projection == "equirectangular":
        metadata["sphere"] = {"longitude_at_center_degrees": yaw_offset,
                              "longitude_span_degrees": 360, "latitude_top_degrees": 90,
                              "latitude_bottom_degrees": -90,
                              "axes": {"east": "+X", "north": "+Y", "up": "+Z"}}
        if position is not None:
            metadata["sphere"]["camera_position"] = list(position)
    data, filename = b"", None
    if bounds:
        atlas_data, atlas_size, tiles = make_atlas(after, bounds, tile_size)
        atlas_name = f"patches.{sha256(atlas_data)[:16]}.png"
        delta = {**metadata, "mode": "delta", "atlas": {"file": atlas_name, "width": atlas_size[0], "height": atlas_size[1]}, "tiles": tiles}
        # Copy the original fallback bytes without another lossy encoding step.
        full_data = compare_path.read_bytes()
        full_name = f"full.{sha256(full_data)[:16]}{compare_path.suffix.lower()}"
        full = {**metadata, "mode": "full", "file": full_name}
        if len(atlas_data) + len(json_bytes(delta)) < len(full_data) + len(json_bytes(full)):
            metadata, data, filename = delta, atlas_data, atlas_name
        else:
            metadata, data, filename = full, full_data, full_name
    manifest_data = json_bytes(metadata)
    report = {"mode": metadata["mode"], "projection": projection, "tolerance": tolerance,
              "changed_pixels": changed_pixels, "changed_percent": changed_pixels * 100 / (size[0] * size[1]),
              "regions": len(bounds), "comparison_bytes": compare_path.stat().st_size,
              "stored_bytes": len(data) + len(manifest_data)}
    report["saved_bytes"] = report["comparison_bytes"] - report["stored_bytes"]
    output.mkdir(parents=True, exist_ok=True)
    if filename:
        atomic_write(output / filename, data)
    atomic_write(output / "delta.json", manifest_data)
    atomic_write(output / "report.json", json.dumps(report, indent=2).encode() + b"\n")
    return report


def reconstruct(metadata_path, output):
    Image, _ = pillow()
    metadata_path, output = Path(metadata_path).resolve(), Path(output).resolve()
    metadata = json.loads(metadata_path.read_bytes())
    if metadata.get("schema_version") != 1 or metadata.get("type") != "image-delta":
        raise ValueError("Expected an image-delta manifest from diff_renders.py.")
    base_path = (metadata_path.parent / metadata["base"]["file"]).resolve()
    if sha256(base_path.read_bytes()) != metadata["base"]["sha256"]:
        raise ValueError("The base image has changed. Use the original base image or regenerate the patch.")
    if output in (base_path, metadata_path):
        raise ValueError("Choose an output path that does not overwrite the base or metadata.")
    size = metadata["width"], metadata["height"]
    result = read_rgb(base_path, size)
    if metadata["mode"] == "full":
        result = read_rgb(metadata_path.parent / metadata["file"], size)
    elif metadata["mode"] == "delta":
        atlas_info = metadata["atlas"]
        with Image.open(metadata_path.parent / atlas_info["file"]) as image:
            if image.size != (atlas_info["width"], atlas_info["height"]):
                raise ValueError("Patch atlas dimensions do not match the metadata.")
            atlas = image.convert("RGB")
        for sx, sy, x, y, width, height in metadata["tiles"]:
            if min(sx, sy, x, y) < 0 or min(width, height) <= 0 or sx + width > atlas.width or sy + height > atlas.height or x + width > size[0] or y + height > size[1]:
                raise ValueError("Patch rectangle is outside the image.")
            result.paste(atlas.crop((sx, sy, sx + width, sy + height)), (x, y))
    elif metadata["mode"] != "base":
        raise ValueError("Unknown patch storage mode.")
    if output.suffix.lower() != ".png":
        raise ValueError("Use a .png output to preserve the reconstructed pixels.")
    output.parent.mkdir(parents=True, exist_ok=True)
    result.save(output, format="PNG")
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", help="Existing base image, e.g. closed door.")
    parser.add_argument("--compare", help="Existing comparative image, e.g. open door.")
    parser.add_argument("--output", required=True, help="Patch directory, or reconstructed .png filename with --reconstruct.")
    parser.add_argument("--tolerance", "--threshold", dest="tolerance", type=int, default=0,
                        help="Ignore RGB channel differences <= this value, 0..255 (default: 0, exact). Try 6 for render noise.")
    parser.add_argument("--tile-size", type=int, default=64, help="Region grouping size, 8..512 (default: 64).")
    parser.add_argument("--projection", choices=("auto", "equirectangular", "flat"), default="auto",
                        help="auto treats 2:1 images as full equirectangular panoramas; use flat for other images.")
    parser.add_argument("--position", type=float, nargs=3, metavar=("X", "Y", "Z"), help="Optional panorama camera position.")
    parser.add_argument("--yaw-offset", type=float, default=0, help="Longitude at the panorama center, in degrees (default: 0 north).")
    parser.add_argument("--reconstruct", metavar="DELTA_JSON", help="Reconstruct an image from a previous diff.")
    args = parser.parse_args()
    if args.reconstruct:
        if args.base or args.compare:
            parser.error("--reconstruct cannot be combined with --base or --compare")
        print(f"Reconstructed {reconstruct(args.reconstruct, args.output)}")
    else:
        if not args.base or not args.compare:
            parser.error("--base and --compare are required when creating a diff")
        report = diff_images(args.base, args.compare, args.output, args.tolerance, args.tile_size,
                             args.projection, args.position, args.yaw_offset)
        print(f"{report['mode']}: {report['changed_pixels']:,} changed pixels ({report['changed_percent']:.2f}%), tolerance {args.tolerance}")
        print(f"Comparison {report['comparison_bytes']:,} bytes -> patch + metadata {report['stored_bytes']:,} bytes ({report['saved_bytes']:,} saved)")
        print(f"Metadata: {Path(args.output) / 'delta.json'}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, RuntimeError) as error:
        print(f"Image diff stopped: {error}", file=sys.stderr)
        sys.exit(1)
