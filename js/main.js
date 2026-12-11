import { Simulation } from './simulation.js';
import { BakedPaint } from './baked-paint.js';
import { WaterRenderer } from './water-renderer.js';
import { ShelfRenderer } from './shelf-renderer.js';
import { PAINTS, WATER_COLOR } from './palettes.js';
import { drawCombPreview, clearPreview } from './comb-preview.js';
import { transferStage, placeBubbles, drawTransfer } from './paper-transfer.js';
import { renderPrint } from './print.js';
import { exitStage, createCrumpleMesh, drawExit, drawBall, tossPath } from './sheet-exit.js';
import { skimPosition, skimDone, drawSkimmer } from './skim.js';
import { shareSheet, shareStory, networkLink, drawStory } from './share.js';

// Portrait tank in the proportions of a 50 x 70 cm sheet of ebru paper.
const WORLD_WIDTH = 1000;
const WORLD_HEIGHT = 1400;
const MAX_PIXEL_RATIO = 2;
const MAX_FRAME_TIME = 1 / 30;
const DROP_SIZE_JITTER = 0.12;
const BRUSH_TAP_INTERVAL = 0.2;
// Movement (in tank units) that turns a click into a drag.
const DRAG_THRESHOLD = 4;
const UNDO_LIMIT = 30;
const SIZE_SETTINGS = {
  brush: { icons: 'drop', label: 'Drop size' },
  drop: { icons: 'drop', label: 'Drop size' },
  awl: { icons: 'awl', label: 'Stroke width' },
  comb: { icons: 'comb', label: 'Tine spacing' },
};
// The awl's reach as a share of the size slider.
const AWL_WIDTH_SCALE = 0.6;
// How quickly the previewed comb turns to follow the pointer's movement.
const HOVER_TURN_RATE = 0.2;
// A hand comb spans about a third of the tank's width.
const COMB_HALF_LENGTH = 165;
// The saved sheet is rendered at twice the tank's resolution.
const PRINT_SCALE = 2;
const JPEG_QUALITY = 0.92;
const SHARE_STATUS_TIME = 3500;
const SHARE_STATUS = {
  'copied-image': 'Picture and link copied. Paste them anywhere.',
  'copied-link': 'Link copied. Paste it anywhere.',
  downloaded: 'Story picture saved. Add it to your story from your phone.',
  failed: 'Sharing is not available here. Save the print instead.',
};
const SAVE_TYPES = [
  { description: 'PNG image', accept: { 'image/png': ['.png'] } },
  { description: 'JPEG image', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } },
];

const waterCanvas = document.getElementById('water');
const overlayCanvas = document.getElementById('overlay');
const overlayContext = overlayCanvas.getContext('2d');
const shelfElement = document.getElementById('shelf');
const shelfCanvas = document.getElementById('shelf-canvas');
const sizeInput = document.getElementById('size');
const sizeSlider = sizeInput.closest('.slider');
const undoButton = document.getElementById('undo');
const redoButton = document.getElementById('redo');
const clearButton = document.getElementById('clear');
const paperRoll = document.getElementById('paper-roll');
const sheetActions = document.getElementById('sheet-actions');
const saveButton = document.getElementById('save-sheet');
const binButton = document.getElementById('bin-sheet');
const shareButton = document.getElementById('share-sheet');
const shareStatus = document.getElementById('share-status');
const shareMenu = document.getElementById('share-menu');
const toolButtons = document.querySelectorAll('[data-tool]');

const simulation = new Simulation(WORLD_WIDTH, WORLD_HEIGHT);
const baked = new BakedPaint(simulation, PRINT_SCALE);
const paintCanvas = document.createElement('canvas');
const paintContext = paintCanvas.getContext('2d');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let water;
let shelf;
try {
  water = new WaterRenderer(waterCanvas);
  shelf = new ShelfRenderer(shelfCanvas, PAINTS);
} catch (error) {
  console.error(error);
  document.getElementById('no-webgl').hidden = false;
}

