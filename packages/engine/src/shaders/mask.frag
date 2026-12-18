#version 300 es
// Person mask post-processing (ML resolution): pick the confidence channel, light blur,
// remap clamp((m-0.25)/0.5), temporal EMA with the previous processed mask.
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uRaw, uPrev;
uniform int uMaskCh;      // 0 = red, 1 = alpha (depends on the MediaPipe build, detected at runtime)
uniform vec2 uTexel;      // 1 / ML resolution
uniform float uEma;       // weight of the previous mask (0 = none)
float raw(vec2 uv) { vec4 t = texture(uRaw, uv); return uMaskCh == 1 ? t.a : t.r; }
void main() {
  vec2 d = uTexel * 1.5;
  float m = raw(vUv) * .4 + (raw(vUv + vec2(d.x, 0.)) + raw(vUv - vec2(d.x, 0.)) + raw(vUv + vec2(0., d.y)) + raw(vUv - vec2(0., d.y))) * .15;
  m = clamp((m - .25) / .5, 0., 1.);
  float prev = texture(uPrev, vUv).r;
  o = vec4(mix(m, prev, uEma), 0., 0., 1.);
}
