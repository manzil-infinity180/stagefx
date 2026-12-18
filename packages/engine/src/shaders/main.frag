#version 300 es
// Main compositor: person layer over the learned plate, dissolves, grades and glitch tools.
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uFrame, uMask, uPlate, uNoise;
uniform vec2 uRes;
uniform float uPlateTop;   // index of the coarsest plate mip
uniform float uTime;
uniform int uVisMode;
uniform float uD, uEdge, uAlpha;
uniform float uDark, uDesat, uGlobalDark, uFlash, uPixel, uSplit, uSlice, uScan, uCloak;
uniform vec4 uTint, uPersonTint, uEdgeGlow, uBurn;

float maskAt(vec2 uv) { return texture(uMask, uv).r; }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
// Unknown (never seen) plate pixels: push-pull fill. The plate is premultiplied by "known", so each
// mip level holds the average of the known pixels around; compositing fine-over-coarse from the 1x1
// level down gives a smooth fill from the nearest known surroundings, with no hard level switches.
vec3 plateAt(vec2 uv) {
  vec4 p = textureLod(uPlate, uv, 0.);
  if (p.a > .995) return p.rgb;
  vec4 top = textureLod(uPlate, uv, uPlateTop);
  vec3 c = top.a > 1e-4 ? top.rgb / top.a : vec3(.5);
  for (int i = 15; i >= 0; i--) {
    float l = float(i);
    if (l >= uPlateTop) continue;
    vec4 q = textureLod(uPlate, uv, l);
    c = q.rgb + c * (1. - q.a);
  }
  return c;
}
float lum(vec3 c) { return dot(c, vec3(.299, .587, .114)); }

void main() {
  vec2 uv = vUv, px = uv * uRes;
  vec3 f = texture(uFrame, uv).rgb;
  float m = maskAt(uv);
  vec3 bg = plateAt(uv);
  if (uCloak > 0.) {
    vec2 w = vec2(vnoise(px * .025 + uTime * 2.5), vnoise(px * .025 - uTime * 2.5 + 9.)) - .5;
    bg = mix(bg, plateAt(uv + w * .035 * uCloak) * 1.07, smoothstep(.2, .8, m) * uCloak);
  }
  vec3 clean = mix(f, bg, m);

  vec2 puv = uv;
  if (uPixel > 1.5) puv = (floor(px / uPixel) + .5) * uPixel / uRes;
  if (uSlice > 0.) {
    float band = floor(px.y / (5. + 20. * hash(vec2(floor(px.y / 30.), 1.))));
    float tt = floor(uTime * 24.);
    if (hash(vec2(band, tt)) < .2 * uSlice) puv.x += (hash(vec2(band, tt + 3.)) - .5) * .12 * uSlice;
  }
  vec2 so = vec2(uSplit / uRes.x, 0.);
  vec3 person = vec3(texture(uFrame, puv + so).r, texture(uFrame, puv).g, texture(uFrame, puv - so).b);
  person = mix(person, vec3(.06, .055, .07), uDark);
  person = mix(person, uPersonTint.rgb * (.35 + lum(person)), uPersonTint.a);

  float n = texture(uNoise, uv).r, vis = 1.;
  if (uVisMode == 1) vis = clamp((n - uD) / uEdge, 0., 1.);
  else if (uVisMode == 2) vis = clamp((uD - n) / uEdge, 0., 1.);
  else if (uVisMode == 3) vis = clamp((px.y - uD) / uEdge + .5, 0., 1.);
  else if (uVisMode == 4) vis = clamp((uD - px.y) / uEdge + .5, 0., 1.);
  vis *= uAlpha;

  float pm = uPixel > 1.5 ? maskAt(puv) : m;
  vec3 col = mix(clean, person, pm * vis);
  if (uBurn.a > 0.) { float b = 1. - clamp(abs(n - uD) / (uEdge * 3.), 0., 1.); col += uBurn.rgb * b * b * m * uBurn.a * 2.; }
  if (uEdgeGlow.a > 0.) {
    vec2 t = 3. / uRes;
    float e = length(vec2(maskAt(uv + vec2(t.x, 0.)) - maskAt(uv - vec2(t.x, 0.)), maskAt(uv + vec2(0., t.y)) - maskAt(uv - vec2(0., t.y))));
    float halo = 0.;
    for (int i = 0; i < 8; i++) { float a = float(i) * .785398; halo += maskAt(uv + vec2(cos(a), sin(a)) * 14. / uRes); }
    halo = halo / 8. * (1. - m);
    col += uEdgeGlow.rgb * (clamp(e * 1.5, 0., 1.) * 1.2 + halo * .9) * uEdgeGlow.a;
  }
  float L = lum(col);
  col = mix(col, vec3(L), uDesat);
  col *= 1. - uGlobalDark;
  col = mix(col, uTint.rgb * lum(col) * 1.5, uTint.a);   // after darkening, so the tint keeps it dark
  if (uScan > 0. && mod(floor(px.y), 3.) < 1.) col *= 1. - .3 * uScan;
  col = mix(col, vec3(1.), uFlash);
  o = vec4(col, 1.);
}
