import test from 'node:test';
import assert from 'node:assert/strict';
import {openingFrame, paperPosition, isPaperPoint} from '../opening.js';

test('opening closes over alternating scenes, holds black, and reveals submarine', () => {
  assert.equal(openingFrame(0).scene, 'recruitment');
  assert.equal(openingFrame(1900).scene, 'hospital');
  assert.equal(openingFrame(2500).scene, 'recruitment');
  let previousRadius = Infinity;
  for (let time = 0; time <= 8200; time += 100) {
    const state = openingFrame(time);
    assert.ok(state.radius <= previousRadius);
    previousRadius = state.radius;
  }
  assert.equal(openingFrame(8200).scene, 'submarine');
  assert.equal(openingFrame(8200).blackout, 1);
  assert.equal(openingFrame(8800).blackout, 1);
  assert.equal(openingFrame(9800).blackout, .5);
  assert.equal(openingFrame(10700).blackout, 0);
  assert.equal(openingFrame(10700).done, true);
});

test('reduced motion preserves the blackout and arrival without flickering', () => {
  for (let time = 0; time < 1200; time += 100) assert.equal(openingFrame(time, true).scene, 'recruitment');
  assert.equal(openingFrame(1200, true).blackout, 1);
  assert.equal(openingFrame(3700, true).done, true);
});

test('paper follows camera projection and hides behind viewer', () => {
  const centered = paperPosition({yaw: 0, pitch: -52, fov: 80}, 16 / 9);
  assert.equal(centered.visible, true);
  assert.ok(Math.abs(centered.left - 50) < 1e-8);
  assert.ok(Math.abs(centered.top - 50) < 1e-8);
  assert.equal(paperPosition({yaw: 180, pitch: 0, fov: 80}, 16 / 9).visible, false);
  assert.equal(paperPosition({yaw: 0, pitch: -40, fov: 80}, 16 / 9).visible, true);
  assert.equal(isPaperPoint({yaw: 0, pitch: -52, fov: 80}, 16 / 9, 0, 0), true);
  assert.equal(isPaperPoint({yaw: 180, pitch: 0, fov: 80}, 16 / 9, 0, 0), false);
  assert.equal(isPaperPoint({yaw: 0, pitch: 0, fov: 80}, 16 / 9, 0, 0), false);
});
