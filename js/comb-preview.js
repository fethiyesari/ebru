const SPINE_OFFSET = 22;
const SPINE_WIDTH = 12;
const TINE_RADIUS = 6;
const ARROW_LENGTH = 70;

// Draws the comb as seen from above: a wooden spine trailing behind its row of tines,
// and an arrow at the hand showing which way it will be pulled.
// `axis` runs along the row of tines; `direction` is the pull, both unit vectors.
export function drawCombPreview(context, { scale, tip, axis, direction, spacing, halfCount, active }) {
  const { canvas } = context;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.setTransform(scale, 0, 0, scale, 0, 0);

  // The spine reaches a little past the outermost tines.
  const reach = halfCount * spacing + SPINE_WIDTH * 1.5;
  const spineX = tip.x - direction.x * SPINE_OFFSET;
  const spineY = tip.y - direction.y * SPINE_OFFSET;
  context.globalAlpha = active ? 0.9 : 0.55;

  context.lineCap = 'round';
  context.strokeStyle = 'rgb(74 52 35)';
  context.lineWidth = SPINE_WIDTH;
  context.beginPath();
  context.moveTo(spineX - axis.x * reach, spineY - axis.y * reach);
  context.lineTo(spineX + axis.x * reach, spineY + axis.y * reach);
  context.stroke();

  context.fillStyle = 'rgb(40 30 22)';
  for (let k = -halfCount; k <= halfCount; k++) {
    const x = tip.x + axis.x * spacing * k;
    const y = tip.y + axis.y * spacing * k;
    // The tine runs from the spine down into the water, ending in a pale-rimmed point.
    context.beginPath();
    context.moveTo(x - direction.x * SPINE_OFFSET, y - direction.y * SPINE_OFFSET);
    context.lineTo(x, y);
    context.lineWidth = 4;
    context.strokeStyle = 'rgb(40 30 22)';
    context.stroke();
    context.beginPath();
    context.arc(x, y, TINE_RADIUS, 0, Math.PI * 2);
    context.fill();
    context.lineWidth = 2;
    context.strokeStyle = 'rgb(255 248 235 / 0.7)';
    context.stroke();
  }

  drawArrow(context, tip, direction);
  context.globalAlpha = 1;
}

export function clearPreview(context) {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
}

function drawArrow(context, tip, direction) {
  const startX = tip.x + direction.x * 16;
  const startY = tip.y + direction.y * 16;
  const endX = startX + direction.x * ARROW_LENGTH;
  const endY = startY + direction.y * ARROW_LENGTH;
  const headX = -direction.y * 14;
  const headY = direction.x * 14;
  context.strokeStyle = 'rgb(255 248 235 / 0.9)';
  context.lineWidth = 5;
  context.lineJoin = 'round';
  context.beginPath();
  context.moveTo(startX, startY);
  context.lineTo(endX, endY);
  context.moveTo(endX - direction.x * 18 + headX, endY - direction.y * 18 + headY);
  context.lineTo(endX, endY);
  context.lineTo(endX - direction.x * 18 - headX, endY - direction.y * 18 - headY);
  context.stroke();
}
