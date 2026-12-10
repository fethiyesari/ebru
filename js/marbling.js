// Vector marbling model based on Aubrey Jaffer's "Mathematical Marbling".
// Every paint drop is a closed polygon stored as a flat array [x0, y0, x1, y1, ...].
// All transforms are area-preserving, so paint behaves like an incompressible fluid.

const MIN_DISTANCE_SQ = 1e-12;

export function createDrop(cx, cy, radius, color, vertexCount = 256) {
  const points = new Array(vertexCount * 2);
  for (let i = 0; i < vertexCount; i++) {
    const angle = (i / vertexCount) * Math.PI * 2;
    points[i * 2] = cx + Math.cos(angle) * radius;
    points[i * 2 + 1] = cy + Math.sin(angle) * radius;
  }
  return { color, points };
}

// Pushes every point radially away from (cx, cy) so that a new circle of the given
// radius fits in the middle: |P' - C|^2 = |P - C|^2 + r^2.
// Two drops at the same centre compose into one drop of radius sqrt(r1^2 + r2^2),
// which lets the caller animate a drop by applying small radius increments.
export function displaceByDrop(points, cx, cy, radius) {
  const rSq = radius * radius;
  for (let i = 0; i < points.length; i += 2) {
    const dx = points[i] - cx;
    const dy = points[i + 1] - cy;
    const dSq = dx * dx + dy * dy;
    if (dSq < MIN_DISTANCE_SQ) {
      points[i] = cx + radius;
      continue;
    }
    const scale = Math.sqrt(1 + rSq / dSq);
    points[i] = cx + dx * scale;
    points[i + 1] = cy + dy * scale;
  }
}

// Drags paint along an infinite straight line, as a comb tine or a stick pulled across
// the tank does. Points move parallel to the line by `shift`, attenuated by their
// distance d to the line: shift * 0.5^(d / halfWidth).
export function displaceByLine(points, ax, ay, dirX, dirY, shift, halfWidth) {
  const length = Math.hypot(dirX, dirY);
  if (length === 0 || shift === 0) return;
  const ux = dirX / length;
  const uy = dirY / length;
  const decay = Math.LN2 / halfWidth;
  for (let i = 0; i < points.length; i += 2) {
    const distance = Math.abs((points[i] - ax) * -uy + (points[i + 1] - ay) * ux);
    const amount = shift * Math.exp(-distance * decay);
    points[i] += ux * amount;
    points[i + 1] += uy * amount;
  }
}

// Flow around a tine moving through the size: paint under the tip travels with it and
// the surrounding paint swirls back around it. The field is the curl of the stream
// function ψ = (m × r)·exp(-|r|²/2σ²), so it is divergence free and preserves area.
// Points further than CUTOFF·σ from the tip are left alone.
const STYLUS_CUTOFF = 4;
const STYLUS_CUTOFF_SQ = STYLUS_CUTOFF * STYLUS_CUTOFF;

// Adds the flow of one tine to `flow`; returns false when the point is out of reach.
function addTineFlow(flow, dx, dy, moveX, moveY, invSigmaSq) {
  const distanceSq = dx * dx + dy * dy;
  if (distanceSq * invSigmaSq > STYLUS_CUTOFF_SQ) return false;
  const g = Math.exp(-0.5 * distanceSq * invSigmaSq);
  const cross = (moveX * dy - moveY * dx) * invSigmaSq;
  flow[0] += g * (moveX - cross * dy);
  flow[1] += g * (moveY + cross * dx);
  return true;
}

// A single stylus (awl) dragged by (moveX, moveY) from (tipX, tipY).
// Returns whether any point moved.
export function displaceByStylus(points, tipX, tipY, moveX, moveY, radius) {
  const invSigmaSq = 1 / (radius * radius);
  const flow = [0, 0];
  let moved = false;
  for (let i = 0; i < points.length; i += 2) {
    flow[0] = 0;
    flow[1] = 0;
    if (!addTineFlow(flow, points[i] - tipX, points[i + 1] - tipY, moveX, moveY, invSigmaSq)) continue;
    points[i] += flow[0];
    points[i + 1] += flow[1];
    moved = true;
  }
  return moved;
}

