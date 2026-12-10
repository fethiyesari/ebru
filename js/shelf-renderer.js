import { createFullscreenProgram, drawFullscreen } from './gl.js';
import { jarFragmentShader } from './jar-shader.js';
import { hexToRgb } from './palettes.js';

const LIFT_SPEED = 7;
const LIFT_EPSILON = 0.002;

// Draws the paint box and animates the brush of the selected jar out of its paint.
// Ray marching is expensive, so it only redraws when something changed.
export class ShelfRenderer {
  constructor(canvas, paints) {
    const { gl, program, uniforms } = createFullscreenProgram(
      canvas,
      jarFragmentShader(paints.length),
      ['u_resolution', 'u_grid', 'u_colors', 'u_lift', 'u_hover'],
    );
    this.gl = gl;
    this.program = program;
    this.uniforms = uniforms;
    this.colors = new Float32Array(paints.flatMap((paint) => hexToRgb(paint.color)));
    this.lift = new Float32Array(paints.length);
    this.liftTarget = new Float32Array(paints.length);
    this.grid = [1, paints.length];
    this.hover = -1;
    this.dirty = true;
  }

  select(index) {
    this.liftTarget.fill(0);
    this.liftTarget[index] = 1;
    this.dirty = true;
  }

  setHover(index) {
    if (index === this.hover) return;
    this.hover = index;
    this.dirty = true;
  }

  setGrid(columns, rows) {
    this.grid = [columns, rows];
    this.dirty = true;
  }

  invalidate() {
    this.dirty = true;
  }

  update(dt) {
    const step = Math.min(1, dt * LIFT_SPEED);
    this.lift.forEach((value, i) => {
      const difference = this.liftTarget[i] - value;
      if (Math.abs(difference) < LIFT_EPSILON) {
        if (difference !== 0) this.dirty = true;
        this.lift[i] = this.liftTarget[i];
        return;
      }
      this.lift[i] = value + difference * step;
      this.dirty = true;
    });
  }

  render() {
    if (!this.dirty) return;
    this.dirty = false;
    const { gl, uniforms } = this;
    gl.useProgram(this.program);
    gl.uniform2f(uniforms.u_resolution, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform2f(uniforms.u_grid, this.grid[0], this.grid[1]);
    gl.uniform3fv(uniforms.u_colors, this.colors);
    gl.uniform1fv(uniforms.u_lift, this.lift);
    gl.uniform1i(uniforms.u_hover, this.hover);
    drawFullscreen(gl, this.program);
  }
}
