import { RasterPaint } from './raster-paint.js';
import { drawPaint } from './paint-layer.js';

// Past this many outline points, moving the outlines on the CPU stutters, so the paint
// is baked into an image and moved on the GPU from then on.
const POINT_BUDGET = 150_000;
const DISPLAY_SAMPLES = 2;
const PRINT_SAMPLES = 4;

// The paint the simulation no longer holds as outlines: an image on the GPU that the
// water's movements are applied to. Without WebGL2 float targets the outlines are simply
// never baked.
export class BakedPaint {
  constructor(simulation, scale) {
    this.simulation = simulation;
    this.scale = scale;
    this.canvas = document.createElement('canvas');
    this.layer = document.createElement('canvas');
    this.layer.width = simulation.width * scale;
    this.layer.height = simulation.height * scale;
    this.raster = null;
    this.drops = [];
    // The last saved image, kept while the paint has not changed since.
    this.saved = null;

    // The image's textures take about 180 MB of video memory, so they are only made
    // once the paint first grows heavy.
    const gl = this.canvas.getContext('webgl2', { antialias: false, depth: false });
    this.gl = gl && RasterPaint.isSupported(gl) ? gl : null;
    if (!this.gl) return;
    simulation.listener = {
      onDrop: (x, y, radius) => this.#onDrop(x, y, radius),
      onStroke: (steps, radius, comb) => this.#onStroke(steps, radius, comb),
    };
  }

  get isEmpty() {
    return !this.raster || this.raster.isEmpty;
  }

  // Bakes the simulation's outlines once they grow too heavy. Drops still spreading are
  // shaped by their own outline, so baking waits for them to settle.
  bakeIfHeavy() {
    const { simulation } = this;
    if (!this.gl || simulation.spreading.length > 0) return false;
    let points = 0;
    for (const drop of simulation.drops) points += drop.points.length / 2;
    if (points <= POINT_BUDGET || !this.#createRaster()) return false;
    this.#applyDrops();
    drawPaint(this.layer.getContext('2d'), simulation.releaseDrops(), this.scale);
    this.raster.bake(this.layer);
    this.saved = null;
    return true;
  }

  // Draws all the paint, the outlines over the baked image, filling `context`'s canvas.
  draw(context, drops) {
    const { width, height } = context.canvas;
    drawPaint(context, drops, width / this.simulation.width, this.#image(width, height, DISPLAY_SAMPLES));
  }

  // All the paint at the layer's resolution, on a canvas of its own.
  drawSheet(drops) {
    const canvas = document.createElement('canvas');
    canvas.width = this.layer.width;
    canvas.height = this.layer.height;
    drawPaint(canvas.getContext('2d'), drops, this.scale, this.#image(canvas.width, canvas.height, PRINT_SAMPLES));
    return canvas;
  }

  clear() {
    this.drops = [];
    this.raster?.clear();
    this.saved = null;
  }

  // A promise of the baked image, losslessly compressed, or null when nothing is baked.
  // The copy is taken at once on the GPU; reading and compressing it happen later, so
  // saving never holds up a frame.
  snapshot() {
    if (this.isEmpty) return null;
    if (!this.saved) {
      this.#applyDrops();
      this.saved = this.raster.capture().then(compress);
    }
    return this.saved;
  }

  async restore(snapshot) {
    if (!this.raster) return;
    const packed = await snapshot;
    const pixels = packed ? await decompress(packed) : null;
    this.drops = [];
    if (pixels) this.raster.load(pixels);
    else this.raster.clear();
    this.saved = snapshot;
  }

  #createRaster() {
    if (this.raster) return true;
    try {
      const { width, height } = this.simulation;
      this.raster = new RasterPaint(this.gl, { worldWidth: width, worldHeight: height, scale: this.scale });
    } catch (error) {
      console.error(error);
      this.gl = null;
      return false;
    }
    return true;
  }

  // Renders the baked image upright onto this object's canvas at the given size.
  #image(width, height, samples) {
    if (this.isEmpty) return null;
    this.#applyDrops();
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.raster.render(width, height, samples);
    return this.canvas;
  }

  // A spreading drop pushes the paint a little every frame; those pushes are gathered
  // and applied together.
  #onDrop(x, y, radius) {
    if (this.isEmpty) return;
    this.drops.push({ x, y, radius });
    this.saved = null;
  }

  #onStroke(steps, radius, comb) {
    if (this.isEmpty) return;
    this.#applyDrops();
    this.raster.stroke({ steps, radius, comb });
    this.saved = null;
  }

  #applyDrops() {
    if (this.drops.length === 0) return;
    this.raster.applyDrops(this.drops);
    this.drops = [];
  }
}

let worker = null;
let nextJob = 0;
const jobs = new Map();

// Runs deflate (or inflate) on the snapshot worker; the bytes are handed over, not copied.
function deflate(bytes, inflate = false) {
  if (!worker) {
    worker = new Worker(new URL('./snapshot-worker.js', import.meta.url));
    worker.onmessage = ({ data: { id, bytes: result } }) => {
      jobs.get(id)(new Uint8Array(result));
      jobs.delete(id);
    };
  }
  const id = nextJob++;
  return new Promise((resolve) => {
    jobs.set(id, resolve);
    worker.postMessage({ id, bytes, inflate }, [bytes.buffer]);
  });
}

const compress = (pixels) => deflate(pixels);
const decompress = (packed) => deflate(packed.slice(), true);
