import {PanoramaViewer, transitionFrame} from './panorama.js?v=office-fade-1';
import {chooseStep, clamp, compassOptions, compassPoint, createWorld, normalizeYaw, parseMermaid} from './navigation.js';
import {panoramaAsset, validatePackedState, validateStateRegistry} from './panorama-states.js';
import {OPENING_ASSETS, OPENING_FOV, PAPER_UV, openingFrame, paperPosition, isPaperPoint} from './opening.js?v=office-fade-1';

const $ = id => document.getElementById(id);
const canvas = $('panorama');
const view = {yaw: 0, pitch: 0, fov: 80};
const TURN_DURATION = 320;
const manifestURL = new URL('./panoramas/manifest.json', import.meta.url);
const visited = new Set();
let viewer, world, locationId, loading = false, retryAction, frame, pointer, turn;
let movementButtons = [];
let mapPoints;
let manifestVersion = '';
let baseManifest, baseManifestText, visualState = null, visualStateURL = null;
let opening = 'loading', openingStarted, openingTextures, openingScene;
let hoverPointer;

function updatePaperHover() {
  let hovered = false;
  if (opening === 'desk') {
    if (document.activeElement === $('recruitment-paper')) hovered = true;
    else if (hoverPointer && !pointer) {
      const rect = canvas.getBoundingClientRect();
      hovered = isPaperPoint(view, rect.width / rect.height,
        2 * (hoverPointer.x - rect.left) / rect.width - 1,
        1 - 2 * (hoverPointer.y - rect.top) / rect.height);
    }
  }
  canvas.classList.toggle('paper-hover', hovered);
  viewer?.setInteractionOutline(PAPER_UV, hovered);
}

async function beginOpening() {
  if (opening !== 'desk') return;
  opening = 'preparing';
  updatePaperHover();
  $('explorer').dataset.opening = opening;
  $('error').hidden = true;
  $('recruitment-paper').hidden = true;
  setLoading(true);
  try {
    const submarine = await viewer.load(imageURL(world.locations[world.start]));
    openingTextures.submarine = submarine;
    opening = 'transition';
    $('explorer').dataset.opening = opening;
    $('opening-vignette').style.opacity = '0';
    $('opening-vignette').style.setProperty('--opening-radius', '150%');
    $('opening-blackout').style.opacity = '0';
    $('opening-vignette').hidden = false;
    $('opening-blackout').hidden = false;
    $('status').textContent = 'The room begins to fade.';
    turn = null;
    stopDragging();
    openingStarted = performance.now();
    setLoading(false);
    requestDraw();
  } catch (error) {
    opening = 'desk';
    $('explorer').dataset.opening = opening;
    setLoading(false);
    showError(error, beginOpening);
    requestDraw();
  }
}

function updateOpening(now) {
  if (opening === 'desk') {
    const point = paperPosition(view, canvas.clientWidth / canvas.clientHeight);
    $('recruitment-paper').hidden = !point.visible;
    $('recruitment-paper').style.left = `${point.left}%`;
    $('recruitment-paper').style.top = `${point.top}%`;
    updatePaperHover();
  }
  if (opening !== 'transition') return;
  const state = openingFrame(now - openingStarted, viewer.motionPreference.matches);
  if (state.scene !== openingScene) {
    openingScene = state.scene;
    viewer.show(openingTextures[state.scene]);
    if (state.scene === 'submarine') {
      stopDragging();
      turn = null;
      look(world.initialYaw, 0, 80);
    }
  }
  $('opening-vignette').style.setProperty('--opening-radius', `${state.radius}%`);
  $('opening-vignette').style.opacity = state.vignetteOpacity;
  $('opening-vignette').hidden = state.scene === 'submarine';
  $('opening-blackout').style.opacity = state.blackout;
  if (state.done) {
    opening = 'complete';
    delete $('explorer').dataset.opening;
    $('opening-vignette').hidden = true;
    $('opening-blackout').hidden = true;
    $('opening-hint').hidden = true;
    // The submarine texture is already visible; move sets up the original map UI.
    move(world.start);
    canvas.focus({preventScroll: true});
  } else requestDraw();
}
$('recruitment-paper').addEventListener('click', beginOpening);
for (const event of ['focus', 'blur']) $('recruitment-paper').addEventListener(event, requestDraw);

