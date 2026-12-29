#version 300 es
// A picture is shown larger along its edges and not across them: the same as `enlarged` in composite.wgsl, where it is explained.
precision highp float;
uniform highp sampler2D uSrc;
in vec2 vUv;
out vec4 outColor;
ivec2 size;
ivec2 first;
// Counted from the top left, as WebGPU does.
float green(int x, int y) {
  ivec2 at = clamp(first + ivec2(x, y), ivec2(0), size - 1);
  return texelFetch(uSrc, ivec2(at.x, size.y - 1 - at.y), 0).g;
}
vec4 counted(vec4 far, float lobe) {
  vec4 d = min(far, vec4(1.0 / lobe));
  vec4 wave = 0.4 * d - 1.0;
  vec4 window = lobe * d - 1.0;
  return (1.5625 * wave * wave - 0.5625) * window * window;
}
void main() {
  vec4 own = textureLod(uSrc, vUv, 0.0);
  size = textureSize(uSrc, 0);
  vec2 p = vec2(vUv.x, 1.0 - vUv.y) * vec2(size) - 0.5;
  first = ivec2(floor(p));
  vec2 f = p - floor(p);
  vec4 middle = vec4(green(0, 0), green(1, 0), green(0, 1), green(1, 1));
  float low = min(min(middle.x, middle.y), min(middle.z, middle.w));
  float high = max(max(middle.x, middle.y), max(middle.z, middle.w));
  if (high - low < 0.025) {
    outColor = own;
    return;
  }
  // Those of the first row, of the one that is above it, and so on: a, b, c, d.
  vec2 a = vec2(green(0, -1), green(1, -1));
  vec4 b = vec4(green(-1, 0), middle.xy, green(2, 0));
  vec4 c = vec4(green(-1, 1), middle.zw, green(2, 1));
  vec2 d = vec2(green(0, 2), green(1, 2));
  vec4 much = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
  vec2 slope = vec2(dot(vec4(b.zw, c.zw) - vec4(b.xy, c.xy), much), dot(vec4(c.yz, d) - vec4(a, b.yz), much));
  float steep = dot(slope, slope);
  vec2 way = steep < 1e-5 ? vec2(1.0, 0.0) : slope * inversesqrt(steep);
  float edge = 0.5 * min(steep / ((high - low) * (high - low)), 2.0);
  float sure = edge * edge;
  vec2 reach = vec2(1.0 + (1.0 / max(abs(way.x), abs(way.y)) - 1.0) * sure, 1.0 - 0.5 * sure);
  float lobe = 0.5 - 0.29 * sure;
  vec2 ww = way * way;
  vec2 rr = reach * reach;
  vec4 x = vec4(-1.0, 0.0, 1.0, 2.0) - f.x;
  vec4 y = vec4(-1.0, 0.0, 1.0, 2.0) - f.y;
  vec4 column = x * x * dot(ww, rr);
  vec4 row = y * y * dot(ww.yx, rr);
  vec4 both = y * (2.0 * way.x * way.y * (rr.x - rr.y));
  vec4 outer = counted(vec4(column.yz + row.x + x.yz * both.x, column.yz + row.w + x.yz * both.w), lobe);
  vec4 upper = counted(column + row.y + x * both.y, lobe);
  vec4 lower = counted(column + row.z + x * both.z, lobe);
  float sum = dot(outer, vec4(a, d)) + dot(upper, b) + dot(lower, c);
  outColor = vec4(own.rgb + (clamp(sum / dot(outer + upper + lower, vec4(1.0)), low, high) - own.g), 1.0);
}
