// Shaders for the raster paint layer (WebGL2, GLSL ES 3.00).
//
// The layer is an image of paint ("base") plus a map texture that stores, for every
// texel, the tank position in the base image its paint came from. Tools never move the
// image itself: each pass pulls the map back through the inverse of the tool's flow,
// map'(y) = map(F⁻¹(y)), and colours are only read through the map. Texel (i, j) covers
// tank position ((i + 0.5) / size.x · world.x, (j + 0.5) / size.y · world.y), y down.

export const MAX_DROPS = 16;
export const MAX_TIPS = 32;
// Map value for paint that no longer comes from the base image (inside a new drop).
export const NO_SOURCE = -1.0e6;
// A tine's flow ends at this many radii, as STYLUS_CUTOFF in marbling.js.
const TINE_REACH = 4.0;

export const VERTEX_SHADER = `#version 300 es
in vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const COMMON = `#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_map;
uniform vec2 u_mapSize;
uniform vec2 u_world;
uniform vec2 u_target;
// A canvas's first row is its top, a texture's first row is the tank's top edge.
uniform bool u_flipY;
out vec4 outColor;

const float NO_SOURCE = ${NO_SOURCE.toFixed(1)};

vec2 tankPosition() {
  vec2 t = gl_FragCoord.xy / u_target;
  if (u_flipY) t.y = 1.0 - t.y;
  return t * u_world;
}

// Where the paint now at p came from, according to the given map. Outside the tank nothing has moved.
vec2 sampleMap(sampler2D map, vec2 p) {
  if (p.x < 0.0 || p.y < 0.0 || p.x > u_world.x || p.y > u_world.y) return p;
  vec2 t = clamp(p / u_world * u_mapSize - 0.5, vec2(0.0), u_mapSize - 1.0);
  ivec2 i = ivec2(min(floor(t), u_mapSize - 2.0));
  vec2 f = t - vec2(i);
  vec2 a = texelFetch(map, i, 0).xy;
  vec2 b = texelFetch(map, i + ivec2(1, 0), 0).xy;
  vec2 c = texelFetch(map, i + ivec2(0, 1), 0).xy;
  vec2 d = texelFetch(map, i + ivec2(1, 1), 0).xy;
  // Never blend a real position with the no-source marker.
  if (min(min(a.x, b.x), min(c.x, d.x)) < NO_SOURCE * 0.5) {
    ivec2 nearest = i + ivec2(round(f));
    return texelFetch(map, nearest, 0).xy;
  }
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

vec2 mapAt(vec2 p) {
  return sampleMap(u_map, p);
}
`;

const SAMPLE_BASE = `
uniform sampler2D u_base;

// The base image is stored premultiplied, so filtering never darkens paint edges.
vec4 baseAt(vec2 source) {
  if (source.x < NO_SOURCE * 0.5) return vec4(0.0);
  vec2 uv = source / u_world;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0);
  return texture(u_base, uv);
}
`;

// Writes the identity map: every texel's paint is where it started.
export const IDENTITY_SHADER = `${COMMON}
void main() {
  outColor = vec4(tankPosition(), 0.0, 1.0);
}
`;

// Pulls the map back through a batch of drops, newest first: a drop pushes everything
// out so that |P' - C|² = |P - C|² + r², whose inverse is P = C + (P' - C)·√(1 - r²/|P' - C|²).
export const DROP_SHADER = `${COMMON}
uniform vec3 u_drops[${MAX_DROPS}];
uniform int u_dropCount;

