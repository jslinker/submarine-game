export const OPENING_ASSETS = {
  recruitment: 'panoramas/navy_office_blender.png',
};

export const OPENING_FOV = 80;
export const PAPER_UV = [[.4563, .6333], [.5128, .6280], [.5448, .6932], [.4497, .7128]];
export const PAPER_CENTER = PAPER_UV.reduce((center, [u, v]) => [center[0] + u / 4, center[1] + v / 4], [0, 0]);

const ease = value => value * value * (3 - 2 * value);
export function openingFrame(elapsed, reducedMotion = false) {
  const time = Math.max(0, elapsed);
  const blackAt = reducedMotion ? 1200 : 8200;
  const revealAt = blackAt + 700;
  const end = revealAt + 1800;
  const closure = Math.min(1, time / blackAt);
  return {
    scene: time >= blackAt ? 'submarine' : 'recruitment',
    radius: 150 * (1 - ease(closure)),
    vignetteOpacity: reducedMotion ? 0 : ease(Math.min(1, time / 2200)),
    blackout: time < blackAt ? ease(closure)
      : time < revealAt ? 1 : 1 - ease(Math.min(1, (time - revealAt) / 1800)),
    done: time >= end,
  };
}

// Project the paper's spherical position using the same camera basis as WebGL.
export function paperPosition(view, aspect) {
  const radians = Math.PI / 180;
  const yaw = view.yaw * radians, pitch = view.pitch * radians;
  const targetYaw = (PAPER_CENTER[0] - .5) * 2 * Math.PI;
  const targetPitch = (.5 - PAPER_CENTER[1]) * Math.PI;
  const ray = [Math.sin(targetYaw) * Math.cos(targetPitch), Math.cos(targetYaw) * Math.cos(targetPitch), Math.sin(targetPitch)];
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
  const vertices = PAPER_UV.map(([u, v]) => {
    const longitude = (u - .5) * 2 * Math.PI, latitude = (.5 - v) * Math.PI;
    return [Math.sin(longitude) * Math.cos(latitude), Math.cos(longitude) * Math.cos(latitude), Math.sin(latitude)];
  });
  const center = vertices.reduce((sum, vertex) => sum.map((value, index) => value + vertex[index]), [0, 0, 0]);
  const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
  // Straight edges of the Blender paper trace great-circle arcs on the sphere.
  return vertices.every((a, index) => {
    const b = vertices[(index + 1) % vertices.length];
    const normal = [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
    return dot(normal, ray) * dot(normal, center) >= 0;
  });
}
