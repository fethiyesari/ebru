// World coordinates: x to the right, y down, one unit per simulation unit.
// The surface is a height field (ripples + slow ambient swell). Its slope tilts the
// normal used for lighting and slightly refracts the floating paint.
export function waterFragmentShader(maxRipples, maxFallers) {
  return `
precision highp float;

#define MAX_RIPPLES ${maxRipples}
#define MAX_FALLERS ${maxFallers}

varying vec2 v_uv;

uniform sampler2D u_paint;
uniform vec2 u_world;
uniform float u_time;
uniform float u_ambient;
uniform vec3 u_water;
uniform vec4 u_ripples[MAX_RIPPLES];      // x, y, age, amplitude
uniform int u_rippleCount;
uniform vec4 u_fallers[MAX_FALLERS];      // x, y, height 0..1, radius
uniform vec3 u_fallerColors[MAX_FALLERS];
uniform int u_fallerCount;

const vec3 LIGHT_DIRECTION = vec3(-0.45, -0.6, 0.66);
const float RIPPLE_SPEED = 150.0;
const float FALL_HEIGHT = 340.0;
// How long the bright splash ring lasts after a drop lands, in seconds.
const float SPLASH_TIME = 0.35;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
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

float surfaceHeight(vec2 p) {
  float height = 0.0;
  for (int i = 0; i < MAX_RIPPLES; i++) {
    if (i >= u_rippleCount) break;
    vec4 ripple = u_ripples[i];
    float distanceToCentre = distance(p, ripple.xy);
    float x = distanceToCentre - ripple.z * RIPPLE_SPEED;
    float envelope = exp(-x * x / 1200.0) * exp(-ripple.z * 1.4) / (1.0 + distanceToCentre * 0.015);
    height += ripple.w * envelope * sin(x * 0.22);
  }
  vec2 drift = vec2(u_time * 0.04, u_time * 0.027);
  height += u_ambient * (fbm(p * 0.006 + drift) - 0.5) * 2.5;
  return height;
}

vec4 paintAt(vec2 p) {
  return texture2D(u_paint, p / u_world);
}

void main() {
  vec2 p = vec2(v_uv.x, 1.0 - v_uv.y) * u_world;
  vec3 light = normalize(LIGHT_DIRECTION);

  vec2 slope = vec2(
    surfaceHeight(p + vec2(1.0, 0.0)) - surfaceHeight(p - vec2(1.0, 0.0)),
    surfaceHeight(p + vec2(0.0, 1.0)) - surfaceHeight(p - vec2(0.0, 1.0))
  ) * 0.5;
  vec3 normal = normalize(vec3(-slope, 1.0));

  // Paint floats on the surface: it rides the ripples and its edges are never
  // perfectly crisp because pigment particles clump.
  vec2 fibre = (vec2(noise(p * 0.12), noise(p * 0.12 + 31.7)) - 0.5) * 2.4;
  vec2 samplePos = p + fibre + slope * 14.0;
  vec4 paint = paintAt(samplePos);

  // Pigment piles up where colours push against each other.
  float offset = 1.6;
  float edge = (
    length(paint - paintAt(samplePos + vec2(offset, 0.0))) +
    length(paint - paintAt(samplePos - vec2(offset, 0.0))) +
    length(paint - paintAt(samplePos + vec2(0.0, offset))) +
    length(paint - paintAt(samplePos - vec2(0.0, offset)))
  ) * 0.25;

  vec3 pigment = paint.rgb;
  float grain = noise(p * 0.7) * 0.6 + noise(p * 2.1) * 0.4;
  pigment *= 0.9 + 0.16 * grain;
  pigment *= 0.92 + 0.16 * fbm(p * 0.05 + 7.3);
  pigment = mix(pigment, u_water, 0.12 * fbm(p * 0.015));
  pigment *= 1.0 - 0.28 * smoothstep(0.03, 0.4, edge);

  vec3 water = u_water * (0.95 + 0.08 * fbm(p * 0.004 + 3.1));
  vec3 color = mix(water, pigment, paint.a);

  color *= 0.88 + 0.12 * dot(normal, light) / light.z;

  // Tank walls: the light comes from the top left, so those walls cast shadow.
  float left = p.x;
  float top = p.y;
  float nearestWall = min(min(left, u_world.x - p.x), min(top, u_world.y - p.y));
  float wallShadow = 0.3 * (1.0 - smoothstep(0.0, 45.0, left))
                   + 0.3 * (1.0 - smoothstep(0.0, 45.0, top))
                   + 0.12 * (1.0 - smoothstep(0.0, 18.0, nearestWall));
  color *= 1.0 - min(wallShadow, 0.6);

  for (int i = 0; i < MAX_FALLERS; i++) {
    if (i >= u_fallerCount) break;
    vec4 faller = u_fallers[i];
    vec2 shadowCentre = faller.xy - light.xy / light.z * faller.z * FALL_HEIGHT;
    float shadowRadius = faller.w * (1.0 + faller.z * 1.5);
    float shadow = 1.0 - smoothstep(shadowRadius * 0.4, shadowRadius * 1.3, distance(p, shadowCentre));
    color *= 1.0 - shadow * (0.35 - 0.2 * faller.z);
  }

  // A brief, bright crown of water thrown up where a drop has just landed.
  for (int i = 0; i < MAX_RIPPLES; i++) {
    if (i >= u_rippleCount) break;
    vec4 ripple = u_ripples[i];
    if (ripple.z > SPLASH_TIME) continue;
    float t = ripple.z / SPLASH_TIME;
    float ringRadius = 4.0 + ripple.w * 9.0 * sqrt(t);
    float ring = 1.0 - smoothstep(0.0, 2.5 + ripple.w, abs(distance(p, ripple.xy) - ringRadius));
    color += 0.8 * ring * (1.0 - t) * (1.0 - t);
  }

  vec3 reflected = reflect(vec3(0.0, 0.0, -1.0), normal);
  color += 0.55 * pow(max(dot(reflected, light), 0.0), 90.0);
  color += 0.035 * (1.0 - smoothstep(0.0, 1.0, distance(v_uv, vec2(0.2, 0.85))));
  color += 0.12 * (1.0 - smoothstep(0.0, 2.5, nearestWall));

  // Drops still in the air, seen from above as small glossy spheres.
  for (int i = 0; i < MAX_FALLERS; i++) {
    if (i >= u_fallerCount) break;
    vec4 faller = u_fallers[i];
    // High up, the drop is closer to the eye and looks bigger.
    float radius = faller.w * (1.0 + faller.z * 1.8);
    vec2 q = (p - faller.xy) / radius;
    float qq = dot(q, q);
    vec3 sphereNormal = vec3(q, sqrt(max(1.0 - qq, 0.0)));
    vec3 body = u_fallerColors[i] * (0.45 + 0.65 * max(dot(sphereNormal, light), 0.0));
    body += 0.6 * pow(max(dot(reflect(vec3(0.0, 0.0, -1.0), sphereNormal), light), 0.0), 30.0);
    float coverage = 1.0 - smoothstep(0.8, 1.0, sqrt(qq));
    color = mix(color, body, coverage);
  }

  gl_FragColor = vec4(color, 1.0);
}
`;
}
