#version 300 es
precision highp float;
uniform sampler2D uAtlas;
in vec2 vUv;
in vec4 vColor;
out vec4 outColor;
void main() {
  vec4 t = texture(uAtlas, vUv) * vColor;
  if (t.a <= 0.0) discard;
  outColor = t;
}
