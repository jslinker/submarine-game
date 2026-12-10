# Compare existing render images

The scripts work on output files; they do not launch Blender or modify source
images. Run commands from the repository folder. Python 3.9+ is required.

## One-time setup

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r scripts/requirements-assets.txt
```

Activate the environment again with `. .venv/bin/activate` in new terminals.
Commands below also work with `python3 scripts/diff_renders.py` instead of
`npm run diff:renders --`.

## Compare two images

This example uses an existing pair of renders in this checkout:

```sh
npm run diff:renders -- \
  --base messhall/messhall_intro.jpg \
  --compare messhall/messhall_intro_no_book.jpg \
  --output renders/diffs/no_book \
  --tolerance 6
```

Inputs must have identical dimensions and represent the same camera view.
The command creates:

- `delta.json`: base reference/hash, dimensions, projection, tolerance, and patch positions.
- `patches.<hash>.png`: lossless atlas of replacement regions, when changes are sparse.
- `report.json`: changed pixel count, selected storage mode and byte savings.

Unchanged images need no atlas. If the atlas plus rectangle metadata would cost
more than the original comparative image, the script copies that image instead.
It never applies another lossy encoding step. Reports include `delta.json` in
the stored size and exclude the shared base and the authoring-only report.
Keep the base image: patches depend on it. Source renders are retained; archiving
them after review is a separate step. Only ship the base, `delta.json` and its
referenced image. Stale output files and reconstructed previews are not needed.

## Configure tolerance

`--tolerance N` accepts an integer from **0 to 255**, with **0 as the default**.
A pixel counts as changed if **any** RGB channel differs by more than N.
For example, N=6 ignores differences up to 6/255 in every channel.
`--threshold` is an alias for `--tolerance`.

Start with `--tolerance 6` for small render/compression variations. Increase it
if incidental noise creates too many patches; decrease it if subtle intentional
changes disappear. There is no universal noise threshold. Shadows, reflections
and lighting changes count too. No blur, erosion or small-object filtering is
applied. A retained rectangle includes its full comparative pixels; ignored
pixels outside those rectangles retain the base. The maximum omitted channel
error is therefore N, including at crop boundaries.

`--tile-size 64` controls grouping (8–512). Each changed tile is trimmed to the
bounding rectangle of its significant differences. Smaller tiles keep regions
tight; larger tiles reduce rectangle metadata. Regions at opposite panorama
edges stay separate so a seam-crossing change does not create a world-wide crop.

## Reconstruct and inspect

```sh
npm run diff:renders -- \
  --reconstruct renders/diffs/no_book/delta.json \
  --output renders/diffs/no_book/reconstructed.png
```

The command verifies the base SHA-256 before reconstructing. A `.png` output
avoids additional compression loss. With tolerance zero, decoded RGB pixels
match the comparative render exactly. With tolerance N, omitted channel
differences are at most N. Repacking does not delete previous output files;
only the files referenced by the latest `delta.json` are required.

## Spherical placement

`--projection auto` (default) treats 2:1 images as full 360° × 180° equirectangular
panoramas and other dimensions as `flat`. Use `--projection equirectangular` to
require a 2:1 panorama, or `--projection flat` for a perspective render, even if
it happens to be 2:1. A flat image cannot become a correct panorama from its
dimensions alone; the legacy 1920×1080 examples are flat.

For a full panorama, add `--position X Y Z` to record its camera position and
`--yaw-offset 30` to record the longitude at the image center (default: 0°, north).
Spherical metadata records the full longitude/latitude spans and axes: +X east,
+Y north, +Z up. Every patch rectangle uses original, top-left image coordinates:
`[sourceX, sourceY, destinationX, destinationY, width, height]`. The source is
the atlas; the destination is the full panorama. Longitude at image boundary x
is `yawOffset + 360 * (x / width - 0.5)` and latitude at boundary y is
`90 - 180 * y / height` degrees. These assumptions must match the source image.
No image registration or camera calibration is inferred from the pixels.

## Whole-scene state manifests and game playback

If both existing image sets have the exporter's manifests, use the batch packer:

```sh
npm run pack:state -- \
  --base panoramas/manifest.json \
  --variant renders/door_open/manifest__door_open.json \
  --state door_open \
  --tolerance 6
npm run build
```

It requires matching camera IDs, positions, dimensions and fixed spherical
orientation. It writes `panoramas/states/door_open/manifest.json`, per-camera
atlases or full images, `report.json`, and registers the state in
`panoramas/states.json`. Unchanged cameras reference the base only. The game
build copies referenced assets and rejects outdated base files or manifests.
Repack registered states whenever their base images change.

After `npm run dev`, open `http://127.0.0.1:5173/?state=door_open`. Gameplay can
also import `setVisualState` from `game.js` and call `await setVisualState('door_open')`
when the viewer is ready and movement is idle; `await setVisualState('default')`
restores the base. Handle rejected loads in gameplay UI. Heading, pitch, zoom,
camera position and the Mermaid navigation graph are preserved.

The viewer composes the original-resolution base and atlas before scaling,
wrap correction and spherical drawing. This saves stored/downloaded bytes;
the reconstructed view still occupies a full GPU texture. States describe
complete appearances relative to one base and do not stack. Simultaneous changes
that interact through occlusion, lighting or reflections need a combined state.
The standalone `delta.json` format is for individual image workflows; the batch
manifest format integrates with this game's location/navigation metadata.
