#version 300 es
// Sprites that are drawn larger or smaller than they are: as sprite.vert, and each knows its place on its sheet, so that nothing of its neighbours shines in.
layout(std140) uniform SpriteUniforms {
  vec4 virtualSize;
};
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aColor;
layout(location = 3) in uvec4 aRect;
out vec2 vUv;
out vec4 vColor;
flat out ivec4 vRect;
void main() {
  vec2 ndc = vec2(aPos.x / virtualSize.x * 2.0 - 1.0, 1.0 - aPos.y / virtualSize.y * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);
  vUv = aUv;
  vColor = aColor;
  vRect = ivec4(aRect);
}
