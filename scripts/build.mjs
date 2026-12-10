import {rm,mkdir,cp,writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname} from 'node:path';
import {createWorld,parseMermaid} from '../navigation.js';
import {packedFiles,validatePackedState,validateStateRegistry} from '../panorama-states.js';
import {OPENING_ASSETS} from '../opening.js';
const digest = data => createHash('sha256').update(data).digest('hex');
const manifestData = await readFile('panoramas/manifest.json');
const manifest = JSON.parse(manifestData);
const navigation = parseMermaid(await readFile('map.mmd','utf8'));
const world = createWorld(manifest,navigation);
const files = new Set(['panoramas/manifest.json', ...Object.values(OPENING_ASSETS)]);
const baseHashes = {};
for (const location of Object.values(world.locations)) {
  const path = `panoramas/${location.file}`;
  baseHashes[location.id] = digest(await readFile(path));
  files.add(path);
}
let registry;
try { registry = JSON.parse(await readFile('panoramas/states.json','utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
let stateCount = 0;
if (registry) {
  const states = validateStateRegistry(registry);
  files.add('panoramas/states.json');
  for (const [name, entry] of Object.entries(states)) {
    const path = `panoramas/${entry.file}`;
    const state = validatePackedState(JSON.parse(await readFile(path,'utf8')), manifest, name, digest(manifestData));
    for (const [id, asset] of Object.entries(state.locations)) {
      if (asset.base_sha256 !== baseHashes[id]) throw new Error(`State ${name} has an outdated base image at ${id}. Repack the state.`);
    }
    files.add(path);
    for (const file of packedFiles(state)) {
      const assetPath = `${dirname(path)}/${file}`;
      const data = await readFile(assetPath);
      if (!file.includes(`.${digest(data).slice(0,16)}.`)) throw new Error(`State asset checksum mismatch: ${assetPath}. Repack the state.`);
      files.add(assetPath);
    }
    stateCount++;
  }
}
await rm('dist',{recursive:true,force:true});
await mkdir('dist',{recursive:true});
for(const file of ['index.html','style.css','game.js','navigation.js','panorama.js','panorama-states.js','opening.js','map.mmd']) await cp(file,`dist/${file}`);
await cp('assets','dist/assets',{recursive:true});
for (const file of files) {
  await mkdir(dirname(`dist/${file}`),{recursive:true});
  await cp(file,`dist/${file}`);
}
await writeFile('dist/.nojekyll','');
console.log(`Built panorama explorer with ${Object.keys(world.locations).length} camera positions and ${stateCount} visual states in dist/`);
