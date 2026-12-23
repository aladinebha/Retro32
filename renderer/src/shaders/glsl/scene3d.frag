#version 300 es
precision highp float;
layout(std140) uniform Frame {
  mat4 view;
  mat4 proj;
  vec4 fogColor;
  vec4 fogParams;
  vec4 ambient;
  vec4 lightDir;
  vec4 lightColor;
  vec4 style;
  vec4 style2;
};
uniform sampler2D uTex;
in vec2 vUvp;
in vec3 vUvw;
in vec4 vColor;
in float vFog;
out vec4 outColor;

float bayer4(ivec2 p) {
  int i = (p.y & 3) * 4 + (p.x & 3);
  float m[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (m[i] + 0.5) / 16.0;
}

void main() {
  vec2 uvAffine = vUvw.xy / vUvw.z;
  vec2 uv = mix(vUvp, uvAffine, style.y);
  vec4 t = texture(uTex, uv);
  float a = t.a * vColor.a;
  if (a < 0.5) discard;
  vec3 c = mix(t.rgb * vColor.rgb, fogColor.rgb, clamp(vFog, 0.0, 1.0));
  float bits = style.z;
  if (bits > 0.5) {
    float levels = exp2(bits) - 1.0;
    float d = 0.0;
    if (style.w > 0.5) {
      // Match WebGPU's top-left pixel origin so both backends dither alike.
      ivec2 p = ivec2(int(gl_FragCoord.x), int(style2.z) - 1 - int(gl_FragCoord.y));
      d = (bayer4(p) - 0.5) * style2.x;
    }
    c = clamp(floor(clamp(c, 0.0, 1.0) * levels + 0.5 + d) / levels, 0.0, 1.0);
  }
  outColor = vec4(c, 1.0);
}
