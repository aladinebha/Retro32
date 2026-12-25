#version 300 es
// Lights of a 2D picture, in virtual pixels (y down).
uniform vec2 uSize;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aAt;
layout(location = 2) in vec3 aColor;
out vec2 vAt;
out vec3 vColor;
void main() {
  gl_Position = vec4(aPos.x / uSize.x * 2.0 - 1.0, 1.0 - aPos.y / uSize.y * 2.0, 0.0, 1.0);
  vAt = aAt;
  vColor = aColor;
}
