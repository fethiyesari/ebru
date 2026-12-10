// Taking a print: a sheet is pulled off the roll above the tank until it covers the
// water, lowered onto the surface from the far edge, left to soak up the paint, then
// lifted and turned over to show the print.
export const UNROLL_DURATION = 1.1;
export const LAY_DURATION = 1.2;
export const SOAK_DURATION = 0.7;
export const FLIP_DURATION = 2.2;

const BUBBLE_CHANCE = 0.4;
const MAX_BUBBLES = 2;
const DRY_PAPER = '#efe7d6';
const WET_PAPER = '#d9cfbb';
// How much of the paint shows through the sheet while it is wet.
const SHOW_THROUGH = 0.55;
const FRONT_SHADE = 40;
// The flip is drawn as vertical strips, each scaled for its distance to the eye.
const FLIP_STRIPS = 72;
const EYE_DISTANCE = 2600;
const LIFT_HEIGHT = 140;
// How far the turn lags from the lifted edge to the far one; this is what bends the sheet.
const TURN_LAG = 0.75;

const easeInOut = (t) => t * t * (3 - 2 * t);

// Where the transfer is after `elapsed` seconds. `unroll` is how far the sheet has
// been pulled over the tank, `contact` how much of it touches the water, and `flip`
// how far it has been turned over, all from 0 to 1.
export function transferStage(elapsed) {
  const laid = UNROLL_DURATION;
  const soaked = laid + LAY_DURATION;
  const flipped = soaked + SOAK_DURATION;
  const done = flipped + FLIP_DURATION;
  if (elapsed >= done) return { phase: 'done', unroll: 1, contact: 1, flip: 1 };
  if (elapsed >= flipped) return { phase: 'flip', unroll: 1, contact: 1, flip: easeInOut((elapsed - flipped) / FLIP_DURATION) };
  if (elapsed >= soaked) return { phase: 'soak', unroll: 1, contact: 1, flip: 0 };
  if (elapsed >= laid) return { phase: 'lay', unroll: 1, contact: easeInOut((elapsed - laid) / LAY_DURATION), flip: 0 };
  return { phase: 'unroll', unroll: easeInOut(elapsed / UNROLL_DURATION), contact: 0, flip: 0 };
}

// A sheet laid down by hand sometimes traps a little air, which leaves a blank spot.
export function placeBubbles(random, width, height) {
  if (random() >= BUBBLE_CHANCE) return [];
  const count = 1 + Math.floor(random() * MAX_BUBBLES);
  return Array.from({ length: count }, () => ({
    x: width * (0.1 + random() * 0.8),
    y: height * (0.1 + random() * 0.8),
    radius: 5 + random() * 10,
    seed: random() * 100,
  }));
}

export function traceBubble(context, { x, y, radius, seed }) {
  context.beginPath();
  for (let i = 0; i <= 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const r = radius * (1 + 0.18 * Math.sin(angle * 3 + seed) + 0.1 * Math.sin(angle * 5 + seed * 1.7));
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r;
    if (i === 0) context.moveTo(px, py);
    else context.lineTo(px, py);
  }
  context.closePath();
}

// The wet front is never perfectly straight: the sheet sags a little as it settles.
function frontY(x, y, phase) {
  return y + 9 * Math.sin(x * 0.011 + phase) + 5 * Math.sin(x * 0.029 + phase * 2.3);
}

function traceFront(context, width, y, phase, towardY) {
  context.beginPath();
  context.moveTo(0, towardY);
  for (let x = 0; x <= width; x += 20) context.lineTo(x, frontY(x, y, phase));
  context.lineTo(width, towardY);
  context.closePath();
}

// Fills the current path with wet paper, the paint showing through it.
function fillWet(context, transfer) {
  context.fillStyle = WET_PAPER;
  context.fill();
  context.save();
  context.clip();
  context.globalAlpha = SHOW_THROUGH;
  context.drawImage(transfer.paint, 0, 0, transfer.width, transfer.height);
  context.globalAlpha = 1;
  context.fillStyle = DRY_PAPER;
  for (const bubble of transfer.bubbles) {
    traceBubble(context, bubble);
    context.fill();
  }
  context.restore();
}

function shade(context, width, fromY, toY, phase) {
  const gradient = context.createLinearGradient(0, fromY, 0, toY);
  gradient.addColorStop(0, 'rgb(60 45 30 / 0.22)');
  gradient.addColorStop(1, 'rgb(60 45 30 / 0)');
  traceFront(context, width, toY, phase, fromY);
  context.fillStyle = gradient;
  context.fill();
}

function drawUnroll(context, transfer, unroll) {
  const { width, height } = transfer;
  const edge = height * unroll;
  context.fillStyle = DRY_PAPER;
  context.fillRect(0, 0, width, edge);
  // The leading edge still curls from the roll, and the sheet shades the water below it.
  const lip = context.createLinearGradient(0, edge - 16, 0, edge);
  lip.addColorStop(0, 'rgb(255 255 255 / 0)');
  lip.addColorStop(1, 'rgb(120 105 85 / 0.35)');
  context.fillStyle = lip;
  context.fillRect(0, edge - 16, width, 16);
  const below = context.createLinearGradient(0, edge, 0, edge + 30);
  below.addColorStop(0, 'rgb(40 30 20 / 0.25)');
  below.addColorStop(1, 'rgb(40 30 20 / 0)');
  context.fillStyle = below;
  context.fillRect(0, edge, width, 30);
}

