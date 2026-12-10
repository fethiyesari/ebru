import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDrop,
  displaceByDrop,
  displaceByLine,
  displaceByStylus,
  displaceByComb,
  resample,
  polygonArea,
} from '../js/marbling.js';

const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);

test('a new drop is a circle with the requested area', () => {
  const drop = createDrop(100, 100, 40, '#c0392b', 512);
  near(polygonArea(drop.points), Math.PI * 40 * 40, 10, 'area');
});

test('drop displacement follows |P-C|^2 + r^2', () => {
  const points = [130, 100];
  displaceByDrop(points, 100, 100, 40);
  near(points[0], 150, 1e-9, 'x');
  near(points[1], 100, 1e-9, 'y');
});

test('a point exactly at the drop centre stays finite', () => {
  const points = [50, 50];
  displaceByDrop(points, 50, 50, 10);
  assert.ok(points.every(Number.isFinite));
});

test('incremental drops compose into one larger drop', () => {
  const once = [30, 70, -12, 5];
  const stepped = once.slice();
  displaceByDrop(once, 0, 0, 25);
  const steps = 20;
  for (let i = 0; i < steps; i++) displaceByDrop(stepped, 0, 0, 25 / Math.sqrt(steps));
  once.forEach((value, i) => near(stepped[i], value, 1e-9, `coordinate ${i}`));
});

test('a nearby drop pushes existing paint without changing its area', () => {
  const existing = createDrop(100, 100, 30, '#1f4e79', 512);
  const before = polygonArea(existing.points);
  for (let i = 0; i < 30; i++) {
    displaceByDrop(existing.points, 140, 100, 25 / Math.sqrt(30));
    existing.points = resample(existing.points, 1);
  }
  near(polygonArea(existing.points), before, before * 0.005, 'area');
});

test('line displacement moves points on the line by the full shift', () => {
  const points = [10, 0];
  displaceByLine(points, 0, 0, 1, 0, 20, 5);
  near(points[0], 30, 1e-9, 'x');
  near(points[1], 0, 1e-9, 'y');
});

test('line displacement halves at halfWidth and fades with distance', () => {
  const points = [0, 5, 0, 200];
  displaceByLine(points, 0, 0, 1, 0, 20, 5);
  near(points[0], 10, 1e-9, 'half width');
  near(points[2], 0, 1e-6, 'far away');
});

test('line displacement preserves paint area', () => {
  const drop = createDrop(0, 10, 30, '#e1b12c', 512);
  const before = polygonArea(drop.points);
  for (let i = 0; i < 40; i++) {
    displaceByLine(drop.points, 0, 0, 1, 0, 2, 12);
    drop.points = resample(drop.points, 1);
  }
  near(polygonArea(drop.points), before, before * 0.005, 'area');
});

test('resample inserts points only on long edges', () => {
  const square = [0, 0, 10, 0, 10, 1, 0, 1];
  const result = resample(square, 2);
  assert.equal(result.length / 2, 4 + 4 + 4);
  for (let i = 0; i < result.length; i += 2) {
    const j = (i + 2) % result.length;
    assert.ok(Math.hypot(result[j] - result[i], result[j + 1] - result[i + 1]) <= 2 + 1e-9);
  }
  near(polygonArea(result), 10, 1e-9, 'area');
});

test('resample returns the same array when nothing is stretched', () => {
  const square = [0, 0, 1, 0, 1, 1, 0, 1];
  assert.equal(resample(square, 2), square);
});

test('paint under a stylus moves with it and distant paint stays', () => {
  const points = [50, 50, 400, 50];
  displaceByStylus(points, 50, 50, 3, -2, 10);
  near(points[0], 53, 1e-9, 'tip x');
  near(points[1], 48, 1e-9, 'tip y');
  assert.equal(points[2], 400);
  assert.equal(points[3], 50);
});

test('dragging a stylus through paint preserves its area', () => {
  const drop = createDrop(0, 0, 40, '#2b3a67', 512);
  const before = polygonArea(drop.points);
  for (let x = -60; x < 60; x += 2) {
    displaceByStylus(drop.points, x, 5, 2, 0, 10);
    drop.points = resample(drop.points, 1);
  }
  near(polygonArea(drop.points), before, before * 0.01, 'area');
});

test('every comb tine drags the paint beneath it', () => {
  const points = [0, 0, 0, 30, 0, -60];
  displaceByComb(points, 0, 0, 0, 1, 30, 2, 0, 8);
  // The back-flow around neighbouring tines slows each one down slightly.
  for (let i = 0; i < points.length; i += 2) near(points[i], 2, 0.1, `tine ${i / 2}`);
  near(points[0], points[2], 1e-9, 'tines move alike');
});

test('a comb of limited length leaves paint beyond its last tine alone', () => {
  // Two tines on each side of the middle one: tines at -60, -30, 0, 30 and 60.
  const points = [0, 60, 0, 90, 0, 150];
  displaceByComb(points, 0, 0, 0, 1, 30, 2, 0, 8, 2);
  near(points[0], 2, 0.1, 'last tine still drags');
  assert.ok(Math.abs(points[2]) < 0.5, 'one spacing past the end barely moves');
  assert.equal(points[4], 0, 'far past the end is untouched');
});

test('combing preserves paint area', () => {
  const drop = createDrop(0, 0, 50, '#9e3b2c', 512);
  const before = polygonArea(drop.points);
  for (let x = -80; x < 80; x += 2) {
    displaceByComb(drop.points, x, 0, 0, 1, 25, 2, 0, 7);
    drop.points = resample(drop.points, 1);
  }
  near(polygonArea(drop.points), before, before * 0.01, 'area');
});
