import {
  createDrop,
  displaceByDrop,
  displaceByStylus,
  displaceByComb,
  resample,
} from './marbling.js';

export const FALL_DURATION = 0.5;
export const MAX_RIPPLES = 16;
export const RIPPLE_LIFETIME = 3;

// Paint spreads like r^2 = R^2 (1 - e^(-t/τ)): fast on impact, then slowing down.
const SPREAD_TIME_CONSTANT = 0.16;
const SPREAD_COMPLETE = 0.998;
const INITIAL_RADIUS = 1;
// Outline resolution in tank units. The tank is 1000 units wide and shown at about 0.5 px\n// per unit; on curves this coarse the chord error stays far below a pixel, even in export.
const MAX_SEGMENT = 3;
const MIN_SEGMENT = 1;
const CULL_MARGIN = 40;
// A tine moves at most this fraction of its radius per step. Longer steps are faster but
// let the paint area drift; the comb's flow drifts far less than the awl's, so it can
// take longer steps.
const AWL_STEP = 0.6;
const COMB_STEP = 0.8;

export class Simulation {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.refineOptions = {
      minSegment: MIN_SEGMENT,
      bounds: { minX: -CULL_MARGIN, minY: -CULL_MARGIN, maxX: width + CULL_MARGIN, maxY: height + CULL_MARGIN },
    };
    // Told of every movement of the water, for paint kept outside `drops`:
    // { onDrop(x, y, radius), onStroke(steps, radius, comb) }.
    this.listener = null;
    this.clear();
  }

  clear() {
    this.drops = [];
    this.fallers = [];
    this.spreading = [];
    this.ripples = [];
  }

  get isSettled() {
    return this.fallers.length === 0 && this.spreading.length === 0;
  }

  // `delay` holds a drop back, so drops flicked off one brush tap land a moment apart.
  addDrop(x, y, radius, color, delay = 0) {
    this.fallers.push({ x, y, radius, color, age: -delay });
  }

  // Drags a stylus, or a comb when `comb` gives its tine axis and spacing, from one
  // point to another through the paint.
  stroke(fromX, fromY, toX, toY, { radius, comb = null }) {
    const dx = toX - fromX;
    const dy = toY - fromY;
    const steps = Math.ceil(Math.hypot(dx, dy) / (radius * (comb ? COMB_STEP : AWL_STEP)));
    if (steps === 0) return;
    const moveX = dx / steps;
    const moveY = dy / steps;
    if (this.listener) {
      const tips = [];
      for (let step = 0; step < steps; step++) tips.push(fromX + moveX * step, fromY + moveY * step, moveX, moveY);
      this.listener.onStroke(tips, radius, comb);
    }
    const displace = (points, tipX, tipY) =>
      comb
        ? displaceByComb(points, tipX, tipY, comb.axisX, comb.axisY, comb.spacing, moveX, moveY, radius, comb.halfCount)
        : displaceByStylus(points, tipX, tipY, moveX, moveY, radius);
    for (let step = 0; step < steps; step++) {
      const tipX = fromX + moveX * step;
      const tipY = fromY + moveY * step;
      for (const drop of this.drops) {
        if (displace(drop.points, tipX, tipY)) drop.points = resample(drop.points, MAX_SEGMENT, this.refineOptions);
      }
      for (const spread of this.spreading) displace(spread.center, tipX, tipY);
    }
    this.#cull();
  }

  // Hands over the settled paint outlines and forgets them.
  releaseDrops() {
    const { drops } = this;
    this.drops = [];
    return drops;
  }

  snapshot() {
    return {
      drops: this.drops.map((drop) => ({ color: drop.color, points: drop.points.slice() })),
      fallers: this.fallers.map((faller) => ({ ...faller })),
      spreading: this.spreading.map((spread) => ({ ...spread, center: spread.center.slice() })),
    };
  }

  restore(state) {
    const copy = structuredClone(state);
    this.drops = copy.drops;
    this.fallers = copy.fallers;
    this.spreading = copy.spreading;
    this.ripples = [];
  }

  // Advances time by dt seconds. Returns true when the paint outlines changed.
  update(dt) {
    let paintChanged = false;

    for (const ripple of this.ripples) ripple.age += dt;
    this.ripples = this.ripples.filter((ripple) => ripple.age < RIPPLE_LIFETIME);

    for (const faller of this.fallers) {
      faller.age += dt;
      if (faller.age >= FALL_DURATION) {
        this.#land(faller);
        paintChanged = true;
      }
    }
    this.fallers = this.fallers.filter((faller) => faller.age < FALL_DURATION);

    for (const spread of this.spreading) {
      spread.age += dt;
      let fraction = 1 - Math.exp(-spread.age / SPREAD_TIME_CONSTANT);
      if (fraction >= SPREAD_COMPLETE) fraction = 1;
      const targetSq = spread.radius * spread.radius * fraction;
      const deltaSq = targetSq - spread.appliedSq;
      if (deltaSq > 0) {
        this.#displaceAll(spread.center[0], spread.center[1], Math.sqrt(deltaSq), spread);
        spread.appliedSq = targetSq;
        paintChanged = true;
      }
      spread.done = fraction === 1;
    }
    this.spreading = this.spreading.filter((spread) => !spread.done);

    if (paintChanged) this.#tidy();
    return paintChanged;
  }

  #land({ x, y, radius, color }) {
    const initial = Math.min(INITIAL_RADIUS, radius);
    this.#displaceAll(x, y, initial);
    this.drops.push(createDrop(x, y, initial, color, 64));
    this.spreading.push({ center: [x, y], radius, appliedSq: initial * initial, age: 0, done: false });

    this.ripples.push({ x, y, age: 0, amplitude: 1 + radius * 0.03 });
    if (this.ripples.length > MAX_RIPPLES) this.ripples.shift();
  }

  // Pushes all paint away from (x, y). The source of every other drop that is still
  // spreading floats on the same water, so it is carried along too.
  #displaceAll(x, y, radius, source = null) {
    this.listener?.onDrop(x, y, radius);
    for (const drop of this.drops) displaceByDrop(drop.points, x, y, radius);
    for (const spread of this.spreading) {
      if (spread !== source) displaceByDrop(spread.center, x, y, radius);
    }
  }

  // Keeps outlines smooth and forgets paint that has been pushed out of the tank.
  #tidy() {
    for (const drop of this.drops) drop.points = resample(drop.points, MAX_SEGMENT, this.refineOptions);
    this.#cull();
  }

  #cull() {
    this.drops = this.drops.filter((drop) => this.#overlapsTank(drop.points));
  }

  #overlapsTank(points) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < points.length; i += 2) {
      minX = Math.min(minX, points[i]);
      maxX = Math.max(maxX, points[i]);
      minY = Math.min(minY, points[i + 1]);
      maxY = Math.max(maxY, points[i + 1]);
    }
    return (
      maxX > -CULL_MARGIN &&
      maxY > -CULL_MARGIN &&
      minX < this.width + CULL_MARGIN &&
      minY < this.height + CULL_MARGIN
    );
  }
}