let selectedPaint = 0;
let tool = 'brush';
let paintDirty = true;
let pointer = null;
const undoStack = [];
const redoStack = [];
// Where the pointer hovers over the tank, and which way it has been moving.
let hover = null;
let hoverDirection = { x: 0, y: 1 };
let previewShown = false;
// The sheet of paper, from the moment it leaves the roll until it is saved or binned.
let transfer = null;
// The newspaper strip being drawn across the water to clear it.
let skim = null;
// Set while an undone or redone state is being decoded.
let restoring = false;

const isBusy = () => transfer !== null || skim !== null || restoring;

function buildShelf() {
  PAINTS.forEach((paint, index) => {
    const jar = document.createElement('button');
    jar.type = 'button';
    jar.className = 'jar';
    jar.setAttribute('role', 'radio');
    jar.setAttribute('aria-label', paint.name);
    jar.addEventListener('click', () => selectPaint(index));
    jar.addEventListener('pointerenter', () => shelf.setHover(index));
    jar.addEventListener('pointerleave', () => shelf.setHover(-1));
    shelfElement.append(jar);
  });
  selectPaint(selectedPaint);
}

function selectPaint(index) {
  selectedPaint = index;
  shelfElement.querySelectorAll('.jar').forEach((jar, i) => {
    jar.setAttribute('aria-checked', String(i === index));
  });
  shelf.select(index);
}

function selectTool(name) {
  tool = name;
  toolButtons.forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.tool === name));
  });
  sizeSlider.dataset.size = SIZE_SETTINGS[name].icons;
  sizeInput.setAttribute('aria-label', SIZE_SETTINGS[name].label);
}

function updateControls() {
  const busy = isBusy();
  undoButton.disabled = busy || undoStack.length === 0;
  redoButton.disabled = busy || redoStack.length === 0;
  clearButton.disabled = busy;
  paperRoll.disabled = busy;
}

const tankState = () => ({ simulation: simulation.snapshot(), baked: baked.snapshot() });

function clearTank() {
  simulation.clear();
  baked.clear();
  paintDirty = true;
}

function rememberState() {
  undoStack.push(tankState());
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
  updateControls();
}

// Moves one state from `from` to the tank, keeping the tank's current state on `to`.
async function stepHistory(from, to) {
  if (isBusy() || from.length === 0) return;
  to.push(tankState());
  const state = from.pop();
  pointer = null;
  restoring = true;
  updateControls();
  try {
    await baked.restore(state.baked);
    simulation.restore(state.simulation);
  } catch (error) {
    console.error(error);
  } finally {
    restoring = false;
    paintDirty = true;
    updateControls();
  }
}

const undo = () => stepHistory(undoStack, redoStack);
const redo = () => stepHistory(redoStack, undoStack);

function fitCanvas(canvas) {
  const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
  const width = Math.round(canvas.clientWidth * ratio);
  const height = Math.round(canvas.clientHeight * ratio);
  if (width === canvas.width && height === canvas.height) return false;
  canvas.width = width;
  canvas.height = height;
  return true;
}

function resizeWater() {
  fitCanvas(overlayCanvas);
  if (!fitCanvas(waterCanvas)) return;
  paintCanvas.width = waterCanvas.width;
  paintCanvas.height = waterCanvas.height;
  paintDirty = true;
}

// The compartment grid is defined in CSS so the buttons and the shader always agree.
function resizeShelf() {
  const style = getComputedStyle(shelfElement);
  shelf.setGrid(Number(style.getPropertyValue('--columns')), Number(style.getPropertyValue('--rows')));
  fitCanvas(shelfCanvas);
  shelf.invalidate();
}

function worldPoint(event) {
  const bounds = waterCanvas.getBoundingClientRect();
  return {
    x: ((event.clientX - bounds.left) / bounds.width) * WORLD_WIDTH,
    y: ((event.clientY - bounds.top) / bounds.height) * WORLD_HEIGHT,
  };
}

