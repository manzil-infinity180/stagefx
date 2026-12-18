#version 300 es
// Full-screen quad. uFlip=1 only for the final pass to the canvas (pitfall 8):
// uploaded images and render-to-texture targets keep row 0 at the top.
in vec2 aPos;
out vec2 vUv;
uniform float uFlip;
void main() {
  vUv = vec2(aPos.x * .5 + .5, uFlip > .5 ? .5 - aPos.y * .5 : aPos.y * .5 + .5);
  gl_Position = vec4(aPos, 0., 1.);
}
