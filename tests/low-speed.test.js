import test from 'node:test';
import assert from 'node:assert/strict';
import { LowSpeedMonitor } from '../dist/index.js';

test('low speed monitor triggers only after a continuous threshold window', () => {
  const monitor = new LowSpeedMonitor({ thresholdBytesPerSecond: 100, durationMs: 1_000 });

  assert.equal(monitor.update(99, 0), false);
  assert.equal(monitor.update(80, 999), false);
  assert.equal(monitor.update(100, 1_000), true);
});

test('low speed monitor resets after a healthy sample', () => {
  const monitor = new LowSpeedMonitor({ thresholdBytesPerSecond: 100, durationMs: 1_000 });

  assert.equal(monitor.update(50, 0), false);
  assert.equal(monitor.update(101, 500), false);
  assert.equal(monitor.update(50, 1_400), false);
  assert.equal(monitor.update(50, 2_400), true);
});

test('low speed monitor triggers once until reset', () => {
  const monitor = new LowSpeedMonitor({ thresholdBytesPerSecond: 100, durationMs: 1_000 });

  assert.equal(monitor.update(50, 0), false);
  assert.equal(monitor.update(50, 1_000), true);
  assert.equal(monitor.update(50, 2_000), false);
  monitor.reset();
  assert.equal(monitor.update(50, 3_000), false);
});
