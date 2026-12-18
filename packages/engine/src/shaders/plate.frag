#version 300 es
// Background plate ("empty room") learning. Stored premultiplied with a "known" alpha: rgb*known, known.
// Pixels not covered by the (dilated) person are blended in. Never/barely seen pixels learn at >= 0.3
// per frame (not 1.0: one frame with a missed mask, e.g. dark hair, must not bake the person in).
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uFrame, uMask, uPlate;
uniform vec2 uRes;
uniform float uRate;
void main() {
  vec2 t = 14. * uRes.y / 720. / uRes, u = t * .7071;   // ~14 px at 720p
  float m = texture(uMask, vUv).r;
  m = max(m, max(max(texture(uMask, vUv + vec2(t.x, 0.)).r, texture(uMask, vUv - vec2(t.x, 0.)).r),
                 max(texture(uMask, vUv + vec2(0., t.y)).r, texture(uMask, vUv - vec2(0., t.y)).r)));
  m = max(m, max(max(texture(uMask, vUv + u).r, texture(uMask, vUv - u).r),
                 max(texture(uMask, vUv + vec2(u.x, -u.y)).r, texture(uMask, vUv + vec2(-u.x, u.y)).r)));
  vec4 prev = textureLod(uPlate, vUv, 0.);
  float k = step(m, .06) * (prev.a < .9 ? max(uRate, .3) : uRate);
  o = mix(prev, vec4(texture(uFrame, vUv).rgb, 1.), k);
}