// A comb: a row of tines through (tipX, tipY) along `axis`, `spacing` apart, with
// `halfCount` tines on each side of the middle one (an endless row by default).
// Only the nearest tines can reach a point, so each point checks three of them, and
// points far from the row are rejected with a single dot product.
// Returns whether any point moved.
export function displaceByComb(points, tipX, tipY, axisX, axisY, spacing, moveX, moveY, radius, halfCount = Infinity) {
  const length = Math.hypot(axisX, axisY);
  const ax = axisX / length;
  const ay = axisY / length;
  const invSigmaSq = 1 / (radius * radius);
  const reach = STYLUS_CUTOFF * radius;
  const flow = [0, 0];
  let moved = false;
  for (let i = 0; i < points.length; i += 2) {
    const rx = points[i] - tipX;
    const ry = points[i + 1] - tipY;
    if (Math.abs(ry * ax - rx * ay) > reach) continue;
    const nearest = Math.round((rx * ax + ry * ay) / spacing);
    const first = Math.max(nearest - 1, -halfCount);
    const last = Math.min(nearest + 1, halfCount);
    if (first > last) continue;
    flow[0] = 0;
    flow[1] = 0;
    let reached = false;
    for (let k = first; k <= last; k++) {
      const offset = k * spacing;
      if (addTineFlow(flow, rx - ax * offset, ry - ay * offset, moveX, moveY, invSigmaSq)) reached = true;
    }
    if (!reached) continue;
    points[i] += flow[0];
    points[i + 1] += flow[1];
    moved = true;
  }
  return moved;
}

function isVisible(bounds, x, y) {
  return !bounds || (x >= bounds.minX && x <= bounds.maxX && y >= bounds.minY && y <= bounds.maxY);
}

// Keeps outlines smooth at a bounded cost: inserts points on edges stretched beyond
// maxSegment, and drops points crowded closer than minSegment to their predecessor.
// Edges entirely outside `bounds` are not refined, since nobody sees them.
// Returns the same array when nothing needed to change.
export function resample(points, maxSegment, { minSegment = 0, bounds = null } = {}) {
  const count = points.length / 2;
  const maxSq = maxSegment * maxSegment;
  const minSq = count > 16 ? minSegment * minSegment : 0;

  let needsWork = false;
  for (let i = 0; i < count && !needsWork; i++) {
    const a = i * 2;
    const b = ((i + 1) % count) * 2;
    const dSq = (points[b] - points[a]) ** 2 + (points[b + 1] - points[a + 1]) ** 2;
    if (dSq < minSq && b !== 0) needsWork = true;
    if (dSq > maxSq && (isVisible(bounds, points[a], points[a + 1]) || isVisible(bounds, points[b], points[b + 1]))) {
      needsWork = true;
    }
  }
  if (!needsWork) return points;

  const result = [points[0], points[1]];
  let lastX = points[0];
  let lastY = points[1];
  for (let i = 1; i <= count; i++) {
    const closing = i === count;
    const x = points[(i % count) * 2];
    const y = points[(i % count) * 2 + 1];
    const dSq = (x - lastX) ** 2 + (y - lastY) ** 2;
    if (!closing && dSq < minSq) continue;
    if (dSq > maxSq && (isVisible(bounds, lastX, lastY) || isVisible(bounds, x, y))) {
      const pieces = Math.ceil(Math.sqrt(dSq) / maxSegment);
      for (let k = 1; k < pieces; k++) {
        const t = k / pieces;
        result.push(lastX + (x - lastX) * t, lastY + (y - lastY) * t);
      }
    }
    if (!closing) {
      result.push(x, y);
      lastX = x;
      lastY = y;
    }
  }
  return result;
}
export function polygonArea(points) {
  let doubled = 0;
  const n = points.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    doubled += points[i] * points[j + 1] - points[j] * points[i + 1];
  }
  return Math.abs(doubled) / 2;
}
