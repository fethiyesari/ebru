import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, FALL_DURATION, MAX_RIPPLES, RIPPLE_LIFETIME } from '../js/simulation.js';
import { polygonArea } from '../js/marbling.js';

const STEP = 1 / 60;

function runUntilSettled(sim, maxSeconds = 10) {
  for (let t = 0; t < maxSeconds && !sim.isSettled; t += STEP) sim.update(STEP);
  assert.ok(sim.isSettled, 'simulation should settle');
}

const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);

test('a drop falls before it touches the water', () => {
  const sim = new Simulation(1200, 800);
  sim.addDrop(600, 400, 40, '#2b3a67');
  sim.update(FALL_DURATION / 2);
  assert.equal(sim.drops.length, 0);
  assert.equal(sim.fallers.length, 1);
  sim.update(FALL_DURATION);
  assert.equal(sim.drops.length, 1);
  assert.equal(sim.fallers.length, 0);
  assert.equal(sim.ripples.length, 1);
});

test('a delayed drop lands later', () => {
  const sim = new Simulation(1200, 800);
  sim.addDrop(600, 400, 40, '#2b3a67', 0.1);
  sim.update(FALL_DURATION);
  assert.equal(sim.drops.length, 0);
  sim.update(0.1);
  assert.equal(sim.drops.length, 1);
});

test('a landed drop spreads to its full size', () => {
  const sim = new Simulation(1200, 800);
  sim.addDrop(600, 400, 40, '#2b3a67');
  runUntilSettled(sim);
  near(polygonArea(sim.drops[0].points), Math.PI * 40 * 40, 15, 'area');
});

test('spreading paint pushes older paint without changing its area', () => {
  const sim = new Simulation(1200, 800);
  sim.addDrop(600, 400, 40, '#2b3a67');
  runUntilSettled(sim);
  const before = polygonArea(sim.drops[0].points);

  sim.addDrop(700, 400, 30, '#9e3b2c');
  runUntilSettled(sim);
  near(polygonArea(sim.drops[0].points), before, before * 0.005, 'older drop area');
});

test('a drop landing inside older paint becomes a ring inside it', () => {
  const sim = new Simulation(1200, 800);
  sim.addDrop(600, 400, 40, '#2b3a67');
  runUntilSettled(sim);
  const before = polygonArea(sim.drops[0].points);

  sim.addDrop(610, 400, 30, '#9e3b2c');
  runUntilSettled(sim);
  const enclosedArea = Math.PI * 30 * 30;
  near(polygonArea(sim.drops[0].points), before + enclosedArea, before * 0.005, 'outer outline');
});

test('paint pushed far outside the tank is forgotten', () => {
  const sim = new Simulation(100, 100);
  sim.addDrop(5, 50, 4, '#2b3a67');
  runUntilSettled(sim);
  sim.addDrop(60, 50, 400, '#9e3b2c');
  runUntilSettled(sim);
  assert.equal(sim.drops.length, 1);
  assert.equal(sim.drops[0].color, '#9e3b2c');
});

test('ripples are capped and fade away', () => {
  const sim = new Simulation(1200, 800);
  for (let i = 0; i < MAX_RIPPLES + 4; i++) sim.addDrop(30 + i * 40, 400, 10, '#2b3a67');
  sim.update(FALL_DURATION);
  assert.equal(sim.ripples.length, MAX_RIPPLES);
  sim.update(RIPPLE_LIFETIME);
  assert.equal(sim.ripples.length, 0);
});

test('clear empties the tank', () => {
  const sim = new Simulation(1200, 800);
  sim.addDrop(600, 400, 40, '#2b3a67');
  runUntilSettled(sim);
  sim.clear();
  assert.equal(sim.drops.length, 0);
  assert.ok(sim.isSettled);
});

