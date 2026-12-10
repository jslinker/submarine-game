import test from 'node:test';
import assert from 'node:assert/strict';
import {composePanorama, panoramaAsset, validatePackedState, validateStateRegistry} from '../panorama-states.js';

const hash = 'a'.repeat(64);
const base = {projection: 'equirectangular', width: 128, height: 64,
  axes: {east: '+X', north: '+Y', up: '+Z'}, camera_rotation_degrees: [90, 0, 0],
  locations: {hall: {file: 'hall.jpg', position: [0, 0, 0]}}};
const fixture = () => ({...base, schema_version: 1, type: 'panorama-delta', state: 'door_open',
  base_manifest: '../../manifest.json', base_manifest_sha256: hash,
  locations: {hall: {mode: 'delta', base_sha256: hash,
    atlas: {file: 'hall.0123456789abcdef.png', width: 16, height: 8},
    tiles: [[0, 0, 0, 0, 3, 8], [8, 0, 125, 56, 3, 8]]}}});

test('state registry and metadata reject stale bases, unsafe files, missing cameras and out-of-range patches', () => {
  assert.deepEqual(validateStateRegistry({schema_version: 1, states: {door_open: {file: 'states/door_open/manifest.json'}}}),
    {door_open: {file: 'states/door_open/manifest.json'}});
  assert.throws(() => validateStateRegistry({schema_version: 1, states: {door_open: {file: '../secret'}}}));
  assert.equal(validatePackedState(fixture(), base, 'door_open', hash).state, 'door_open');
  for (const mutate of [
    state => {state.base_manifest_sha256 = 'b'.repeat(64);},
    state => {delete state.locations.hall;},
    state => {state.locations.hall.atlas.file = '../hall.png';},
    state => {state.locations.hall.tiles[0][2] = 127;},
    state => {state.locations.hall.tiles[0][4] = 0;},
    state => {state.locations.hall.tiles[0][0] = 15;},
  ]) {
    const state = fixture();
    mutate(state);
    assert.throws(() => validatePackedState(state, base, 'door_open', hash));
  }
});

test('state images resolve relative to a GitHub Pages subpath with content-specific cache keys', () => {
  const manifest = 'https://example.com/submarine-game/panoramas/manifest.json';
  const stateURL = 'https://example.com/submarine-game/panoramas/states/door_open/manifest.json';
  const location = {...base.locations.hall, id: 'hall'};
  const asset = panoramaAsset(location, manifest, fixture(), stateURL);
  assert.equal(asset.file, `https://example.com/submarine-game/panoramas/hall.jpg?v=${hash}`);
  assert.equal(asset.delta.file, 'https://example.com/submarine-game/panoramas/states/door_open/hall.0123456789abcdef.png');
  const updated = fixture();
  updated.locations.hall.atlas.file = 'hall.1123456789abcdef.png';
  assert.notEqual(panoramaAsset(location, manifest, updated, stateURL).key, asset.key);
  updated.locations.hall = {mode: 'base', base_sha256: hash};
  assert.equal(panoramaAsset(location, manifest, updated, stateURL).delta, null);
  updated.locations.hall = {mode: 'full', base_sha256: hash, file: 'hall.0123456789abcdef.jpg'};
  assert.equal(panoramaAsset(location, manifest, updated, stateURL).file,
    'https://example.com/submarine-game/panoramas/states/door_open/hall.0123456789abcdef.jpg');
});

test('composition replaces seam and pole pixels at original resolution before GPU scaling', async () => {
  // Pixel-backed canvas exercises the browser drawImage contract without WebGL.
  const width = 128, height = 64;
  const image = {naturalWidth: width, naturalHeight: height, pixels: new Uint8Array(width * height).fill(10)};
  const atlas = {naturalWidth: 16, naturalHeight: 8, pixels: new Uint8Array(16 * 8).fill(220)};
  const context = {drawImage(source, ...args) {
    let sx = 0, sy = 0, x = 0, y = 0, w = source.naturalWidth, h = source.naturalHeight;
    if (args.length === 8) [sx, sy, w, h, x, y] = args;
    for (let row = 0; row < h; row++) for (let column = 0; column < w; column++) {
      canvas.pixels[(y + row) * canvas.width + x + column] = source.pixels[(sy + row) * source.naturalWidth + sx + column];
    }
  }};
  const canvas = {pixels: new Uint8Array(width * height), getContext: () => context};
  const asset = {file: 'base', width, height, delta: {...fixture().locations.hall.atlas, file: 'patch', tiles: fixture().locations.hall.tiles}};
  const result = await composePanorama(asset, async url => url === 'base' ? image : atlas, () => canvas);
  assert.equal(result, canvas);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const changed = (x < 3 && y < 8) || (x >= 125 && y >= 56);
    assert.equal(result.pixels[y * width + x], changed ? 220 : 10);
  }
  assert.equal(context.imageSmoothingEnabled, false);
  await assert.rejects(composePanorama({...asset, width: 256}, async () => image), /dimensions/);
  await assert.rejects(composePanorama({...asset, delta: {...asset.delta, width: 100}}, async url => url === 'base' ? image : atlas), /atlas dimensions/);
});