function drawLaid(context, transfer, contact) {
  const { width, height, phase } = transfer;
  context.fillStyle = DRY_PAPER;
  context.fillRect(0, 0, width, height);
  const y = height * contact;
  traceFront(context, width, y, phase, -20);
  fillWet(context, transfer);
  // The part still held above the water casts a soft shade along the wet front.
  if (contact < 1) shade(context, width, y - 12, y + FRONT_SHADE, phase);
}

// The wet back of the sheet, as it looked on the water, for the first half of the flip.
function wetBack(transfer, pixelWidth, pixelHeight) {
  const canvas = document.createElement('canvas');
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const context = canvas.getContext('2d');
  context.scale(pixelWidth / transfer.width, pixelHeight / transfer.height);
  context.beginPath();
  context.rect(0, 0, transfer.width, transfer.height);
  fillWet(context, transfer);
  return canvas;
}

// How far the sheet has turned at `u` across its width (0 at the lifted edge, 1 at the
// other): the turn starts at the lifted edge and travels across, so the sheet bends.
function turnAngle(u, flip) {
  const t = Math.min(Math.max(flip * (1 + TURN_LAG) - u * TURN_LAG, 0), 1);
  return Math.PI * easeInOut(t);
}

// The sheet's cross-section: walking across it, each step heads in the direction of the
// local turn, so the turned part rises over the part still lying on the water.
function bendSheet(width, flip) {
  const step = 1 / FLIP_STRIPS;
  const points = [{ x: 0, z: 0, angle: turnAngle(0, flip) }];
  for (let i = 1; i <= FLIP_STRIPS; i++) {
    const u = i * step;
    const angle = turnAngle(u - step / 2, flip);
    const last = points[i - 1];
    points.push({
      x: last.x + Math.cos(angle) * width * step,
      z: last.z - Math.sin(angle) * width * step,
      angle: turnAngle(u, flip),
    });
  }
  // Keep the sheet centred over the tank, resting on the water and raised as it turns.
  const xs = points.map((point) => point.x);
  const shiftX = width / 2 - (Math.min(...xs) + Math.max(...xs)) / 2;
  const lowest = Math.min(...points.map((point) => point.z));
  const lift = LIFT_HEIGHT * Math.sin(Math.PI * flip);
  return points.map((point) => ({ ...point, x: point.x + shiftX, z: point.z - lowest + lift }));
}

// Turns the sheet over like a real sheet of paper: one edge is lifted and carried over,
// the sheet curling behind it, until the print side faces up.
function drawFlip(context, transfer, flip) {
  const { width, height } = transfer;
  const points = bendSheet(width, flip);
  const project = ({ x, z }) => {
    const scale = EYE_DISTANCE / (EYE_DISTANCE - z);
    return { x: width / 2 + (x - width / 2) * scale, scale };
  };

  context.fillStyle = `rgb(30 22 15 / ${0.18 * Math.sin(Math.PI * flip)})`;
  context.fillRect(width * 0.06, height * 0.05, width * 0.9, height * 0.92);

  const strips = [];
  for (let i = 0; i < FLIP_STRIPS; i++) {
    const a = points[i];
    const b = points[i + 1];
    strips.push({ i, a: project(a), b: project(b), z: (a.z + b.z) / 2, angle: (a.angle + b.angle) / 2 });
  }
  // Nearer strips are drawn last, so the curled part covers what lies beneath it.
  strips.sort((first, second) => first.z - second.z);

  for (const { i, a, b, angle } of strips) {
    const printUp = angle > Math.PI / 2;
    const face = printUp ? transfer.print : transfer.back;
    // Seen from the print side the sheet is mirrored.
    const column = printUp ? FLIP_STRIPS - 1 - i : i;
    const sourceWidth = face.width / FLIP_STRIPS;
    const scale = (a.scale + b.scale) / 2;
    const stripHeight = height * scale;
    const left = Math.min(a.x, b.x);
    const stripWidth = Math.abs(b.x - a.x) + 0.8;
    const top = (height - stripHeight) / 2;
    context.drawImage(face, column * sourceWidth, 0, sourceWidth, face.height, left, top, stripWidth, stripHeight);
    // Paper turned edge-on to the light looks a little darker.
    const shade = 0.32 * (1 - Math.abs(Math.cos(angle)));
    if (shade > 0.01) {
      context.fillStyle = `rgb(50 38 26 / ${shade})`;
      context.fillRect(left, top, stripWidth, stripHeight);
    }
  }
}

// Draws the sheet over the tank in tank units. `transfer` holds the paint as it was
// when the sheet went down, since the water itself is emptied once the sheet is lifted,
// and `print`, the finished sheet, which is ready before the flip begins.
export function drawTransfer(context, transfer, stage, scale) {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  context.setTransform(scale, 0, 0, scale, 0, 0);

  switch (stage.phase) {
    case 'unroll':
      drawUnroll(context, transfer, stage.unroll);
      break;
    case 'lay':
    case 'soak':
      drawLaid(context, transfer, stage.contact);
      break;
    case 'flip':
      transfer.back ??= wetBack(transfer, context.canvas.width, context.canvas.height);
      drawFlip(context, transfer, stage.flip);
      break;
    default:
      context.drawImage(transfer.print, 0, 0, transfer.width, transfer.height);
  }
}