// One tap of a horsehair brush flicks a spray of uneven drops around the aim point.
function tapBrush({ x, y }) {
  const size = Number(sizeInput.value);
  const count = 5 + Math.floor(Math.random() * 8);
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const distance = size * 3 * Math.sqrt(Math.random());
    const radius = size * (0.25 + Math.random() * 0.6);
    simulation.addDrop(
      x + Math.cos(angle) * distance,
      y + Math.sin(angle) * distance,
      radius,
      PAINTS[selectedPaint].color,
      Math.random() * 0.12,
    );
  }
}

function placeDrop({ x, y }) {
  const jitter = 1 + (Math.random() * 2 - 1) * DROP_SIZE_JITTER;
  simulation.addDrop(x, y, Number(sizeInput.value) * jitter, PAINTS[selectedPaint].color);
}

function combHalfCount(spacing) {
  return Math.max(1, Math.floor(COMB_HALF_LENGTH / spacing));
}

// The comb's row of tines stands across the direction it is first pulled in.
function combFor(dx, dy) {
  const spacing = Number(sizeInput.value);
  const length = Math.hypot(dx, dy);
  return {
    radius: Math.min(spacing * 0.3, 12),
    comb: { axisX: -dy / length, axisY: dx / length, spacing, halfCount: combHalfCount(spacing) },
    direction: { x: dx / length, y: dy / length },
  };
}

// While hovering, the previewed comb turns to face the way the pointer is moving.
function trackHover(point) {
  if (hover && !pointer?.dragging) {
    const dx = point.x - hover.x;
    const dy = point.y - hover.y;
    const length = Math.hypot(dx, dy);
    if (length > 0.5) {
      const x = hoverDirection.x + (dx / length - hoverDirection.x) * HOVER_TURN_RATE;
      const y = hoverDirection.y + (dy / length - hoverDirection.y) * HOVER_TURN_RATE;
      const turned = Math.hypot(x, y);
      if (turned > 1e-3) hoverDirection = { x: x / turned, y: y / turned };
    }
  }
  hover = point;
}

function takeSheet() {
  if (isBusy()) return;
  rememberState();
  pointer = null;
  hover = null;
  baked.draw(paintContext, simulation.drops);
  transfer = {
    start: performance.now(),
    sheet: baked.drawSheet(simulation.drops),
    paint: copyCanvas(paintCanvas, paintCanvas.width, paintCanvas.height),
    bubbles: placeBubbles(Math.random, WORLD_WIDTH, WORLD_HEIGHT),
    width: WORLD_WIDTH,
    height: WORLD_HEIGHT,
    phase: Math.random() * 10,
    print: null,
    lifted: false,
    finished: false,
    exit: null,
  };
  updateControls();
}

function copyCanvas(source, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(source, 0, 0, width, height);
  return canvas;
}

function renderSheet({ sheet, bubbles }) {
  const canvas = document.createElement('canvas');
  canvas.width = sheet.width;
  canvas.height = sheet.height;
  renderPrint(canvas, sheet, bubbles, WORLD_WIDTH, PRINT_SCALE);
  return canvas;
}

function startSkim() {
  if (isBusy() || (simulation.drops.length === 0 && baked.isEmpty)) return;
  rememberState();
  pointer = null;
  hover = null;
  const gathered = document.createElement('canvas');
  gathered.width = paintCanvas.width;
  gathered.height = 1;
  skim = { start: performance.now(), edge: 0, gathered };
  updateControls();
}

function advanceSkim(now) {
  const elapsed = (now - skim.start) / 1000;
  if (skimDone(elapsed)) {
    clearTank();
    clearPreview(overlayContext);
    skim = null;
    updateControls();
    return;
  }
  skim.edge = skimPosition(elapsed, WORLD_HEIGHT);
  paintDirty = true;
}

