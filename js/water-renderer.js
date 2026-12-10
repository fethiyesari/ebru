import { createFullscreenProgram, drawFullscreen } from './gl.js';
import { waterFragmentShader } from './shaders.js';
import { hexToRgb } from './palettes.js';
import { FALL_DURATION, MAX_RIPPLES } from './simulation.js';

// A brush tap releases a dozen drops at once.
const MAX_FALLERS = 24;

export class WaterRenderer {
  constructor(canvas) {
    const { gl, program, uniforms } = createFullscreenProgram(
      canvas,
      waterFragmentShader(MAX_RIPPLES, MAX_FALLERS),
      [
        'u_paint', 'u_world', 'u_time', 'u_ambient', 'u_water',
        'u_ripples', 'u_rippleCount', 'u_fallers', 'u_fallerColors', 'u_fallerCount',
      ],
      { preserveDrawingBuffer: true },
    );
    this.gl = gl;
    this.program = program;
    this.uniforms = uniforms;
    this.rippleData = new Float32Array(MAX_RIPPLES * 4);
    this.fallerData = new Float32Array(MAX_FALLERS * 4);
    this.fallerColorData = new Float32Array(MAX_FALLERS * 3);

    this.paintTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.paintTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  uploadPaint(paintCanvas) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.paintTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paintCanvas);
  }

  render({ simulation, time, ambient, waterColor }) {
    const { gl, uniforms } = this;
    gl.useProgram(this.program);

    const ripples = simulation.ripples.slice(-MAX_RIPPLES);
    ripples.forEach((ripple, i) => {
      this.rippleData.set([ripple.x, ripple.y, ripple.age, ripple.amplitude], i * 4);
    });

    // Drops that are still waiting on the brush are not visible yet.
    const fallers = simulation.fallers.filter((faller) => faller.age >= 0).slice(-MAX_FALLERS);
    fallers.forEach((faller, i) => {
      const height = 1 - (faller.age / FALL_DURATION) ** 2;
      this.fallerData.set([faller.x, faller.y, height, Math.max(4, faller.radius * 0.3)], i * 4);
      this.fallerColorData.set(hexToRgb(faller.color), i * 3);
    });

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.paintTexture);
    gl.uniform1i(uniforms.u_paint, 0);
    gl.uniform2f(uniforms.u_world, simulation.width, simulation.height);
    gl.uniform1f(uniforms.u_time, time);
    gl.uniform1f(uniforms.u_ambient, ambient);
    gl.uniform3fv(uniforms.u_water, hexToRgb(waterColor));
    gl.uniform4fv(uniforms.u_ripples, this.rippleData);
    gl.uniform1i(uniforms.u_rippleCount, ripples.length);
    gl.uniform4fv(uniforms.u_fallers, this.fallerData);
    gl.uniform3fv(uniforms.u_fallerColors, this.fallerColorData);
    gl.uniform1i(uniforms.u_fallerCount, fallers.length);

    drawFullscreen(gl, this.program);
  }
}
