export const OPENING_ASSETS = {
  recruitment: 'panoramas/navy_recruitment_desk_v2.jpg',
  hospital: 'panoramas/hospital_bed_iv_v2.jpg',
};

export const OPENING_FOV = 60;
export const PAPER_UV = [[.443, .684], [.553, .684], [.576, .894], [.423, .894]];

// Deliberate, irregular cuts, measured from the paper interaction.
const CUTS = [1800, 2450, 3700, 4150, 4900, 5500, 6100, 6500, 7000];
export function openingFrame(elapsed, reducedMotion = false) {
  const time = Math.max(0, elapsed);
  const blackAt = reducedMotion ? 1200 : 8200;
  const revealAt = blackAt + 700;
  const end = revealAt + 1800;
  const closure = Math.min(1, time / blackAt);
  const hospital = !reducedMotion && CUTS.filter(cut => time >= cut).length % 2 === 1;
  return {
    scene: time >= blackAt ? 'submarine' : hospital ? 'hospital' : 'recruitment',
    radius: 105 * (1 - closure * closure),
    blackout: time < blackAt ? Math.max(0, (closure - .82) / .18)
      : time < revealAt ? 1 : Math.max(0, 1 - (time - revealAt) / 1800),
    done: time >= end,
  };
}

// Project the paper's spherical position using the same camera basis as WebGL.
export function paperPosition(view, aspect) {
  const radians = Math.PI / 180;
  const yaw = view.yaw * radians, pitch = view.pitch * radians;
  const targetPitch = -52 * radians;
  const ray = [0, Math.cos(targetPitch), Math.sin(targetPitch)];
  const forward = [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)];
  const right = [Math.cos(yaw), -Math.sin(yaw), 0];
  const up = [-Math.sin(yaw) * Math.sin(pitch), -Math.cos(yaw) * Math.sin(pitch), Math.cos(pitch)];
  const dot = vector => vector.reduce((sum, value, i) => sum + value * ray[i], 0);
  const depth = dot(forward);
  const scale = Math.tan(view.fov * radians / 2);
  const x = dot(right) / (depth * scale), y = dot(up) * aspect / (depth * scale);
  return {left: (x + 1) * 50, top: (1 - y) * 50, visible: depth > 0 && Math.abs(x) < .95 && Math.abs(y) < .95};
}

export function isPaperPoint(view, aspect, x, y) {
  const radians = Math.PI / 180;
  const yaw = view.yaw * radians, pitch = view.pitch * radians;
  const scale = Math.tan(view.fov * radians / 2);
  const horizontal = x * scale, vertical = y * scale / aspect;
  const ray = [
    Math.sin(yaw) * Math.cos(pitch) + horizontal * Math.cos(yaw) - vertical * Math.sin(yaw) * Math.sin(pitch),
    Math.cos(yaw) * Math.cos(pitch) - horizontal * Math.sin(yaw) - vertical * Math.cos(yaw) * Math.sin(pitch),
    Math.sin(pitch) + vertical * Math.cos(pitch),
  ];
  const longitude = Math.atan2(ray[0], ray[1]) / radians;
  const latitude = Math.atan2(ray[2], Math.hypot(ray[0], ray[1])) / radians;
  const u = .5 + longitude / 360, v = .5 - latitude / 180;
  let inside = false;
  for (let i = 0, j = PAPER_UV.length - 1; i < PAPER_UV.length; j = i++) {
    const [xi, yi] = PAPER_UV[i], [xj, yj] = PAPER_UV[j];
    if ((yi > v) !== (yj > v) && u < (xj - xi) * (v - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
