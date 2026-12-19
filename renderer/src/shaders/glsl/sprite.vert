#version 300 es
// 2D sprite pass: vertices arrive in virtual pixels (y down).
layout(std140) uniform SpriteUniforms {
  vec4 virtualSize;
};
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aColor;
out vec2 vUv;
out vec4 vColor;
void main() {
  vec2 ndc = vec2(aPos.x / virtualSize.x * 2.0 - 1.0, 1.0 - aPos.y / virtualSize.y * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);
  vUv = aUv;
  vColor = aColor;
}
