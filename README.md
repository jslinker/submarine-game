# Submarine — Deck Explorer

A Street View style submarine prototype made from Blender panoramas. Drag to look
around and click destinations on the bottom compass to move between the nine camera
positions. Routes rotate around the compass relative to the direction you are looking. Moving preserves
your heading and tilt. All connected passages are open; there are no inventory,
puzzles, locks, or save-game requirements.

Travel uses a short eased camera push in the selected direction, blended into the
next panorama. Connected images preload in the background. Movement waits for the
animation to finish, while looking around remains available. Reduced-motion
preferences skip the travel animation. This simulates movement between photographs;
it does not require a 3D model or depth maps in the browser.

## Play locally

Requires Node.js 22+ and Python 3; no npm dependencies to install.

```sh
npm run dev
# Open http://127.0.0.1:5173/
```

Keep the server running while playing. Open the HTTP address above instead of
double-clicking `index.html`; direct `file://` launches cannot load the game's
JavaScript modules and scene data.

Drag with a mouse or one finger to look. Use +/− to zoom. Click a destination on
the compass to move. The top of the compass is ahead, the bottom behind; destination
labels stay upright as routes and compass bearings rotate with your view.
W/A/S/D move toward a connected position in front/left/behind/right;
arrow keys snap to the next 90° angle in the pressed direction, once per press.
Turns animate smoothly into position; reduced-motion preferences skip the animation.
Left/right turn to the next compass heading; up/down tilt to level or straight up/down.
Number keys select compass routes and stay stable while panning.
Click the compass center to face north. M toggles the deck map. The interface fits the
browser window, including phones.

## Render and connect locations yourself

1. Edit `render-config.json` to select your Blender file and render quality.
2. Edit `scripts/panorama-cameras.json` to map Blender camera **object names** to
   permanent location IDs. The existing nine cameras are already configured.
3. Run `npm run render`, or double-click `scripts/render-panoramas.command` on
   macOS. It renders every mapped camera, replaces the JPGs and manifest in
   `panoramas/`, then validates the map and rebuilds `dist/`.
4. Edit **`map.mmd`** to name locations and connect them. The navigator reads this
   Mermaid file directly. Reload the browser to see your changes.

For example, this connection in `map.mmd` creates movement in both directions:

```mermaid
flowchart LR
    stand_00["Aft passage"] <--> stand_01["Main passage"]
```

The location IDs must match the camera mapping. Labels can change freely without
renaming images. Use `<-->` or `---` for a two-way passage and `-->` for one-way
travel. Add a `%% start: stand_00` comment to select the starting position and
`%% yaw: 0` for its heading. Keep one statement per line. Subgraphs are optional.

For a new camera, add its name/ID to the camera mapping, declare that ID and its
connections in `map.mmd`, then rerender. Every rendered location must be in the
map and reachable from the start. The build explains missing IDs, broken
connections and missing images rather than silently generating invalid arrows.

Read [the complete rendering guide](docs/panorama-rendering.md) for standalone
commands, camera naming, quality settings, visual-state renders and troubleshooting.
[Map authoring details](map.md) explain supported Mermaid syntax and orientation.

## Quality of the included images

All nine locations include 4096×2048 panoramas rendered on the Apple M1 Max GPU
using Metal, at 256 Cycles samples. `npm run render` defaults to 64 samples
for quicker iteration. Increase `width` and `samples` in `render-config.json`
when ready. Image dimensions are recorded in the manifest. The Blender source
has not been modified.

## Check and build

```sh
npm test
python3 -B -m unittest discover -s tests -p '*_test.py'
npm run build
```

`dist/` contains the viewer, live Mermaid map, render manifest and referenced JPGs.
The viewer uses a small WebGL renderer with no CDN or runtime dependencies. The viewer corrects small left/right render-edge mismatches while loading each
panorama, and uses subtle dithering to reduce display banding. Only three panorama
textures are retained in GPU memory. Original prototype art folders
remain in the checkout for reference and are excluded from the new build.

## Compact visual states

Compare two existing images and store only their changed regions, with metadata
for reconstruction. No Blender process is needed. This works with full
equirectangular panoramas and the older flat renders in this checkout.

Install Pillow once, then run the image diff (the game has no runtime dependencies):

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r scripts/requirements-assets.txt
npm run diff:renders -- \
  --base messhall/messhall_intro.jpg \
  --compare messhall/messhall_intro_no_book.jpg \
  --output renders/diffs/no_book \
  --tolerance 6
```

`--tolerance` is configurable from 0–255 per RGB channel. Zero (the default)
compares exactly; six ignores differences up to 6/255. The script reports size
savings and writes `delta.json`, a lossless patch atlas, and `report.json`.
Check the reconstructed image with:

```sh
npm run diff:renders -- \
  --reconstruct renders/diffs/no_book/delta.json \
  --output renders/diffs/no_book/reconstructed.png
```

For existing panorama manifests, the batch command compares every camera and
registers a complete visual state:

```sh
npm run pack:state -- --variant path/to/manifest.json --state door_open --tolerance 6
```

Run `npm run build`, then preview with `?state=door_open`. Unchanged
cameras reuse the base; the viewer reconstructs patches before spherical drawing.
If patches plus their metadata cost more than a full image, that camera stores
the original comparative image. Source files are preserved; only referenced state
assets are included in the build.

See [image diff instructions](docs/image-diffing.md) for all options, spherical
metadata, tolerances, and gameplay integration.

GitHub Pages continues to use `.github/workflows/pages.yml` on pushes to `main`.
All asset paths remain relative for the `/submarine-game/` project path. Pushing `main` runs validation and publishes the current prototype.

## Social sharing

`assets/social-card.png` is the 1200×630 Open Graph/Twitter sharing image. `index.html`
provides its absolute GitHub Pages URL so social previews work under the project
path. The build includes it in `dist/assets/`. The built-in imagegen prompt is
saved in [docs/social-card-prompt.md](docs/social-card-prompt.md).
## Opening sequence

The game opens at the recruiting desk using the original 8192 × 4096 Blender
panorama. Hover over the paperwork for a yellow edge glow and click it (or tab
to the paper and press Enter) to begin a roughly eleven-second sequence. A soft
vignette gradually closes while the whole office slowly fades to black. Players
can continue looking around by dragging or using arrow keys during the fade.
After a short full blackout, the original submarine starting position fades in.
Movement stays locked until arrival. Reduced-motion preferences use a shorter
full-scene fade without the closing vignette. Timing and scene assets live in
`opening.js`. The hospital scene is no longer loaded or included in the build.