// Removes the paint the strip has already passed, collecting the row at its edge.
function skimPaint() {
  const scale = paintCanvas.width / WORLD_WIDTH;
  const edge = Math.min(Math.round(skim.edge * scale), paintCanvas.height);
  if (edge > 0) {
    const row = Math.min(edge, paintCanvas.height - 1);
    skim.gathered.getContext('2d').drawImage(paintCanvas, 0, row, paintCanvas.width, 1, 0, 0, paintCanvas.width, 1);
    paintContext.setTransform(1, 0, 0, 1, 0, 0);
    paintContext.clearRect(0, 0, paintCanvas.width, edge);
  }
}

function drawSkim() {
  drawSkimmer(overlayContext, {
    width: WORLD_WIDTH,
    edge: skim.edge,
    scale: overlayCanvas.width / WORLD_WIDTH,
    gathered: skim.gathered,
  });
}

function advanceTransfer(now) {
  const scale = overlayCanvas.width / WORLD_WIDTH;
  if (transfer.exit) {
    const { exit } = transfer;
    const stage = exitStage(exit.kind, (now - exit.start) / 1000);
    if (stage.done) {
      endTransfer();
      return;
    }
    drawExit(overlayContext, exit, stage, scale);
    if (stage.toss > 0) tossBall(exit, stage.toss);
    return;
  }
  if (transfer.finished) return;

  const stage = transferStage((now - transfer.start) / 1000);
  // The print is rendered while the sheet soaks, so it is ready before it is turned over.
  if (stage.phase !== 'unroll' && stage.phase !== 'lay') transfer.print ??= renderSheet(transfer);
  // Almost all of the paint leaves with the sheet, so the water is clean underneath.
  if ((stage.phase === 'flip' || stage.phase === 'done') && !transfer.lifted) {
    clearTank();
    transfer.lifted = true;
  }
  drawTransfer(overlayContext, transfer, stage, scale);
  if (stage.phase === 'done') {
    transfer.finished = true;
    // Encoded ahead of time: browsers only open the share sheet soon after a click.
    transfer.shareImage = canvasBlob(transfer.print, 'image/jpeg');
    transfer.storyImage = canvasBlob(drawStory(transfer.print, studioUrl()), 'image/jpeg');
    sheetActions.hidden = false;
  }
}

function leaveSheet(kind) {
  if (!transfer?.finished || transfer.exit) return;
  sheetActions.hidden = true;
  showShareMenu(false);
  showShareStatus('');
  transfer.exit = {
    kind,
    start: performance.now(),
    image: copyCanvas(transfer.print, overlayCanvas.width, overlayCanvas.height),
    mesh: createCrumpleMesh(Math.random),
    width: WORLD_WIDTH,
    height: WORLD_HEIGHT,
  };
}

// The crumpled sheet is thrown out of the tank and off the left of the window, so it
// gets a canvas of its own above the page.
function tossBall(exit, t) {
  if (!exit.ball) {
    const bounds = overlayCanvas.getBoundingClientRect();
    const unit = bounds.width / WORLD_WIDTH;
    const canvas = document.createElement('canvas');
    canvas.className = 'tossed-sheet';
    const size = drawBall(canvas, exit, (unit * overlayCanvas.width) / bounds.width) * unit;
    const startX = bounds.left + bounds.width / 2;
    const startY = bounds.top + bounds.height / 2;
    Object.assign(canvas.style, {
      width: `${size}px`,
      height: `${size}px`,
      left: `${startX - size / 2}px`,
      top: `${startY - size / 2}px`,
    });
    document.body.append(canvas);
    exit.ball = { canvas, startX, size };
  }
  const { canvas, startX, size } = exit.ball;
  const { x, y, rotation, scale } = tossPath(t, { startX, size, windowHeight: window.innerHeight });
  canvas.style.transform = `translate(${x}px, ${y}px) rotate(${rotation}rad) scale(${scale})`;
}

