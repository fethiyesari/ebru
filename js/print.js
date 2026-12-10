import { drawPaint } from './paint-layer.js';
import { traceBubble } from './paper-transfer.js';

const PAPER_COLOR = '#f4eddf';
const FIBER_COUNT_PER_MEGAPIXEL = 1600;
const MOTTLE_CELLS = 48;

// Renders the finished sheet: the paint soaked into paper, with the slight bleed,
// uneven absorption and fibres of hand-made ebru paper.
export function renderPrint(canvas, drops, bubbles, worldWidth, scale) {
  const context = canvas.getContext('2d');
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = PAPER_COLOR;
  context.fillRect(0, 0, canvas.width, canvas.height);

  const paint = document.createElement('canvas');
  paint.width = canvas.width;
  paint.height = canvas.height;
  const paintContext = paint.getContext('2d');
  drawPaint(paintContext, drops, scale);
  paintContext.globalCompositeOperation = 'destination-out';
  for (const bubble of bubbles) {
    traceBubble(paintContext, bubble);
    paintContext.fill();
  }

  // The sheet takes the paint face down, so the print is the mirror image of the tank.
  context.save();
  context.translate(canvas.width, 0);
  context.scale(-1, 1);
  context.filter = `blur(${(0.6 * canvas.width) / worldWidth}px)`;
  context.drawImage(paint, 0, 0);
  context.restore();

  drawMottling(context);
  drawFibers(context);
}

// Pigment never soaks in evenly; a soft, low-frequency variation sells the paper.
function drawMottling(context) {
  const { width, height } = context.canvas;
  const noise = document.createElement('canvas');
  noise.width = MOTTLE_CELLS;
  noise.height = Math.round((MOTTLE_CELLS * height) / width);
  const noiseContext = noise.getContext('2d');
  const pixels = noiseContext.createImageData(noise.width, noise.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const value = 100 + Math.random() * 56;
    pixels.data[i] = value;
    pixels.data[i + 1] = value;
    pixels.data[i + 2] = value;
    pixels.data[i + 3] = 255;
  }
  noiseContext.putImageData(pixels, 0, 0);

  context.save();
  context.globalCompositeOperation = 'soft-light';
  context.globalAlpha = 0.35;
  context.imageSmoothingQuality = 'high';
  context.drawImage(noise, 0, 0, width, height);
  context.restore();
}

function drawFibers(context) {
  const { width, height } = context.canvas;
  const count = Math.round((width * height * FIBER_COUNT_PER_MEGAPIXEL) / 1e6);
  const unit = width / 1000;
  context.save();
  context.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const x = Math.random() * width;
    const y = Math.random() * height;
    const angle = Math.random() * Math.PI;
    const length = (4 + Math.random() * 14) * unit;
    const bend = (Math.random() - 0.5) * length * 0.6;
    const dx = Math.cos(angle) * length;
    const dy = Math.sin(angle) * length;
    context.strokeStyle = Math.random() < 0.6 ? 'rgb(255 252 240 / 0.16)' : 'rgb(90 70 45 / 0.08)';
    context.lineWidth = (0.3 + Math.random() * 0.5) * unit;
    context.beginPath();
    context.moveTo(x, y);
    context.quadraticCurveTo(x + dx / 2 - dy * bend / length, y + dy / 2 + dx * bend / length, x + dx, y + dy);
    context.stroke();
  }
  context.restore();
}
