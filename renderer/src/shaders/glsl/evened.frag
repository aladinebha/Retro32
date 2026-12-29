#version 300 es
// Edges are smoothed in what is drawn already: the same as `evened` in composite.wgsl, where it is explained.
precision highp float;
uniform highp sampler2D uSrc;
in vec2 vUv;
out vec4 outColor;
float light(vec3 c) {
  return c.g + 0.5 * (c.r + c.b);
}
float lightAt(vec2 uv) {
  return light(textureLod(uSrc, uv, 0.0).rgb);
}
void main() {
  vec2 px = 1.0 / vec2(textureSize(uSrc, 0));
  vec4 own = textureLod(uSrc, vUv, 0.0);
  float here = light(own.rgb);
  // The first line of a picture is the lowest one here: up is where the place grows.
  float n = lightAt(vUv + vec2(0.0, px.y));
  float s = lightAt(vUv - vec2(0.0, px.y));
  float w = lightAt(vUv - vec2(px.x, 0.0));
  float e = lightAt(vUv + vec2(px.x, 0.0));
  float high = max(here, max(max(n, s), max(w, e)));
  float range = high - min(here, min(min(n, s), min(w, e)));
  if (range < max(0.06, high * 0.125)) {
    outColor = own;
    return;
  }
  float nw = lightAt(vUv + vec2(-px.x, px.y));
  float ne = lightAt(vUv + vec2(px.x, px.y));
  float sw = lightAt(vUv + vec2(-px.x, -px.y));
  float se = lightAt(vUv + vec2(px.x, -px.y));
  float alone = smoothstep(0.0, 1.0, abs((2.0 * (n + s + w + e) + nw + ne + sw + se) / 12.0 - here) / range);
  float lying = abs(nw + sw - 2.0 * w) + 2.0 * abs(n + s - 2.0 * here) + abs(ne + se - 2.0 * e);
  float standing = abs(nw + ne - 2.0 * n) + 2.0 * abs(w + e - 2.0 * here) + abs(sw + se - 2.0 * s);
  bool lies = lying >= standing;
  float before = lies ? n : w;
  float behind = lies ? s : e;
  bool first = abs(before - here) >= abs(behind - here);
  float other = first ? before : behind;
  vec2 across = lies ? vec2(0.0, first ? px.y : -px.y) : vec2(first ? -px.x : px.x, 0.0);
  vec2 along = lies ? vec2(px.x, 0.0) : vec2(0.0, -px.y);
  float middle = 0.5 * (here + other);
  float much = 0.25 * abs(other - here);
  vec2 from = vUv + 0.5 * across;
  float far = 1.0;
  float a = 0.0, b = 0.0, atA = 0.0, atB = 0.0;
  for (int k = 0; k < 6; k++) {
    bool goA = abs(atA) < much, goB = abs(atB) < much;
    if (!goA && !goB) break;
    if (goA) {
      a += far;
      atA = lightAt(from - along * a) - middle;
    }
    if (goB) {
      b += far;
      atB = lightAt(from + along * b) - middle;
    }
    far *= 1.5;
  }
  bool gives = (here < middle) != ((a < b ? atA : atB) < 0.0);
  float by = max(gives ? 0.5 - min(a, b) / max(a + b, 1.0) : 0.0, alone * alone * 0.75);
  outColor = textureLod(uSrc, vUv + across * by, 0.0);
}
