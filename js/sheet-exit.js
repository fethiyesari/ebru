// The two ways a finished sheet leaves the tank: crumpled into a ball and tossed
// away, or, once saved, slid off the tank.
export const CRUMPLE_DURATION = 0.7;
export const TOSS_DURATION = 0.8;
export const SLIDE_DURATION = 0.6;

const MESH_COLUMNS = 8;
const MESH_ROWS = 11;
const BALL_RADIUS = 85;
const WRINKLE = 22;

const easeInOut = (t) => t * t * (3 - 2 * t);
const easeIn = (t) => t * t;

// How far a sheet has left after `elapsed` seconds. `crumple` and `toss` describe the
// bin, `slide` the saved sheet; each goes from 0 to 1.
export function exitStage(kind, elapsed) {
  if (kind === 'slide') {
    const slide = Math.min(elapsed / SLIDE_DURATION, 1);
    return { crumple: 0, toss: 0, slide: easeIn(slide), done: slide >= 1 };
  }
  const crumple = Math.min(elapsed / CRUMPLE_DURATION, 1);
  const toss = Math.min(Math.max(elapsed - CRUMPLE_DURATION, 0) / TOSS_DURATION, 1);
  return { crumple: easeInOut(crumple), toss, slide: 0, done: toss >= 1 };
}

// A grid over the sheet; each vertex is given the spot in the ball it ends up at, a
// direction to wrinkle in on the way, and each triangle a shade for its facet.
export function createCrumpleMesh(random) {
  const vertices = [];
  for (let row = 0; row <= MESH_ROWS; row++) {
    for (let column = 0; column <= MESH_COLUMNS; column++) {
      const angle = random() * Math.PI * 2;
      const distance = Math.sqrt(random()) * BALL_RADIUS;
      const wrinkle = random() * Math.PI * 2;
      vertices.push({
        u: column / MESH_COLUMNS,
        v: row / MESH_ROWS,
        ballX: Math.cos(angle) * distance,
        ballY: Math.sin(angle) * distance,
        wrinkleX: Math.cos(wrinkle),
        wrinkleY: Math.sin(wrinkle),
      });
    }
  }
  const shades = Array.from({ length: MESH_COLUMNS * MESH_ROWS * 2 }, () => random() * 2 - 1);
  return { vertices, shades };
}

// Maps one triangle of `image` onto the destination triangle and darkens or lightens it
// like a facet of crumpled paper.
function drawTriangle(context, image, source, target, shade) {
  const [s0, s1, s2] = source;
  const [d0, d1, d2] = target;
  const denominator = (s1.x - s0.x) * (s2.y - s0.y) - (s2.x - s0.x) * (s1.y - s0.y);
  const a = ((d1.x - d0.x) * (s2.y - s0.y) - (d2.x - d0.x) * (s1.y - s0.y)) / denominator;
  const b = ((d1.y - d0.y) * (s2.y - s0.y) - (d2.y - d0.y) * (s1.y - s0.y)) / denominator;
  const c = ((d2.x - d0.x) * (s1.x - s0.x) - (d1.x - d0.x) * (s2.x - s0.x)) / denominator;
  const d = ((d2.y - d0.y) * (s1.x - s0.x) - (d1.y - d0.y) * (s2.x - s0.x)) / denominator;

  context.save();
  context.beginPath();
  context.moveTo(d0.x, d0.y);
  context.lineTo(d1.x, d1.y);
  context.lineTo(d2.x, d2.y);
  context.closePath();
  context.clip();
  context.transform(a, b, c, d, d0.x - a * s0.x - c * s0.y, d0.y - b * s0.x - d * s0.y);
  context.drawImage(image, 0, 0);
  if (shade !== 0) {
    context.fillStyle = shade > 0 ? `rgb(255 250 240 / ${shade})` : `rgb(40 30 20 / ${-shade})`;
    context.fillRect(0, 0, image.width, image.height);
  }
  context.restore();
}

function drawCrumpled(context, image, mesh, width, height, crumple) {
  const wrinkle = Math.sin(Math.PI * Math.min(crumple * 1.4, 1)) * WRINKLE;
  const points = mesh.vertices.map((vertex) => {
    const flatX = vertex.u * width;
    const flatY = vertex.v * height;
    return {
      x: flatX + (width / 2 + vertex.ballX - flatX) * crumple + vertex.wrinkleX * wrinkle,
      y: flatY + (height / 2 + vertex.ballY - flatY) * crumple + vertex.wrinkleY * wrinkle,
    };
  });
  const sources = mesh.vertices.map((vertex) => ({ x: vertex.u * image.width, y: vertex.v * image.height }));
  const stride = MESH_COLUMNS + 1;
  let triangle = 0;
  for (let row = 0; row < MESH_ROWS; row++) {
    for (let column = 0; column < MESH_COLUMNS; column++) {
      const i = row * stride + column;
      const corners = [i, i + 1, i + stride + 1, i + stride];
      for (const [p, q, r] of [[corners[0], corners[1], corners[2]], [corners[0], corners[2], corners[3]]]) {
        const shade = mesh.shades[triangle++] * 0.35 * crumple;
        drawTriangle(context, image, [sources[p], sources[q], sources[r]], [points[p], points[q], points[r]], shade);
      }
    }
  }
}

// Draws the leaving sheet in tank units; `image` is the print at about screen resolution.
// Once tossed, the ball has left the tank and is drawn by `drawBall` instead.
export function drawExit(context, { image, mesh, width, height }, stage, scale) {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  if (stage.toss > 0) return;
  context.setTransform(scale, 0, 0, scale, 0, 0);

  if (stage.slide > 0) {
    context.drawImage(image, 0, height * 1.05 * stage.slide, width, height);
    return;
  }
  drawCrumpled(context, image, mesh, width, height, stage.crumple);
}

// Draws the finished ball, centred, into its own canvas so it can be thrown across the
// whole window rather than just the tank. `scale` is canvas pixels per tank unit.
export function drawBall(canvas, { image, mesh, width, height }, scale) {
  const reach = BALL_RADIUS * 1.15;
  canvas.width = Math.ceil(reach * 2 * scale);
  canvas.height = canvas.width;
  const context = canvas.getContext('2d');
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.translate(reach - width / 2, reach - height / 2);
  drawCrumpled(context, image, mesh, width, height, 1);
  return reach * 2;
}

// Where the thrown ball is, in window pixels relative to where it started, at toss
// progress `t`: it arcs up and away and leaves past the left edge of the window.
export function tossPath(t, { startX, size, windowHeight }) {
  const travel = startX + size;
  const arc = Math.min(windowHeight * 0.25, 240);
  return {
    x: 0 - travel * t ** 1.4,
    y: arc * (0.6 * t * t - Math.sin(Math.PI * t)),
    rotation: -2.2 * Math.PI * t,
    scale: 1 - 0.25 * t,
  };
}
