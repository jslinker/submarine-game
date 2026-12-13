import test from 'node:test';
import assert from 'node:assert/strict';
import {openingFrame, paperPosition, isPaperPoint, PAPER_CENTER} from '../opening.js';

test('opening smoothly closes over the office, holds black, and reveals submarine', () => {
  assert.equal(openingFrame(0).scene, 'recruitment');
  assert.equal(openingFrame(0).vignetteOpacity, 0);
  assert.equal(openingFrame(0).blackout, 0);
  assert.ok(openingFrame(16).vignetteOpacity < .001);
  assert.ok(openingFrame(16).blackout < .001);
  let previousRadius = Infinity;
  let previousBlackout = 0;
  for (let time = 0; time <= 8200; time += 100) {
    const state = openingFrame(time);
    assert.ok(state.radius <= previousRadius);
    assert.ok(state.blackout >= previousBlackout);
    if (time < 8200) assert.equal(state.scene, 'recruitment');
    previousRadius = state.radius;
    previousBlackout = state.blackout;
  }
  assert.equal(openingFrame(4100).blackout, .5);
  assert.equal(openingFrame(1100).vignetteOpacity, .5);
  assert.equal(openingFrame(8200).scene, 'submarine');
  assert.equal(openingFrame(8200).blackout, 1);
  assert.equal(openingFrame(8800).blackout, 1);
  assert.equal(openingFrame(9800).blackout, .5);
  assert.equal(openingFrame(10700).blackout, 0);
  assert.equal(openingFrame(10700).done, true);
});

test('reduced motion uses a gentle full-scene fade without a closing vignette', () => {
  for (let time = 0; time < 1200; time += 100) assert.equal(openingFrame(time, true).scene, 'recruitment');
  assert.equal(openingFrame(600, true).vignetteOpacity, 0);
  assert.equal(openingFrame(600, true).blackout, .5);
  assert.equal(openingFrame(1200, true).blackout, 1);
  assert.equal(openingFrame(3700, true).done, true);
});

test('paper follows camera projection and hides behind viewer', () => {
  const paperView = {yaw: (PAPER_CENTER[0] - .5) * 360, pitch: (.5 - PAPER_CENTER[1]) * 180, fov: 80};
  const centered = paperPosition(paperView, 16 / 9);
  assert.equal(centered.visible, true);
  assert.ok(Math.abs(centered.left - 50) < 1e-8);
  assert.ok(Math.abs(centered.top - 50) < 1e-8);
  assert.equal(paperPosition({yaw: 180, pitch: 0, fov: 80}, 16 / 9).visible, false);
  assert.equal(paperPosition({yaw: 0, pitch: -40, fov: 80}, 16 / 9).visible, true);
  assert.equal(isPaperPoint(paperView, 16 / 9, 0, 0), true);
  assert.equal(isPaperPoint({yaw: 180, pitch: 0, fov: 80}, 16 / 9, 0, 0), false);
  assert.equal(isPaperPoint({yaw: 0, pitch: 0, fov: 80}, 16 / 9, 0, 0), false);
});
