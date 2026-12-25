#version 300 es
precision highp float;
precision highp int;
layout(std140) uniform Finish {
  vec4 amounts;  // glow, vignette, grain, fade
  vec4 colors;   // palette: how many, how they are found, dither; seed
  vec4 fadeTo;
  vec4 size;     // width, height, pixels in a grain, bars
  vec4 palette[32];
};
uniform sampler2D uSrc;
uniform sampler2D uGlow;
in vec2 vUv;
out vec4 outColor;

float bayer4(ivec2 p) {
  int i = (p.y & 3) * 4 + (p.x & 3);
  float m[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (m[i] + 0.5) / 16.0;
}

float noise(uvec3 p) {
  uint h = p.x * 374761393u + p.y * 668265263u + p.z * 2246822519u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  h = (h ^ (h >> 16u)) * 2654435769u;
  return float(h >> 16u) / 65535.0;
}

void main() {
  vec3 c = texture(uSrc, vUv).rgb;
  // Counted from the top left corner, as WebGPU does.
  ivec2 cell = ivec2(int(gl_FragCoord.x), int(size.y) - 1 - int(gl_FragCoord.y)) / int(size.z);
  if (amounts.x > 0.0) c = 1.0 - (1.0 - c) * (1.0 - clamp(texture(uGlow, vUv).rgb * amounts.x, 0.0, 1.0));
  if (amounts.y > 0.0) c *= 1.0 - amounts.y * smoothstep(0.35, 1.0, length(vUv * 2.0 - 1.0) * 0.7071);
  if (size.w > 0.0 && abs(vUv.y - 0.5) > 0.5 - 0.5 * size.w) c = vec3(0.0);
  if (amounts.z > 0.0) c += (noise(uvec3(uvec2(cell), uint(colors.w))) - 0.5) * amounts.z * 0.4;
  c = clamp(mix(clamp(c, 0.0, 1.0), fadeTo.rgb, amounts.w), 0.0, 1.0);
  int count = int(colors.x);
  if (count > 0) {
    float d = (bayer4(cell) - 0.5) * colors.z;
    float steps = float(count - 1);
    if (colors.y < 1.5) {
      float light = dot(c, vec3(0.299, 0.587, 0.114));
      c = palette[int(clamp(floor(light * steps + 0.5 + d), 0.0, steps))].rgb;
    } else {
      vec3 want = c + d / steps;
      vec3 best = palette[0].rgb;
      float least = 1e9;
      for (int i = 0; i < count; i++) {
        vec3 off = (palette[i].rgb - want) * vec3(0.55, 0.77, 0.34);
        float far = dot(off, off);
        if (far < least - 1e-6) {
          least = far;
          best = palette[i].rgb;
        }
      }
      c = best;
    }
  }
  outColor = vec4(c, 1.0);
}