void main() {
  vec2 p = tankPosition();
  for (int k = u_dropCount - 1; k >= 0; k--) {
    vec2 centre = u_drops[k].xy;
    float radiusSq = u_drops[k].z * u_drops[k].z;
    vec2 offset = p - centre;
    float distanceSq = dot(offset, offset);
    if (distanceSq <= radiusSq) {
      outColor = vec4(NO_SOURCE, NO_SOURCE, 0.0, 1.0);
      return;
    }
    p = centre + offset * sqrt(1.0 - radiusSq / distanceSq);
  }
  outColor = vec4(mapAt(p), 0.0, 1.0);
}
`;

// Pulls the map back through the steps of an awl or comb stroke, last step first. Each
// step is (tip x, tip y, move x, move y); batching many steps into one pass matters,
// because every pass resamples the map and so softens its finest detail a little.
// The flow is the one in marbling.js; it has no closed-form inverse, so each step is
// inverted by fixed-point iteration x = y - v(x), which converges because a step moves
// a tine less than its own radius.
export const STROKE_SHADER = `${COMMON}
uniform vec4 u_steps[${MAX_TIPS}];
uniform int u_stepCount;
uniform float u_invSigmaSq;
vec2 move;
uniform bool u_comb;
uniform vec2 u_axis;
uniform float u_spacing;
uniform float u_halfCount;

const float REACH = ${TINE_REACH.toFixed(1)};
const int ITERATIONS = 4;

vec2 tineFlow(vec2 d) {
  float distanceSq = dot(d, d);
  if (distanceSq * u_invSigmaSq > REACH * REACH) return vec2(0.0);
  float g = exp(-0.5 * distanceSq * u_invSigmaSq);
  float cross = (move.x * d.y - move.y * d.x) * u_invSigmaSq;
  return g * vec2(move.x - cross * d.y, move.y + cross * d.x);
}

vec2 flow(vec2 p, vec2 tip) {
  vec2 r = p - tip;
  if (!u_comb) return tineFlow(r);
  if (abs(r.y * u_axis.x - r.x * u_axis.y) > REACH * inversesqrt(u_invSigmaSq)) return vec2(0.0);
  float nearest = floor(dot(r, u_axis) / u_spacing + 0.5);
  float first = max(nearest - 1.0, -u_halfCount);
  float last = min(nearest + 1.0, u_halfCount);
  vec2 v = vec2(0.0);
  for (float k = first; k <= last; k += 1.0) v += tineFlow(r - u_axis * (k * u_spacing));
  return v;
}

void main() {
  vec2 p = tankPosition();
  for (int k = u_stepCount - 1; k >= 0; k--) {
    vec2 tip = u_steps[k].xy;
    move = u_steps[k].zw;
    vec2 x = p;
    for (int i = 0; i < ITERATIONS; i++) x = p - flow(x, tip);
    p = x;
  }
  outColor = vec4(mapAt(p), 0.0, 1.0);
}
`;

// Draws the base image through the map, with newer vector paint on top. Where the
// tools have squeezed paint into threads, neighbouring pixels map to distant points of
// the base image, so each pixel averages a grid of u_samples × u_samples positions.
export const COMPOSE_SHADER = `${COMMON}
${SAMPLE_BASE}
uniform sampler2D u_vector;
uniform bool u_hasVector;
uniform int u_samples;
// While a stroke is in progress, its latest steps live in a preview map covering
// u_previewRect (tank units: min x, min y, max x, max y).
uniform sampler2D u_preview;
uniform bool u_hasPreview;
uniform vec4 u_previewRect;

vec2 sourceAt(vec2 p) {
  bool inPreview = u_hasPreview && all(greaterThanEqual(p, u_previewRect.xy)) && all(lessThanEqual(p, u_previewRect.zw));
  return inPreview ? sampleMap(u_preview, p) : mapAt(p);
}

void main() {
  vec2 p = tankPosition();
  vec2 pixel = u_world / u_target;
  vec4 base = vec4(0.0);
  for (int j = 0; j < u_samples; j++) {
    for (int i = 0; i < u_samples; i++) {
      vec2 offset = (vec2(i, j) + 0.5) / float(u_samples) - 0.5;
      base += baseAt(sourceAt(p + offset * pixel));
    }
  }
  base /= float(u_samples * u_samples);
  vec4 vector = u_hasVector ? texture(u_vector, p / u_world) : vec4(0.0);
  outColor = vector + base * (1.0 - vector.a);
}
`;
