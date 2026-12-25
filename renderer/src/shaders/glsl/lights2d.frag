#version 300 es
precision highp float;
in vec2 vAt;
in vec3 vColor;
out vec4 outColor;
void main() {
  float near = clamp(1.0 - dot(vAt, vAt), 0.0, 1.0);
  outColor = vec4(vColor * near * near, 0.0);
}
