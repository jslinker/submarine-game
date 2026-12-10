// State patches use the original image's top-left pixel coordinates. Compose
// before any scaling, wrap correction or spherical sampling to avoid tile seams.
const SHA256 = /^[a-f0-9]{64}$/;
const IMAGE = /^[a-z][a-z0-9_]*\.[a-f0-9]{16}\.(jpg|jpeg|png|webp)$/;
const positive = value => Number.isInteger(value) && value > 0;

export function validateStateRegistry(registry) {
  if (registry?.schema_version !== 1 || !registry.states || Array.isArray(registry.states) || typeof registry.states !== 'object') {
    throw new Error('Invalid panorama state registry.');
  }
  for (const [name, entry] of Object.entries(registry.states)) {
    if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(name) || name === 'default' || entry?.file !== `states/${name}/manifest.json`) {
      throw new Error(`Invalid panorama state: ${name}.`);
    }
  }
  return registry.states;
}

export function validatePackedState(state, base, name, baseDigest) {
  if (state?.schema_version !== 1 || state.type !== 'panorama-delta' || state.state !== name ||
      state.base_manifest !== '../../manifest.json' || !SHA256.test(state.base_manifest_sha256) ||
      state.base_manifest_sha256 !== baseDigest) {
    throw new Error(`State ${name} was packed against a different base render. Repack it against the current panoramas.`);
  }
  for (const key of ['projection', 'width', 'height', 'axes', 'camera_rotation_degrees']) {
    if (JSON.stringify(state[key]) !== JSON.stringify(base[key])) throw new Error(`State ${name} has incompatible ${key}.`);
  }
  if (!state.locations || Object.keys(state.locations).length !== Object.keys(base.locations).length) {
    throw new Error(`State ${name} must contain every base camera.`);
  }
  for (const id of Object.keys(base.locations)) {
    const entry = state.locations[id];
    if (!entry || !SHA256.test(entry.base_sha256) || !['base', 'delta', 'full'].includes(entry.mode)) {
      throw new Error(`Invalid state data for ${id}.`);
    }
    if (entry.mode === 'full' && !IMAGE.test(entry.file)) throw new Error(`Invalid state image for ${id}.`);
    if (entry.mode !== 'delta') continue;
    const atlas = entry.atlas;
    if (!atlas || !IMAGE.test(atlas.file) || !positive(atlas.width) || !positive(atlas.height) ||
        !Array.isArray(entry.tiles) || !entry.tiles.length) throw new Error(`Invalid patch atlas for ${id}.`);
    for (const tile of entry.tiles) {
      if (!Array.isArray(tile) || tile.length !== 6 || !tile.every(Number.isInteger)) throw new Error(`Invalid patch rectangle for ${id}.`);
      const [sx, sy, x, y, width, height] = tile;
      if (sx < 0 || sy < 0 || x < 0 || y < 0 || !positive(width) || !positive(height) ||
          sx + width > atlas.width || sy + height > atlas.height || x + width > base.width || y + height > base.height) {
        throw new Error(`Patch rectangle outside the image for ${id}.`);
      }
    }
  }
  return state;
}

export function packedFiles(state) {
  return Object.values(state.locations).flatMap(entry => entry.mode === 'delta' ? [entry.atlas.file] : entry.mode === 'full' ? [entry.file] : []);
}

export function panoramaAsset(location, manifestURL, state = null, stateURL = null, version = '') {
  const entry = state?.locations[location.id];
  const versioned = (file, root, digest) => {
    const url = new URL(file, root);
    if (digest) url.searchParams.set('v', digest);
    return url.href;
  };
  const file = entry?.mode === 'full' ? versioned(entry.file, stateURL, '') :
    versioned(location.file, manifestURL, entry?.base_sha256 || version);
  const delta = entry?.mode === 'delta' ? {...entry.atlas, file: versioned(entry.atlas.file, stateURL, ''), tiles: entry.tiles} : null;
  // A base-only camera shares its texture across states. Each patch atlas has a
  // content-addressed name, so replacing a state cannot reuse an old texture.
  return {file, delta, width: location.width ?? state?.width, height: location.height ?? state?.height,
    key: delta ? JSON.stringify([file, delta]) : file};
}

export async function decodePanoramaImage(url) {
  const image = new Image();
  image.decoding = 'async';
  image.src = url;
  try { await image.decode(); }
  catch { throw new Error(`A panorama image could not be loaded (${new URL(url).pathname}). Check your connection and try again.`); }
  return image;
}

export async function composePanorama(asset, loadImage = decodePanoramaImage, makeCanvas = () => document.createElement('canvas')) {
  const image = await loadImage(asset.file);
  const width = image.naturalWidth, height = image.naturalHeight;
  if (width !== height * 2 || (asset.width && asset.width !== width) || (asset.height && asset.height !== height)) {
    throw new Error('Panorama dimensions do not match the render manifest.');
  }
  if (!asset.delta) return image;
  const atlas = await loadImage(asset.delta.file);
  if (atlas.naturalWidth !== asset.delta.width || atlas.naturalHeight !== asset.delta.height) {
    throw new Error('The state patch atlas dimensions do not match its manifest.');
  }
  const canvas = makeCanvas();
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not compose the panorama state.');
  context.imageSmoothingEnabled = false;
  context.drawImage(image, 0, 0);
  for (const [sx, sy, x, y, w, h] of asset.delta.tiles) context.drawImage(atlas, sx, sy, w, h, x, y, w, h);
  return canvas;
}
