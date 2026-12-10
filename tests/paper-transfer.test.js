import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  transferStage,
  placeBubbles,
  UNROLL_DURATION,
  LAY_DURATION,
  SOAK_DURATION,
  FLIP_DURATION,
} from '../js/paper-transfer.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`);

test('the sheet is unrolled, laid, soaked, then turned over', () => {
  assert.deepEqual(transferStage(0), { phase: 'unroll', unroll: 0, contact: 0, flip: 0 });
  near(transferStage(UNROLL_DURATION / 2).unroll, 0.5);

  const laying = transferStage(UNROLL_DURATION + LAY_DURATION / 2);
  assert.equal(laying.phase, 'lay');
  assert.equal(laying.unroll, 1);
  near(laying.contact, 0.5);

  assert.equal(transferStage(UNROLL_DURATION + LAY_DURATION + 0.01).phase, 'soak');

  const turning = transferStage(UNROLL_DURATION + LAY_DURATION + SOAK_DURATION + FLIP_DURATION / 2);
  assert.equal(turning.phase, 'flip');
  near(turning.flip, 0.5);

  const end = UNROLL_DURATION + LAY_DURATION + SOAK_DURATION + FLIP_DURATION;
  assert.deepEqual(transferStage(end), { phase: 'done', unroll: 1, contact: 1, flip: 1 });
});

test('every part of the transfer only moves forward', () => {
  let last = transferStage(0);
  for (let t = 0.05; t < 6; t += 0.05) {
    const stage = transferStage(t);
    assert.ok(stage.unroll >= last.unroll && stage.contact >= last.contact && stage.flip >= last.flip);
    last = stage;
  }
});

test('most sheets trap no air, the rest one or two small bubbles inside the tank', () => {
  const sequence = (...values) => () => values.shift() ?? 0.5;
  assert.deepEqual(placeBubbles(sequence(0.9), 1000, 1400), []);

  const bubbles = placeBubbles(sequence(0.1, 0.99), 1000, 1400);
  assert.equal(bubbles.length, 2);
  for (const bubble of bubbles) {
    assert.ok(bubble.x > 0 && bubble.x < 1000 && bubble.y > 0 && bubble.y < 1400);
    assert.ok(bubble.radius >= 5 && bubble.radius <= 15);
  }
});
