import {
  VERTEX_SHADER,
  IDENTITY_SHADER,
  DROP_SHADER,
  STROKE_SHADER,
  COMPOSE_SHADER,
  MAX_DROPS,
  MAX_TIPS,
} from './raster-shaders.js';

// A tine's flow ends at this many radii, as STYLUS_CUTOFF in marbling.js.
const TINE_REACH = 4;
// Texels of margin around a stroke's reach, for the map's bilinear footprint.
const SCISSOR_MARGIN = 2;
// Every write resamples the map and softens its finest detail a little, so a drag's
// steps are collected and written this many at a time; until then they are previewed.
const COMMIT_STEPS = 16;
// How often to check whether the GPU has finished copying a captured image, and how much
// of it to read at a time, so that reading it back stays within a frame.
const CAPTURE_POLL_MS = 4;
const CAPTURE_CHUNK_BYTES = 2 ** 21;
const UNIFORMS = [
  'u_map', 'u_mapSize', 'u_world', 'u_target', 'u_flipY', 'u_base', 'u_vector', 'u_hasVector',
  'u_drops', 'u_dropCount', 'u_steps', 'u_stepCount', 'u_invSigmaSq',
  'u_comb', 'u_axis', 'u_spacing', 'u_halfCount', 'u_samples',
  'u_preview', 'u_hasPreview', 'u_previewRect',
];

// Paint held as an image on the GPU, for when there is too much vector outline to move
// on the CPU. Its cost per tool step depends on the area the tool reaches, never on how
// intricate the pattern has become. Needs WebGL2 with renderable float textures.
export class RasterPaint {
  static isSupported(gl) {
    return typeof WebGL2RenderingContext !== 'undefined'
      && gl instanceof WebGL2RenderingContext
      && gl.getExtension('EXT_color_buffer_float') !== null;
  }

  // `scale` is texels per tank unit.
  constructor(gl, { worldWidth, worldHeight, scale }) {
    if (!RasterPaint.isSupported(gl)) throw new Error('Raster paint needs WebGL2 with float render targets');
    this.gl = gl;
    this.world = [worldWidth, worldHeight];
    this.scale = scale;
    this.width = Math.round(worldWidth * scale);
    this.height = Math.round(worldHeight * scale);

    this.quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.programs = {
      identity: this.#program(IDENTITY_SHADER),
      drop: this.#program(DROP_SHADER),
      stroke: this.#program(STROKE_SHADER),
      compose: this.#program(COMPOSE_SHADER),
    };

    // The map is written into the spare texture and copied back over the region a pass
    // touched, so texels outside it keep their values.
    this.map = this.#target(gl.RG32F, gl.RG, gl.FLOAT, gl.NEAREST);
    this.spareMap = this.#target(gl.RG32F, gl.RG, gl.FLOAT, gl.NEAREST);
    this.previewMap = this.#target(gl.RG32F, gl.RG, gl.FLOAT, gl.NEAREST);
    this.base = this.#target(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.spareBase = this.#target(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.vector = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.vector);
    this.#textureParameters(gl.LINEAR);

    this.clear();
  }

  // Whether the image holds any paint.
  get isEmpty() {
    return this.empty;
  }

  clear() {
    const { gl } = this;
    this.pending = null;
    this.preview = null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.base.framebuffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.#resetMap();
    this.empty = true;
  }

  // Adds vector paint, drawn onto `canvas` at this layer's scale and resolution, on top
  // of the image, and starts a fresh map. Without a canvas this only folds the map in.
  bake(canvas = null) {
    this.flush();
    if ((this.empty || !this.moved) && !canvas) return;
    this.#compose(this.spareBase, canvas);
    [this.base, this.spareBase] = [this.spareBase, this.base];
    this.#resetMap();
    if (canvas) this.empty = false;
  }

  // Moves the paint as drops landing, oldest first, each { x, y, radius } in tank units.
  applyDrops(drops) {
    if (this.empty) return;
    this.flush();
    const { gl } = this;
    for (let start = 0; start < drops.length; start += MAX_DROPS) {
      const batch = drops.slice(start, start + MAX_DROPS);
      const { program, uniforms } = this.programs.drop;
      gl.useProgram(program);
      gl.uniform3fv(uniforms.u_drops, padded(batch.flatMap(({ x, y, radius }) => [x, y, radius]), MAX_DROPS * 3));
      gl.uniform1i(uniforms.u_dropCount, batch.length);
      this.#updateMap(this.programs.drop, [0, 0, this.width, this.height]);
    }
  }

