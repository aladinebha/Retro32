#version 300 es
// Retro 3D scene pass (GLSL ES 3.00 port of scene3d.wgsl). GLSL ES has no
// noperspective qualifier, so affine UVs are reconstructed from uv*w and w.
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
layout(std140) uniform Draw {
  mat4 model;
  mat4 normalMat;
  vec4 tint;
  vec4 drawFlags;
};
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aColor;
out vec2 vUvp;
out vec3 vUvw;
out vec4 vColor;
out float vFog;
void main() {
  vec4 world = model * vec4(aPos, 1.0);
  vec4 viewPos = view * world;
  vec4 clip = proj * viewPos;
  vec2 res = style2.yz;
  float snap = style.x;
  if (snap > 0.0 && clip.w > 0.0) {
    vec2 px = (clip.xy / clip.w * 0.5 + 0.5) * res;
    vec2 snapped = floor(px / snap + 0.5) * snap;
    clip.xy = (snapped / res * 2.0 - 1.0) * clip.w;
  }
  vec3 light = vec3(1.0);
  if (ambient.w > 0.5 && drawFlags.x < 0.5) {
    vec3 n = normalize((normalMat * vec4(aNormal, 0.0)).xyz);
    light = ambient.rgb + lightColor.rgb * max(dot(n, lightDir.xyz), 0.0);
  }
  vUvp = aUv;
  vUvw = vec3(aUv * clip.w, clip.w);
  vColor = vec4(aColor.rgb * tint.rgb * light, aColor.a * tint.a);
  vFog = fogColor.w > 0.5 ? clamp((-viewPos.z - fogParams.x) / (fogParams.y - fogParams.x), 0.0, 1.0) : 0.0;
  // The core emits WebGPU clip space (z in [0, w]); GL expects [-w, w].
  clip.z = clip.z * 2.0 - clip.w;
  gl_Position = clip;
}
