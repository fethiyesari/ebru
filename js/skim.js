// Clearing the tank the traditional way: a strip of newspaper is drawn across the
// surface from the far edge, lifting the paint off the water as it goes.
export const SKIM_DURATION = 1.1;

const STRIP_HEIGHT = 34;
const NEWSPRINT = '#e6e0d2';
const PRINT_LINE = 'rgb(70 65 58 / 0.28)';

const easeInOut = (t) => t * t * (3 - 2 * t);

// Where the strip's leading edge is after `elapsed` seconds, from 0 at the far edge to
// the full height of the tank, a little past it so the strip leaves the water.
export function skimPosition(elapsed, height) {
  const t = Math.min(Math.max(elapsed / SKIM_DURATION, 0), 1);
  return easeInOut(t) * (height + STRIP_HEIGHT);
}

export function skimDone(elapsed) {
  return elapsed >= SKIM_DURATION;
}

// Draws the strip with its leading edge at `edge`, the paint it has gathered piled
// along that edge.
export function drawSkimmer(context, { width, edge, scale, gathered }) {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  context.setTransform(scale, 0, 0, scale, 0, 0);

  const top = edge - STRIP_HEIGHT;
  context.fillStyle = 'rgb(30 22 15 / 0.2)';
  context.fillRect(0, top + 4, width, STRIP_HEIGHT + 6);

  context.fillStyle = NEWSPRINT;
  context.fillRect(0, top, width, STRIP_HEIGHT);
  // Columns of small print, just enough to read as a newspaper.
  context.fillStyle = PRINT_LINE;
  for (let column = 12; column < width - 40; column += 110) {
    for (let line = top + 5; line < edge - 10; line += 5) {
      const length = 70 + ((column * 7 + line * 13) % 26);
      context.fillRect(column, line, length, 1.6);
    }
  }

  // The paint it has lifted gathers in a band along the leading edge.
  if (gathered) {
    context.globalAlpha = 0.7;
    context.drawImage(gathered, 0, edge - 9, width, 9);
    context.globalAlpha = 1;
  }
}