test('a stroke drags paint along its path', () => {
  const sim = new Simulation(1200, 800);
  sim.addDrop(600, 400, 40, '#2b3a67');
  runUntilSettled(sim);
  const before = polygonArea(sim.drops[0].points);
  sim.stroke(540, 400, 700, 400, { radius: 10 });
  const xs = sim.drops[0].points.filter((_, i) => i % 2 === 0);
  assert.ok(Math.max(...xs) > 660, 'paint is pulled out to the right');
  near(polygonArea(sim.drops[0].points), before, before * 0.01, 'area');
});

test('a comb stroke moves paint under every tine', () => {
  const sim = new Simulation(1200, 800);
  sim.addDrop(600, 400, 120, '#2b3a67');
  runUntilSettled(sim);
  sim.stroke(450, 400, 750, 400, { radius: 6, comb: { axisX: 0, axisY: 1, spacing: 40 } });
  assert.ok(sim.drops[0].points.length > 2000, 'outline gained the combed detail');
});

test('restoring a snapshot brings back the earlier tank', () => {
  const sim = new Simulation(1200, 800);
  sim.addDrop(600, 400, 40, '#2b3a67');
  runUntilSettled(sim);
  const saved = sim.snapshot();
  const savedPoints = saved.drops[0].points.slice();

  sim.stroke(540, 400, 700, 400, { radius: 10 });
  sim.addDrop(300, 300, 30, '#9e3b2c');
  sim.restore(saved);

  assert.equal(sim.drops.length, 1);
  assert.equal(sim.fallers.length, 0);
  assert.deepEqual(sim.drops[0].points, savedPoints);
  sim.stroke(540, 400, 700, 400, { radius: 10 });
  assert.deepEqual(saved.drops[0].points, savedPoints, 'the snapshot itself is untouched');
});

test('drops spreading at the same time each reach their full size', () => {
  const sim = new Simulation(1000, 1400);
  const centres = [[400, 600], [470, 600], [430, 660], [520, 640]];
  centres.forEach(([x, y], i) => sim.addDrop(x, y, 60, `c${i}`, i * 0.02));
  runUntilSettled(sim);
  // The newest drop is never pushed, so it must be a full circle.
  near(polygonArea(sim.drops.at(-1).points), Math.PI * 60 * 60, 60, 'newest drop');
  // Older drops were pushed around but keep their area, unless a newer drop landed
  // inside them, in which case their outline also encloses that drop.
  for (const drop of sim.drops) {
    assert.ok(polygonArea(drop.points) > Math.PI * 60 * 60 * 0.98, `${drop.color} spread`);
  }
});

test('the listener hears every push of a landing drop and every step of a stroke', () => {
  const sim = new Simulation(1200, 800);
  const pushes = [];
  const strokes = [];
  sim.listener = {
    onDrop: (x, y, radius) => pushes.push({ x, y, radius }),
    onStroke: (steps, radius, comb) => strokes.push({ steps, radius, comb }),
  };
  sim.addDrop(600, 400, 40, '#2b3a67');
  runUntilSettled(sim);
  assert.ok(pushes.length > 1);
  assert.ok(pushes.every(({ x, y }) => x === 600 && y === 400));
  const pushedSq = pushes.reduce((sum, { radius }) => sum + radius * radius, 0);
  near(Math.sqrt(pushedSq), 40, 0.1, 'the pushes add up to the drop');

  sim.stroke(100, 400, 1100, 400, { radius: 10 });
  assert.equal(strokes.length, 1);
  const { steps, radius } = strokes[0];
  assert.equal(radius, 10);
  assert.equal(steps.length % 4, 0);
  assert.deepEqual(steps.slice(0, 2), [100, 400]);
  const moved = steps.reduce((sum, value, i) => (i % 4 === 2 ? sum + value : sum), 0);
  near(moved, 1000, 1e-6, 'the steps cover the stroke');
});

test('released drops are handed over and forgotten', () => {
  const sim = new Simulation(1200, 800);
  sim.addDrop(600, 400, 40, '#2b3a67');
  runUntilSettled(sim);
  const drops = sim.releaseDrops();
  assert.equal(drops.length, 1);
  assert.equal(sim.drops.length, 0);
});
