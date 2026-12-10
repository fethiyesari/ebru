// Ray-marched paint jars: every cell of the grid holds one glass jar
// of paint with a horsehair brush on a rose-branch handle resting in it.
// Scene units: the jar is about 0.9 tall, y is up, the camera looks down from above.
export function jarFragmentShader(jarCount) {
  return `
precision highp float;

#define JAR_COUNT ${jarCount}

uniform vec2 u_resolution;
uniform vec2 u_grid;                 // columns, rows
uniform vec3 u_colors[JAR_COUNT];
uniform float u_lift[JAR_COUNT];     // 0 = brush resting in the jar, 1 = lifted out
uniform int u_hover;

const vec3 LIGHT = vec3(-0.467, 0.722, 0.51);
// A bright skylight above and behind: what the wet paint surface reflects.
const vec3 SKYLIGHT = vec3(-0.35, 0.85, -0.4);
// What the glass walls reflect from the room in front of the box.
const vec3 WINDOW = vec3(-0.5, -0.3, 0.8);
const float GLASS_RADIUS = 0.42;
const float GLASS_HEIGHT = 0.92;
const float GLASS_BASE = 0.035;
const float PAINT_RADIUS = 0.405;

const float MAT_FLOOR = 1.0;
const float MAT_PAINT = 2.0;
const float MAT_HANDLE = 3.0;
const float MAT_BRISTLE = 4.0;
const float MAT_GLASS = 5.0;

vec3 paintColor;
float fillLevel;
float lift;
vec3 brushTip;
vec3 brushJoint;
vec3 brushTop;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float hash1(float n) {
  return fract(sin(n) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 4; i++) {
    value += amplitude * noise(p);
    p *= 2.03;
    amplitude *= 0.5;
  }
  return value;
}

vec2 rotate(vec2 v, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}

float cylinder(vec3 p, float radius, float bottom, float top) {
  vec2 d = vec2(length(p.xz) - radius, max(bottom - p.y, p.y - top));
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

// Distance to a segment whose radius tapers from ra at a to rb at b; t returns the position along it.
float taperedSegment(vec3 p, vec3 a, vec3 b, float ra, float rb, out float t) {
  vec3 pa = p - a;
  vec3 ba = b - a;
  t = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * t) - mix(ra, rb, t);
}

vec2 closer(vec2 a, vec2 b) {
  return a.x < b.x ? a : b;
}

vec2 scene(vec3 p) {
  vec2 hit = vec2(p.y, MAT_FLOOR);

  // The rounded edge stands in for the meniscus where paint meets glass.
  float paint = cylinder(p, PAINT_RADIUS - 0.02, GLASS_BASE, fillLevel - 0.02) - 0.02;
  hit = closer(hit, vec2(paint, MAT_PAINT));
  hit = closer(hit, vec2(cylinder(p, GLASS_RADIUS, 0.0, GLASS_BASE), MAT_GLASS));
  float rim = length(vec2(length(p.xz) - GLASS_RADIUS, p.y - GLASS_HEIGHT)) - 0.011;
  hit = closer(hit, vec2(rim, MAT_GLASS));

  float t;
  float handle = taperedSegment(p, brushJoint, brushTop, 0.034, 0.026, t);
  hit = closer(hit, vec2(handle * 0.9, MAT_HANDLE));
  float bristles = taperedSegment(p, brushTip, brushJoint, 0.01, 0.052, t);
  hit = closer(hit, vec2(bristles * 0.8, MAT_BRISTLE));

  // A bead of paint hangs from the tip of a lifted brush.
  float bead = length(p - (brushTip - vec3(0.0, 0.035, 0.0))) - 0.03 * smoothstep(0.6, 1.0, lift);
  hit = closer(hit, vec2(bead, MAT_PAINT));
  return hit;
}

vec3 sceneNormal(vec3 p) {
  vec2 e = vec2(0.0015, -0.0015);
  return normalize(
    e.xyy * scene(p + e.xyy).x +
    e.yyx * scene(p + e.yyx).x +
    e.yxy * scene(p + e.yxy).x +
    e.xxx * scene(p + e.xxx).x
  );
}

vec2 march(vec3 origin, vec3 direction) {
  float t = 0.0;
  for (int i = 0; i < 110; i++) {
    vec2 hit = scene(origin + direction * t);
    if (hit.x < 0.0008 * t) return vec2(t, hit.y);
    t += hit.x;
    if (t > 8.0) break;
  }
  return vec2(-1.0, 0.0);
}

// The jars stand on a plain panel; its colour matches the page's --panel exactly.
const vec3 PANEL_COLOR = vec3(52.0, 45.0, 38.0) / 255.0;

// Deliberately flat lighting: no cast shadows, just enough to read the round forms.
vec3 shade(vec3 p, vec3 rd, float material) {
  vec3 n = sceneNormal(p);
  float diffuse = max(dot(n, LIGHT), 0.0);
  vec3 reflected = reflect(rd, n);
  float fresnel = pow(1.0 - max(dot(-rd, n), 0.0), 5.0);

  vec3 base;
  float gloss = 0.0;
  float shininess = 32.0;

  if (material == MAT_FLOOR) {
    base = PANEL_COLOR;
    gloss = 0.03;
  } else if (material == MAT_PAINT) {
    base = paintColor;
    gloss = 0.7;
    shininess = 90.0;
  } else if (material == MAT_HANDLE) {
    vec3 axis = brushTop - brushJoint;
    float t = clamp(dot(p - brushJoint, axis) / dot(axis, axis), 0.0, 1.0);
    float bark = fbm(vec2(t * 40.0, atan(p.z - brushJoint.z, p.x - brushJoint.x) * 2.0));
    base = mix(vec3(0.20, 0.13, 0.08), vec3(0.42, 0.29, 0.18), bark);
    // Linen thread binding the horsehair to the branch.
    float binding = 1.0 - step(0.07, t);
    float wraps = 0.75 + 0.25 * sin(t * 900.0);
    base = mix(base, vec3(0.78, 0.70, 0.55) * wraps, binding);
    gloss = 0.08;
  } else if (material == MAT_BRISTLE) {
    vec3 axis = brushJoint - brushTip;
    float t = clamp(dot(p - brushTip, axis) / dot(axis, axis), 0.0, 1.0);
    float strands = noise(vec2(atan(p.z - brushTip.z, p.x - brushTip.x) * 24.0, t * 3.0));
    vec3 hair = mix(vec3(0.07, 0.05, 0.04), vec3(0.22, 0.17, 0.12), strands);
    base = mix(paintColor, hair, smoothstep(0.45, 0.65, t));
    gloss = mix(0.4, 0.1, t);
  } else {
    base = vec3(0.5, 0.55, 0.52);
    gloss = 0.8;
    shininess = 120.0;
  }

  vec3 color = base * (0.72 + 0.38 * diffuse);
  float specular = pow(max(dot(reflected, LIGHT), 0.0), shininess);
  float window = 0.3 * smoothstep(0.975, 0.995, dot(reflected, normalize(SKYLIGHT)));
  color += gloss * (specular + 0.2 * fresnel + window) * vec3(1.0, 0.97, 0.92);
  return color;
}

// Entry and exit distances of a ray through the jar's (infinite) glass cylinder.
vec2 cylinderHits(vec3 ro, vec3 rd) {
  float a = dot(rd.xz, rd.xz);
  float b = dot(ro.xz, rd.xz);
  float c = dot(ro.xz, ro.xz) - GLASS_RADIUS * GLASS_RADIUS;
  float h = b * b - a * c;
  if (h < 0.0) return vec2(-1.0);
  h = sqrt(h);
  return vec2((-b - h) / a, (-b + h) / a);
}

vec3 glassLayer(vec3 color, vec3 rd, vec3 n) {
  float facing = abs(dot(rd, n));
  float fresnel = 0.04 + 0.96 * pow(1.0 - facing, 5.0);
  vec3 reflected = reflect(rd, n);
  float window = smoothstep(0.86, 0.97, dot(reflected, normalize(WINDOW)));
  float sparkle = pow(max(dot(reflected, LIGHT), 0.0), 140.0);
  color *= vec3(0.9, 0.95, 0.92) * mix(1.0, 0.6, pow(1.0 - facing, 3.0));
  return color + fresnel * 0.12 + window * 0.55 + sparkle * 1.4;
}


void main() {
  vec2 cellSize = u_resolution / u_grid;
  vec2 cell = floor(gl_FragCoord.xy / cellSize);
  vec2 local = (gl_FragCoord.xy - cell * cellSize) / cellSize.y;
  float aspect = cellSize.x / cellSize.y;
  int index = int((u_grid.y - 1.0 - cell.y) * u_grid.x + cell.x);

  for (int i = 0; i < JAR_COUNT; i++) {
    if (i == index) {
      paintColor = u_colors[i];
      lift = u_lift[i];
    }
  }
  float seed = float(index) * 1.37 + 0.5;

  fillLevel = 0.5 + 0.18 * hash1(seed);
  // Brushes lean back against the rim, so their handles stay over their own jar.
  float lean = -0.45 + 0.9 * hash1(seed + 3.1);
  vec3 restTip = vec3(0.12, 0.1, 0.12);
  vec3 restTop = restTip + vec3(-0.34, 0.95, -0.34);
  restTip.xz = rotate(restTip.xz, lean);
  restTop.xz = rotate(restTop.xz, lean);
  float raised = smoothstep(0.0, 1.0, lift);
  brushTip = mix(restTip, vec3(0.05, 0.98, 0.05), raised);
  brushTop = mix(restTop, vec3(-0.25, 1.55, -0.12), raised);
  brushJoint = mix(brushTip, brushTop, 0.3);

  // Framed a little high, so each jar sits low in its cell with room for the brush.
  vec2 screen = local - vec2(aspect, 1.0) * 0.5 + vec2(0.0, 0.05);
  vec3 ro = vec3(0.0, 2.9, 0.9);
  vec3 forward = normalize(vec3(0.0, 0.45, 0.0) - ro);
  vec3 right = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, forward);
  vec3 rd = normalize(screen.x * right + screen.y * up + 1.38 * forward);

  vec2 hit = march(ro, rd);
  float far = hit.x < 0.0 ? 100.0 : hit.x;
  vec3 color = hit.x < 0.0 ? vec3(0.1) : shade(ro + rd * hit.x, rd, hit.y);

  // Thin glass walls: the back wall seen from inside first, then the front wall.
  vec2 glass = cylinderHits(ro, rd);
  bool throughGlass = false;
  if (glass.y > 0.0 && glass.y < far) {
    vec3 p = ro + rd * glass.y;
    if (p.y > GLASS_BASE && p.y < GLASS_HEIGHT) {
      color = glassLayer(color, rd, -normalize(vec3(p.x, 0.0, p.z)));
      throughGlass = true;
    }
  }
  if (glass.x > 0.0 && glass.x < far) {
    vec3 p = ro + rd * glass.x;
    if (p.y > GLASS_BASE && p.y < GLASS_HEIGHT) color = glassLayer(color, rd, normalize(vec3(p.x, 0.0, p.z)));
  }

  if (hit.y == MAT_FLOOR && !throughGlass) {
    gl_FragColor = vec4(PANEL_COLOR, 1.0);
    return;
  }
  if (index == u_hover) color *= 1.08;
  color = pow(color, vec3(0.95));
  gl_FragColor = vec4(color, 1.0);
}
`;
}