function endTransfer() {
  transfer.exit?.ball?.canvas.remove();
  clearPreview(overlayContext);
  transfer = null;
  updateControls();
}

function sheetFileName() {
  return `ebru-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}`;
}

function canvasBlob(canvas, type) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, JPEG_QUALITY));
}

// Asks where to save and in which format where the browser allows it; elsewhere the
// print is downloaded as a PNG.
async function saveSheet() {
  if (!transfer?.finished || transfer.exit || transfer.saving) return;
  const { print } = transfer;
  transfer.saving = true;
  try {
    if (window.showSaveFilePicker) {
      const handle = await window.showSaveFilePicker({ suggestedName: `${sheetFileName()}.png`, types: SAVE_TYPES });
      const type = /\.jpe?g$/i.test(handle.name) ? 'image/jpeg' : 'image/png';
      const writable = await handle.createWritable();
      await writable.write(await canvasBlob(print, type));
      await writable.close();
    } else {
      const url = URL.createObjectURL(await canvasBlob(print, 'image/png'));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${sheetFileName()}.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    leaveSheet('slide');
  } catch (error) {
    if (error.name !== 'AbortError') console.error(error);
  } finally {
    if (transfer) transfer.saving = false;
  }
}

let shareStatusTimer = 0;

function showShareStatus(message) {
  clearTimeout(shareStatusTimer);
  shareStatus.textContent = message;
  if (message) shareStatusTimer = setTimeout(() => (shareStatus.textContent = ''), SHARE_STATUS_TIME);
}

const studioUrl = () => `${location.origin}${location.pathname}`;

function showShareMenu(open) {
  shareMenu.hidden = !open;
  shareButton.setAttribute('aria-expanded', String(open));
  if (open) {
    showShareStatus('');
    shareMenu.querySelector('button').focus();
  }
}

async function shareTo(network) {
  if (!transfer?.finished || transfer.exit || transfer.sharing) return;
  showShareMenu(false);
  if (network !== 'story' && network !== 'more') {
    window.open(networkLink(network, studioUrl()), '_blank', 'noopener');
    return;
  }
  const { print } = transfer;
  transfer.sharing = true;
  try {
    const result = network === 'story'
      ? await shareStory({ story: await transfer.storyImage, fileName: sheetFileName() })
      : await shareSheet({
        image: await transfer.shareImage,
        png: () => canvasBlob(print, 'image/png'),
        fileName: sheetFileName(),
        url: studioUrl(),
      });
    showShareStatus(SHARE_STATUS[result] ?? '');
  } catch (error) {
    if (error.name !== 'AbortError') {
      console.error(error);
      showShareStatus(SHARE_STATUS.failed);
    }
  } finally {
    if (transfer) transfer.sharing = false;
  }
}

function drawToolPreview() {
  const dragging = pointer?.dragging && pointer.tool === 'comb';
  if (tool !== 'comb' || !(dragging || hover)) {
    if (previewShown) clearPreview(overlayContext);
    previewShown = false;
    return;
  }
  const direction = dragging ? pointer.stroke.direction : hoverDirection;
  const spacing = dragging ? pointer.stroke.comb.spacing : Number(sizeInput.value);
  drawCombPreview(overlayContext, {
    scale: overlayCanvas.width / WORLD_WIDTH,
    tip: dragging ? pointer.point : hover,
    axis: { x: -direction.y, y: direction.x },
    direction,
    spacing,
    halfCount: combHalfCount(spacing),
    active: dragging,
  });
  previewShown = true;
}

function onPointerDown(event) {
  if (pointer || isBusy()) return;
  waterCanvas.setPointerCapture(event.pointerId);
  const point = worldPoint(event);
  pointer = { id: event.pointerId, tool, start: point, point, last: point, dragging: false, sinceTap: 0 };
  // The awl and the comb only change anything once they are dragged.
  if (tool === 'brush') {
    rememberState();
    tapBrush(point);
  } else if (tool === 'drop') {
    rememberState();
    placeDrop(point);
  }
}

const isDragTool = (tool) => tool === 'awl' || tool === 'comb';

function onPointerMove(event) {
  trackHover(worldPoint(event));
  if (pointer?.id !== event.pointerId) return;
  pointer.point = worldPoint(event);
  const dx = pointer.point.x - pointer.start.x;
  const dy = pointer.point.y - pointer.start.y;
  if (!isDragTool(pointer.tool) || pointer.dragging || Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
  rememberState();
  pointer.dragging = true;
  pointer.stroke = pointer.tool === 'comb'
    ? combFor(dx, dy)
    : { radius: Number(sizeInput.value) * AWL_WIDTH_SCALE };
}

function onPointerEnd(event) {
  if (pointer?.id !== event.pointerId) return;
  pointer = null;
}

function advancePointer(dt) {
  if (pointer.tool === 'brush') {
    pointer.sinceTap += dt;
    if (pointer.sinceTap >= BRUSH_TAP_INTERVAL) {
      pointer.sinceTap = 0;
      tapBrush(pointer.point);
    }
    return;
  }
  if (!pointer.dragging || pointer.point === pointer.last) return;
  const { last, point } = pointer;
  simulation.stroke(last.x, last.y, point.x, point.y, pointer.stroke);
  pointer.last = point;
  paintDirty = true;
}

let lastFrame = performance.now();

function frame(now) {
  const dt = Math.min((now - lastFrame) / 1000, MAX_FRAME_TIME);
  lastFrame = now;

  if (pointer) advancePointer(dt);
  if (skim) advanceSkim(now);

  if (simulation.update(dt)) paintDirty = true;
  if (baked.bakeIfHeavy()) paintDirty = true;
  if (paintDirty) {
    baked.draw(paintContext, simulation.drops);
    if (skim) skimPaint();
    water.uploadPaint(paintCanvas);
    paintDirty = false;
  }
  water.render({
    simulation,
    time: now / 1000,
    ambient: reducedMotion.matches ? 0 : 1,
    waterColor: WATER_COLOR,
  });

  if (transfer) advanceTransfer(now);
  else if (skim) drawSkim();
  else drawToolPreview();
  shelf.update(dt);
  shelf.render();
  requestAnimationFrame(frame);
}

if (water && shelf) {
  buildShelf();
  new ResizeObserver(resizeWater).observe(waterCanvas);
  new ResizeObserver(resizeShelf).observe(shelfElement);
  resizeWater();
  resizeShelf();

  waterCanvas.addEventListener('pointerdown', onPointerDown);
  waterCanvas.addEventListener('pointermove', onPointerMove);
  waterCanvas.addEventListener('pointerup', onPointerEnd);
  waterCanvas.addEventListener('pointercancel', onPointerEnd);
  waterCanvas.addEventListener('pointerleave', () => {
    if (!pointer) hover = null;
  });
  toolButtons.forEach((button) => button.addEventListener('click', () => selectTool(button.dataset.tool)));
  clearButton.addEventListener('click', startSkim);
  undoButton.addEventListener('click', undo);
  redoButton.addEventListener('click', redo);
  paperRoll.addEventListener('click', takeSheet);
  saveButton.addEventListener('click', saveSheet);
  shareButton.addEventListener('click', () => showShareMenu(shareMenu.hidden));
  shareMenu.addEventListener('click', (event) => {
    const network = event.target.closest('[data-network]')?.dataset.network;
    if (network) shareTo(network);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !shareMenu.hidden) {
      showShareMenu(false);
      shareButton.focus();
    }
  });
  binButton.addEventListener('click', () => leaveSheet('bin'));
  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'z' && !event.shiftKey) {
      event.preventDefault();
      undo();
    } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
      event.preventDefault();
      redo();
    }
  });
  updateControls();
  requestAnimationFrame(frame);
}
