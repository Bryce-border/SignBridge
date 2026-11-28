import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CAPTURE_LIMIT, frameChange, visionRequestFrames } from '../src/vision/visionSamples';

test('短片保留每一帧，长片保留首尾、动作变化与原始时序', () => {
  const samples = Array.from({ length: CAPTURE_LIMIT }, (_, i) => ({ url: String(i), change: i < 12 ? 24 : 0 }));
  assert.deepEqual(visionRequestFrames(samples.slice(0, 4)), ['0', '1', '2', '3']);
  const chosen = visionRequestFrames(samples).map(Number);
  assert.equal(chosen.length, 24);
  assert.equal(chosen[0], 0);
  assert.equal(chosen.at(-1), CAPTURE_LIMIT - 1);
  assert.ok(chosen.every((index, i) => !i || index > chosen[i - 1]));
  assert.ok(chosen.filter(index => index < 12).length > 6);
  const held = new Uint8ClampedArray([20, 20, 20, 255]);
  assert.equal(frameChange(held, held), 0);
  assert.ok(frameChange(held, new Uint8ClampedArray([90, 90, 90, 255])) > 0);
});
