#version 300 es
precision highp float;
precision highp int;
layout(std140) uniform SpriteUniforms {
  vec4 virtualSize;
};
uniform sampler2D uAtlas;
in vec2 vUv;
in vec4 vColor;
flat in ivec4 vRect;
out vec4 outColor;
vec4 pixel(ivec2 p) {
  vec4 t = texelFetch(uAtlas, clamp(p, vRect.xy, vRect.zw - 1), 0);
  return vec4(t.rgb * t.a, t.a);
}
void main() {
  vec2 p = vUv * vec2(textureSize(uAtlas, 0));
  vec2 w = max(fwidth(p), vec2(1e-5));
  if (virtualSize.z < 0.5) {
    // Hard pixels whose edges are as wide as one pixel of the screen.
    vec2 seam = floor(p + 0.5);
    p = seam + clamp((p - seam) / w, -0.5, 0.5);
  }
  vec2 q = p - 0.5;
  ivec2 i = ivec2(floor(q));
  vec2 f = q - floor(q);
  vec4 t = mix(mix(pixel(i), pixel(i + ivec2(1, 0)), f.x), mix(pixel(i + ivec2(0, 1)), pixel(i + ivec2(1, 1)), f.x), f.y);
  if (t.a <= 0.0) discard;
  outColor = vec4(t.rgb / t.a, t.a) * vColor;
}
