#version 300 es
// A picture is shown larger along its edges and not across them: the same as `enlarged` in composite.wgsl, where it is explained.
precision highp float;
uniform highp sampler2D uSrc;
in vec2 vUv;
out vec4 outColor;
float light(vec3 c) {
  return c.g + 0.5 * (c.r + c.b);
}
ivec2 size;
ivec2 first;
// Counted from the top left, as WebGPU does.
vec3 taken(int x, int y) {
  ivec2 at = clamp(first + ivec2(x, y), ivec2(0), size - 1);
  return texelFetch(uSrc, ivec2(at.x, size.y - 1 - at.y), 0).rgb;
}
vec3 told(float up, float left, float here, float right, float down) {
  vec2 way = vec2(right - left, down - up);
  vec2 most = vec2(max(abs(right - here), abs(here - left)), max(abs(down - here), abs(here - up)));
  vec2 sure = min(abs(way) / max(most, vec2(1e-5)), vec2(1.0));
  return vec3(way, dot(sure, sure));
}
vec4 mixed(vec2 off, vec2 way, vec2 reach, float lobe, vec3 colour) {
  vec2 v = vec2(dot(off, way), dot(off, vec2(-way.y, way.x))) * reach;
  float far = min(dot(v, v), 1.0 / lobe);
  float wave = 0.4 * far - 1.0;
  float window = lobe * far - 1.0;
  return vec4(colour, 1.0) * ((1.5625 * wave * wave - 0.5625) * window * window);
}
void main() {
  size = textureSize(uSrc, 0);
  vec2 p = vec2(vUv.x, 1.0 - vUv.y) * vec2(size) - 0.5;
  first = ivec2(floor(p));
  vec2 f = p - floor(p);
  vec3 c00 = taken(0, 0), c10 = taken(1, 0), c01 = taken(0, 1), c11 = taken(1, 1);
  float l00 = light(c00), l10 = light(c10), l01 = light(c01), l11 = light(c11);
  if (max(max(l00, l10), max(l01, l11)) - min(min(l00, l10), min(l01, l11)) < 0.05) {
    outColor = vec4(mix(mix(c00, c10, f.x), mix(c01, c11, f.x), f.y), 1.0);
    return;
  }
  vec3 a0 = taken(0, -1), a1 = taken(1, -1), b0 = taken(-1, 0), b3 = taken(2, 0);
  vec3 c0 = taken(-1, 1), c3 = taken(2, 1), d0 = taken(0, 2), d1 = taken(1, 2);
  vec3 edge = told(light(a0), light(b0), l00, l10, l01) * (1.0 - f.x) * (1.0 - f.y) + told(light(a1), l00, l10, light(b3), l11) * f.x * (1.0 - f.y) +
    told(l00, light(c0), l01, l11, light(d0)) * (1.0 - f.x) * f.y + told(l10, l01, l11, light(c3), light(d1)) * f.x * f.y;
  float steep = length(edge.xy);
  vec2 way = steep < 0.0055 ? vec2(1.0, 0.0) : edge.xy / steep;
  float sure = 0.25 * edge.z * edge.z;
  vec2 reach = vec2(1.0 + (1.0 / max(abs(way.x), abs(way.y)) - 1.0) * sure, 1.0 - 0.5 * sure);
  float lobe = 0.5 - 0.29 * sure;
  vec4 sum = mixed(vec2(0.0, -1.0) - f, way, reach, lobe, a0) + mixed(vec2(1.0, -1.0) - f, way, reach, lobe, a1) +
    mixed(vec2(-1.0, 0.0) - f, way, reach, lobe, b0) + mixed(vec2(0.0, 0.0) - f, way, reach, lobe, c00) +
    mixed(vec2(1.0, 0.0) - f, way, reach, lobe, c10) + mixed(vec2(2.0, 0.0) - f, way, reach, lobe, b3) +
    mixed(vec2(-1.0, 1.0) - f, way, reach, lobe, c0) + mixed(vec2(0.0, 1.0) - f, way, reach, lobe, c01) +
    mixed(vec2(1.0, 1.0) - f, way, reach, lobe, c11) + mixed(vec2(2.0, 1.0) - f, way, reach, lobe, c3) +
    mixed(vec2(0.0, 2.0) - f, way, reach, lobe, d0) + mixed(vec2(1.0, 2.0) - f, way, reach, lobe, d1);
  outColor = vec4(clamp(sum.rgb / sum.a, min(min(c00, c10), min(c01, c11)), max(max(c00, c10), max(c01, c11))), 1.0);
}