function imageURL(location) {
  return panoramaAsset(location, manifestURL, visualState, visualStateURL, manifestVersion);
}

function preloadNeighbors() {
  const routes = compassOptions(world, locationId, view.yaw)
    .sort((a, b) => Math.abs(a.difference) - Math.abs(b.difference));
  viewer.preload(routes.map(route => imageURL(world.locations[route.id])));
}

function showError(error, action = () => location.reload()) {
  $('error-title').textContent = viewer?.current ? "Couldn't move to that position" : "Couldn't open the submarine";
  $('error-message').textContent = error.message;
  $('error').hidden = false;
  retryAction = action;
}
function setLoading(value) {
  loading = value;
  $('explorer').setAttribute('aria-busy', String(value));
  for (const button of movementButtons) button.disabled = value;
}
function requestDraw() {
  if (!frame) frame = requestAnimationFrame(draw);
}
function draw(now) {
  frame = null;
  updateOpening(now);
  updateTurn(now);
  if (viewer?.draw(view, now)) requestDraw();
  const headings = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  $('heading').textContent = `${headings[Math.round(view.yaw / 45) % 8]} · ${String(Math.round(view.yaw) % 360).padStart(3, '0')}°`;
  $('compass-needle').style.setProperty('--heading', `${-view.yaw}deg`);
  $('compass-dial').style.transform = `rotate(${-view.yaw}deg)`;
  for (const cardinal of $('navigation').querySelectorAll('.compass-cardinal')) {
    const point = compassPoint(Number(cardinal.dataset.bearing), view.yaw, 15);
    cardinal.style.left = `${point.x}%`;
    cardinal.style.top = `${point.y}%`;
  }
  $('zoom-in').disabled = view.fov <= 45;
  $('zoom-out').disabled = view.fov >= 100;
  if (!world || !locationId) return;
  const options = compassOptions(world, locationId, view.yaw);
  for (const button of movementButtons) {
    const option = options.find(item => item.id === button.dataset.destination);
    button.style.setProperty('--bearing', `${option.difference}deg`);
    button.style.left = `${option.x}%`;
    button.style.top = `${option.y}%`;
    button.querySelector('.move-direction').textContent = option.direction;
    button.classList.toggle('ahead', option.direction === 'Ahead');
    button.setAttribute('aria-label', `${option.direction}: ${option.label}. Shortcut ${option.shortcut}`);
  }
  const point = mapPoints[locationId];
  $('map-facing').setAttribute('transform', `translate(${point[0]} ${point[1]}) rotate(${view.yaw})`);
}
function buildMovement() {
  const options = compassOptions(world, locationId, view.yaw);
  movementButtons = options.map(option => {
    const button = document.createElement('button');
    button.className = 'move-button';
    button.dataset.destination = option.id;
    button.innerHTML = '<span class="move-arrow"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 13l6-6 6 6M6 19l6-6 6 6"/></svg></span><span class="move-text"><span class="move-direction"></span><span class="move-label"></span></span><span class="move-key" aria-hidden="true"></span>';
    button.querySelector('.move-label').textContent = option.label;
    button.querySelector('.move-key').textContent = option.shortcut;
    button.title = `Move to ${option.label} · ${option.shortcut}`;
    button.setAttribute('aria-keyshortcuts', String(option.shortcut));
    button.addEventListener('click', () => move(option.id));
    return button;
  });
  $('compass-paths').replaceChildren(...movementButtons);
}
const svgElement = (name, attributes) => {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
};
function buildMap() {
  const nodes = Object.values(world.locations);
  const xs = nodes.map(node => node.position[0]);
  const ys = nodes.map(node => node.position[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const scale = Math.min(170 / (maxX - minX || 1), 240 / (maxY - minY || 1));
  mapPoints = Object.fromEntries(nodes.map(node => [node.id, [
    105 + (node.position[0] - (minX + maxX) / 2) * scale,
    142 + ((minY + maxY) / 2 - node.position[1]) * scale,
  ]]));
  const svg = $('deck-map');
  svg.setAttribute('viewBox', '0 0 210 285');
  for (const [a, b] of world.connections) svg.append(svgElement('line', {
    x1: mapPoints[a][0], y1: mapPoints[a][1], x2: mapPoints[b][0], y2: mapPoints[b][1], class: 'map-line',
  }));
  svg.append(svgElement('path', {id: 'map-facing', class: 'map-facing', d: 'M0 0 L-13 -25 Q0 -31 13 -25 Z'}));
  for (const node of nodes) {
    const circle = svgElement('circle', {cx: mapPoints[node.id][0], cy: mapPoints[node.id][1], r: 4.5, class: 'map-node', 'data-location': node.id});
    const title = svgElement('title', {});
    title.textContent = node.label;
    circle.append(title);
    svg.append(circle);
  }
}

function buildCompass() {
  for (let angle = 0; angle < 360; angle += 10) {
    $('compass-ticks').append(svgElement('line', {x1: 150, y1: 23, x2: 150,
      y2: angle % 90 === 0 ? 37 : 30, transform: `rotate(${angle} 150 150)`}));
  }
}
async function move(destination) {
  if (opening !== 'complete') return;
  if (loading || destination === locationId) return;
  if (locationId && !world.locations[locationId].neighbors.includes(destination)) return;
  setLoading(true);
  $('error').hidden = true;
  const hadNavigationFocus = $('navigation').contains(document.activeElement);
  try {
    const location = world.locations[destination];
    const texture = await viewer.load(imageURL(location));
    const arrival = viewer.show(texture, world.locations[locationId]?.position, location.position);
    $('explorer').setAttribute('data-moving', 'true');
    requestDraw();
    // Keep movement locked until arrival so rapid clicks cannot skip views or
    // start a second transition from a half-blended image.
    await arrival;
    locationId = destination;
    visited.add(destination);
    $('location').textContent = location.label;
    const ids = Object.keys(world.locations);
    $('position-number').textContent = `POSITION ${String(ids.indexOf(locationId) + 1).padStart(2, '0')} / ${String(ids.length).padStart(2, '0')}`;
    $('explored').textContent = `${visited.size} / ${ids.length} visited`;
    $('status').textContent = `${location.label}. ${location.neighbors.length} available paths.`;
    for (const node of $('deck-map').querySelectorAll('.map-node')) {
      node.classList.toggle('current', node.dataset.location === destination);
      node.classList.toggle('visited', visited.has(node.dataset.location));
    }
    buildMovement();
    document.title = `${location.label} — Submarine`;
    requestDraw();
    preloadNeighbors();
    if (hadNavigationFocus) canvas.focus({preventScroll: true});
  } catch (error) {
    showError(error, () => move(destination));
  } finally {
    $('explorer').removeAttribute('data-moving');
    setLoading(false);
  }
}
function look(yaw, pitch, fov = view.fov) {
  turn = null;
  view.yaw = normalizeYaw(yaw);
  view.pitch = clamp(pitch, -90, 90);
  view.fov = clamp(fov, 45, 100);
  requestDraw();
}
function nextQuarterTurn(angle, direction) {
  return (direction > 0 ? Math.floor(angle / 90) + 1 : Math.ceil(angle / 90) - 1) * 90;
}
function updateTurn(now) {
  if (!turn) return;
  const {progress, active} = transitionFrame(now - turn.started, viewer?.motionPreference.matches ? 0 : TURN_DURATION);
  turn.currentYaw = turn.fromYaw + (turn.yaw - turn.fromYaw) * progress;
  view.yaw = normalizeYaw(turn.currentYaw);
  view.pitch = turn.fromPitch + (turn.pitch - turn.fromPitch) * progress;
  if (active) requestDraw();
  else turn = null;
}
function snapTurn(yawDirection, pitchDirection) {
  const now = performance.now();
  updateTurn(now);
  // Keep yaw unwrapped during a turn so crossing north follows the pressed
  // direction. Repeated presses advance the target; reversing turns back now.
  const fromYaw = turn?.currentYaw ?? view.yaw;
  const yawTarget = turn?.yaw ?? view.yaw;
  const pitchTarget = turn?.pitch ?? view.pitch;
  const yawBase = Math.sign(yawTarget - fromYaw) === yawDirection ? yawTarget : fromYaw;
  const pitchBase = Math.sign(pitchTarget - view.pitch) === pitchDirection ? pitchTarget : view.pitch;
  turn = {
    fromYaw, fromPitch: view.pitch, currentYaw: fromYaw,
    yaw: yawDirection ? nextQuarterTurn(yawBase, yawDirection) : yawTarget,
    pitch: pitchDirection ? clamp(nextQuarterTurn(pitchBase, pitchDirection), -90, 90) : pitchTarget,
    started: now,
  };
  requestDraw();
}
canvas.addEventListener('pointerdown', event => {
  if (opening === 'loading' || opening === 'preparing' || (opening === 'transition' && openingScene === 'submarine')) return;
  if (event.button !== 0 || pointer) return;
  event.preventDefault();
  updateTurn(performance.now());
  turn = null;
  canvas.focus({preventScroll: true});
  pointer = {id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, dragged: false};
  canvas.setPointerCapture(event.pointerId);
  canvas.classList.add('dragging');
});
canvas.addEventListener('pointermove', event => {
  hoverPointer = event.pointerType === 'touch' ? null : {x: event.clientX, y: event.clientY};
  if (opening === 'desk') requestDraw();
  if (pointer?.id !== event.pointerId) return;
  if (Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > 6) pointer.dragged = true;
  const sensitivity = view.fov / canvas.clientWidth * 1.3;
  look(view.yaw - (event.clientX - pointer.x) * sensitivity, view.pitch + (event.clientY - pointer.y) * sensitivity);
  pointer.x = event.clientX;
  pointer.y = event.clientY;
});
canvas.addEventListener('pointerleave', () => { hoverPointer = null; requestDraw(); });
function stopDragging() { pointer = null; canvas.classList.remove('dragging'); requestDraw(); }
canvas.addEventListener('pointerup', event => {
  if (opening === 'desk' && pointer?.id === event.pointerId && !pointer.dragged) {
    const rect = canvas.getBoundingClientRect();
    const x = 2 * (event.clientX - rect.left) / rect.width - 1;
    const y = 1 - 2 * (event.clientY - rect.top) / rect.height;
    if (isPaperPoint(view, rect.width / rect.height, x, y)) beginOpening();
  }
  stopDragging();
});
canvas.addEventListener('pointercancel', stopDragging);
canvas.addEventListener('lostpointercapture', stopDragging);
window.addEventListener('blur', stopDragging);
canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  showError(new Error('The graphics connection was interrupted. Reload to continue.'));
});
canvas.addEventListener('webglcontextrestored', () => location.reload());
window.addEventListener('resize', () => { viewer?.resize(); requestDraw(); });
$('north').onclick = () => look(0, 0);
$('zoom-in').onclick = () => look(view.yaw, view.pitch, view.fov - 10);
$('zoom-out').onclick = () => look(view.yaw, view.pitch, view.fov + 10);
$('map-toggle').onclick = () => {
  const open = $('map-panel').hidden;
  $('map-panel').hidden = !open;
  $('map-toggle').setAttribute('aria-expanded', String(open));
  $('map-toggle').setAttribute('aria-label', open ? 'Hide deck map' : 'Show deck map');
};
$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await $('explorer').requestFullscreen();
  } catch { $('status').textContent = 'Fullscreen is unavailable in this browser.'; }
};
document.addEventListener('fullscreenchange', () => {
  $('fullscreen').setAttribute('aria-label', document.fullscreenElement ? 'Exit fullscreen' : 'Enter fullscreen');
});
$('retry').onclick = () => retryAction?.();
document.addEventListener('keydown', event => {
  if (opening === 'preparing' || opening === 'loading' || (opening === 'transition' && openingScene === 'submarine')) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key.toLowerCase();
  const turns = {arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, 1], arrowdown: [0, -1]};
  if (turns[key]) {
    event.preventDefault();
    if (event.repeat) return;
    snapTurn(...turns[key]);
  } else if (key === 'm' && opening === 'complete') $('map-toggle').click();
  else if (key === 'escape' && !$('map-panel').hidden) $('map-toggle').click();
  else if (world && locationId && !loading) {
    if (/^[1-9]$/.test(key)) movementButtons[Number(key) - 1]?.click();
    const headings = {w: 0, d: 90, s: 180, a: -90};
    if (Object.hasOwn(headings, key)) {
      const destination = chooseStep(world, locationId, view.yaw, headings[key]);
      if (destination) move(destination);
      else $('status').textContent = 'There is no connected path in that direction.';
    }
  }
});
async function readManifest() {
  const response = await fetch(manifestURL, {cache: 'no-cache'});
  if (!response.ok) throw new Error(`Couldn't load ${manifestURL.pathname} (${response.status}).`);
  // Rerendered files keep their names. Version image URLs with the manifest so
  // preloading cannot bring back pictures from an earlier render pass.
  manifestVersion = response.headers.get('etag') || response.headers.get('last-modified') || String(Date.now());
  baseManifestText = await response.text();
  return JSON.parse(baseManifestText);
}