  // Moves the paint as part of an awl or comb drag. `steps` is a flat list of tine moves
  // [tipX, tipY, moveX, moveY, ...], exactly the steps Simulation.stroke takes.
  stroke({ steps, radius, comb = null }) {
    if (this.empty || steps.length === 0) return;
    if (this.pending && (this.pending.radius !== radius || this.pending.comb !== comb)) this.flush();
    this.pending ??= { radius, comb, steps: [] };
    this.pending.steps.push(...steps);
    const commitLength = COMMIT_STEPS * 4;
    while (this.pending.steps.length >= commitLength) {
      this.#commit(this.pending.steps.splice(0, commitLength), radius, comb);
    }
    this.#previewPending();
  }

  // Writes any steps still being previewed into the map; call when a drag ends.
  flush() {
    if (!this.pending) return;
    const { steps, radius, comb } = this.pending;
    this.pending = null;
    this.preview = null;
    if (steps.length > 0) this.#commit(steps, radius, comb);
  }

  // Draws the paint onto the context's own canvas, `width` × `height` pixels, averaging
  // `samples` × `samples` positions per pixel.
  render(width, height, samples = 1) {
    this.#compose({ framebuffer: null, width, height }, null, samples);
  }

  // Copies the image, with every movement so far folded in, off the GPU without waiting
  // for it. Resolves to premultiplied RGBA rows, the tank's top edge first, for load().
  async capture() {
    this.bake();
    const { gl } = this;
    const size = this.width * this.height * 4;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, size, gl.STREAM_READ);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.base.framebuffer);
    gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const pause = () => new Promise((resolve) => setTimeout(resolve, CAPTURE_POLL_MS));
    while (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) await pause();
    gl.deleteSync(sync);
    const pixels = new Uint8Array(size);
    for (let offset = 0; offset < size; offset += CAPTURE_CHUNK_BYTES) {
      if (offset > 0) await pause();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, offset, pixels, offset, Math.min(CAPTURE_CHUNK_BYTES, size - offset));
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.deleteBuffer(buffer);
    return pixels;
  }

  // Replaces the paint with an image from capture().
  load(pixels) {
    const { gl } = this;
    this.clear();
    gl.bindTexture(gl.TEXTURE_2D, this.base.texture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    this.empty = false;
  }

  dispose() {
    const { gl } = this;
    for (const target of [this.map, this.spareMap, this.previewMap, this.base, this.spareBase]) {
      gl.deleteFramebuffer(target.framebuffer);
      gl.deleteTexture(target.texture);
    }
    gl.deleteTexture(this.vector);
    gl.deleteBuffer(this.quad);
    for (const { program } of Object.values(this.programs)) gl.deleteProgram(program);
  }

  #commit(steps, radius, comb) {
    for (let start = 0; start < steps.length; start += MAX_TIPS * 4) {
      const batch = steps.slice(start, start + MAX_TIPS * 4);
      this.#setStroke(batch, radius, comb);
      this.#updateMap(this.programs.stroke, this.#strokeRegion(batch, radius, comb));
    }
  }

  // Renders the map moved by the pending steps into the preview map, over their reach only.
  #previewPending() {
    const { steps, radius, comb } = this.pending;
    if (steps.length === 0) {
      this.preview = null;
      return;
    }
    const { gl } = this;
    this.#setStroke(steps, radius, comb);
    const [x, y, width, height] = this.#strokeRegion(steps, radius, comb);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x, y, width, height);
    this.#draw(this.programs.stroke, this.previewMap.framebuffer, this.width, this.height);
    gl.disable(gl.SCISSOR_TEST);
    // Only texels whose whole bilinear footprint was rendered may be read back; at the
    // edge of the tank the footprint is clamped, so there is nothing to keep clear of.
    const inset = (low, high, size) => [low > 0 ? low + SCISSOR_MARGIN : 0, high < size ? high - SCISSOR_MARGIN : size];
    const [left, right] = inset(x, x + width, this.width);
    const [top, bottom] = inset(y, y + height, this.height);
    this.preview = [left / this.scale, top / this.scale, right / this.scale, bottom / this.scale];
  }

  #setStroke(steps, radius, comb) {
    const { gl } = this;
    const { program, uniforms } = this.programs.stroke;
    gl.useProgram(program);
    gl.uniform4fv(uniforms.u_steps, padded(steps, MAX_TIPS * 4));
    gl.uniform1i(uniforms.u_stepCount, steps.length / 4);
    gl.uniform1f(uniforms.u_invSigmaSq, 1 / (radius * radius));
    gl.uniform1i(uniforms.u_comb, comb ? 1 : 0);
    if (comb) {
      const length = Math.hypot(comb.axisX, comb.axisY);
      gl.uniform2f(uniforms.u_axis, comb.axisX / length, comb.axisY / length);
      gl.uniform1f(uniforms.u_spacing, comb.spacing);
      gl.uniform1f(uniforms.u_halfCount, Number.isFinite(comb.halfCount) ? comb.halfCount : 1e9);
    }
  }

  #compose(target, canvas, samples = 1) {
    const { gl } = this;
    if (canvas) {
      gl.bindTexture(gl.TEXTURE_2D, this.vector);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }
    const { program, uniforms } = this.programs.compose;
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.base.texture);
    gl.uniform1i(uniforms.u_base, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.vector);
    gl.uniform1i(uniforms.u_vector, 2);
    gl.uniform1i(uniforms.u_hasVector, canvas ? 1 : 0);
    gl.uniform1i(uniforms.u_samples, samples);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.previewMap.texture);
    gl.uniform1i(uniforms.u_preview, 3);
    gl.uniform1i(uniforms.u_hasPreview, this.preview ? 1 : 0);
    if (this.preview) gl.uniform4fv(uniforms.u_previewRect, this.preview);
    gl.activeTexture(gl.TEXTURE0);
    this.#draw(this.programs.compose, target.framebuffer, target.width, target.height);
  }

  #resetMap() {
    const { gl } = this;
    gl.useProgram(this.programs.identity.program);
    this.#draw(this.programs.identity, this.map.framebuffer, this.width, this.height);
    // Whether the map has moved anything since it was last reset.
    this.moved = false;
  }

  // Renders the map pass into the spare map over `region` (x, y, width, height in texels)
  // and copies that region back into the map.
  #updateMap(pass, [x, y, width, height]) {
    if (width <= 0 || height <= 0) return;
    this.moved = true;
    const { gl } = this;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x, y, width, height);
    this.#draw(pass, this.spareMap.framebuffer, this.width, this.height);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.spareMap.framebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.map.framebuffer);
    gl.blitFramebuffer(x, y, x + width, y + height, x, y, x + width, y + height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }

  // The texels a stroke can move: every tine's reach around every tip, plus the move.
  #strokeRegion(steps, radius, comb) {
    let longestMove = 0;
    for (let i = 0; i < steps.length; i += 4) longestMove = Math.max(longestMove, Math.hypot(steps[i + 2], steps[i + 3]));
    const reach = TINE_REACH * radius + longestMove;
    let extentX = reach;
    let extentY = reach;
    if (comb) {
      const length = Math.hypot(comb.axisX, comb.axisY);
      const half = Number.isFinite(comb.halfCount) ? (comb.halfCount + 1) * comb.spacing : Infinity;
      extentX += Math.abs(comb.axisX / length) * half;
      extentY += Math.abs(comb.axisY / length) * half;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < steps.length; i += 4) {
      minX = Math.min(minX, steps[i] - extentX);
      maxX = Math.max(maxX, steps[i] + extentX);
      minY = Math.min(minY, steps[i + 1] - extentY);
      maxY = Math.max(maxY, steps[i + 1] + extentY);
    }
    const x0 = clampTexel(Math.floor(minX * this.scale) - SCISSOR_MARGIN, this.width);
    const y0 = clampTexel(Math.floor(minY * this.scale) - SCISSOR_MARGIN, this.height);
    const x1 = clampTexel(Math.ceil(maxX * this.scale) + SCISSOR_MARGIN, this.width);
    const y1 = clampTexel(Math.ceil(maxY * this.scale) + SCISSOR_MARGIN, this.height);
    return [x0, y0, x1 - x0, y1 - y0];
  }

  #draw({ program, uniforms }, framebuffer, width, height) {
    const { gl } = this;
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, width, height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.map.texture);
    gl.uniform1i(uniforms.u_map, 0);
    gl.uniform2f(uniforms.u_mapSize, this.width, this.height);
    gl.uniform2f(uniforms.u_world, this.world[0], this.world[1]);
    gl.uniform2f(uniforms.u_target, width, height);
    gl.uniform1i(uniforms.u_flipY, framebuffer === null ? 1 : 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  #program(fragmentSource) {
    const { gl } = this;
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragmentSource));
    gl.bindAttribLocation(program, 0, 'a_position');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Shader linking failed: ${gl.getProgramInfoLog(program)}`);
    }
    const uniforms = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]));
    return { program, uniforms };
  }

  #target(internalFormat, format, type, filter) {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, this.width, this.height, 0, format, type, null);
    this.#textureParameters(filter);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('Raster paint target is not renderable');
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture, framebuffer, width: this.width, height: this.height };
  }

  #textureParameters(filter) {
    const { gl } = this;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
}

function padded(values, length) {
  const array = new Float32Array(length);
  array.set(values.slice(0, length));
  return array;
}

function clampTexel(value, size) {
  return Math.min(Math.max(value, 0), size);
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compilation failed: ${log}`);
  }
  return shader;
}
