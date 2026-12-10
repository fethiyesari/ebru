import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  exitStage,
  createCrumpleMesh,
  tossPath,
  CRUMPLE_DURATION,
  TOSS_DURATION,
  SLIDE_DURATION,
} from '../js/sheet-exit.js';

test('a binned sheet is crumpled first and tossed after', () => {
  assert.deepEqual(exitStage('bin', 0), { crumple: 0, toss: 0, slide: 0, done: false });

  const crumpling = exitStage('bin', CRUMPLE_DURATION / 2);
  assert.ok(crumpling.crumple > 0 && crumpling.crumple < 1);
  assert.equal(crumpling.toss, 0);

  const tossing = exitStage('bin', CRUMPLE_DURATION + TOSS_DURATION / 2);
  assert.equal(tossing.crumple, 1);
  assert.ok(Math.abs(tossing.toss - 0.5) < 1e-9);
  assert.equal(tossing.done, false);

  assert.equal(exitStage('bin', CRUMPLE_DURATION + TOSS_DURATION).done, true);
});

test('a saved sheet slides off without crumpling', () => {
  const halfway = exitStage('slide', SLIDE_DURATION / 2);
  assert.equal(halfway.crumple, 0);
  assert.ok(halfway.slide > 0 && halfway.slide < 1);
  assert.equal(exitStage('slide', SLIDE_DURATION).done, true);
});

test('the crumple mesh covers the whole sheet and gathers it into a ball', () => {
  const mesh = createCrumpleMesh(Math.random);
  const us = mesh.vertices.map((vertex) => vertex.u);
  const vs = mesh.vertices.map((vertex) => vertex.v);
  assert.equal(Math.min(...us), 0);
  assert.equal(Math.max(...us), 1);
  assert.equal(Math.min(...vs), 0);
  assert.equal(Math.max(...vs), 1);
  for (const vertex of mesh.vertices) assert.ok(Math.hypot(vertex.ballX, vertex.ballY) <= 85);
  for (const shade of mesh.shades) assert.ok(shade >= -1 && shade <= 1);
});

test('the tossed ball leaves past the left edge of any window', () => {
  for (const [startX, windowHeight] of [[300, 700], [900, 1100], [190, 812]]) {
    const size = 80;
    const start = tossPath(0, { startX, size, windowHeight });
    assert.equal(start.x, 0);
    assert.equal(start.y, 0);
    const end = tossPath(1, { startX, size, windowHeight });
    const rightEdge = startX + end.x + (size / 2) * end.scale;
    assert.ok(rightEdge < 0, `still visible at ${rightEdge}px`);
    const top = Math.min(...[0.25, 0.5].map((t) => tossPath(t, { startX, size, windowHeight }).y));
    assert.ok(top < 0 && top >= -240, 'arcs up, but not off the top of the window');
  }
});