async function readVisualState(name) {
  if (!name || name === 'default') return {state: null, url: null};
  const registryURL = new URL('./states.json', manifestURL);
  const registryResponse = await fetch(registryURL, {cache: 'no-cache'});
  if (!registryResponse.ok) throw new Error(`No packed visual states are available (${registryResponse.status}).`);
  const states = validateStateRegistry(await registryResponse.json());
  if (!Object.hasOwn(states, name)) throw new Error(`Unknown panorama state: ${name}.`);
  const url = new URL(states[name].file, registryURL);
  const response = await fetch(url, {cache: 'no-cache'});
  if (!response.ok) throw new Error(`Could not load state ${name} (${response.status}).`);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(baseManifestText));
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return {state: validatePackedState(await response.json(), baseManifest, name, hex), url};
}

// Gameplay can import this to change the appearance without moving the camera.
// Each state is a complete appearance relative to the base; states do not stack.
export async function setVisualState(name = 'default') {
  if (opening !== 'complete') throw new Error('Wait for the opening scene to finish before changing state.');
  if (!world || loading) throw new Error('Wait for the current panorama to finish loading before changing state.');
  setLoading(true);
  try {
    const selected = await readVisualState(name);
    const location = world.locations[locationId];
    const texture = await viewer.load(panoramaAsset(location, manifestURL, selected.state, selected.url, manifestVersion));
    // Commit only after loading succeeds, keeping the previous state usable on failure.
    visualState = selected.state;
    visualStateURL = selected.url;
    await viewer.show(texture, location.position, location.position);
    const url = new URL(window.location.href);
    if (visualState) url.searchParams.set('state', visualState.state);
    else url.searchParams.delete('state');
    history.replaceState(null, '', url);
    $('status').textContent = `${location.label}. Appearance: ${visualState?.state ?? 'default'}.`;
    requestDraw();
    preloadNeighbors();
  } finally {
    setLoading(false);
  }
}
async function readMap() {
  const response = await fetch(new URL('./map.mmd', import.meta.url));
  if (!response.ok) throw new Error(`Could not load map.mmd (${response.status}).`);
  return parseMermaid(await response.text());
}
async function boot() {
  try {
    viewer = new PanoramaViewer(canvas);
    const [manifest, navigation] = await Promise.all([
      readManifest(), readMap(),
    ]);
    world = createWorld(manifest, navigation);
    baseManifest = manifest;
    const selected = await readVisualState(new URLSearchParams(window.location.search).get('state'));
    visualState = selected.state;
    visualStateURL = selected.url;
    buildCompass();
    buildMap();
    const recruitment = await viewer.load(new URL(OPENING_ASSETS.recruitment, import.meta.url).href);
    openingTextures = {recruitment};
    openingScene = 'recruitment';
    await viewer.show(recruitment);
    opening = 'desk';
    $('explorer').dataset.opening = opening;
    $('location').textContent = 'Recruiting center';
    document.title = 'Recruiting center — Submarine';
    $('status').textContent = 'Seated at the recruiting desk. Click to explore.';
    setLoading(false);
    look(0, -18, OPENING_FOV);
    viewer.preload([imageURL(world.locations[world.start])]);
  } catch (error) {
    setLoading(false);
    showError(error);
  }
}
boot();
