// Retro 3D scene pass (GLSL ES 3.00 port of scene3d.wgsl). GLSL ES has no
// noperspective qualifier, so affine UVs are reconstructed from uv*w and w.
// SHADOW: the picture that the sun takes. FIRST: what is nearest in each pixel, before anything is coloured; a corner has to land where it lands later.
invariant gl_Position;
// Things that are alike are drawn with one order, so many at most (`MOST_IN_RUN`), and each takes 256 bytes.
struct Draw {
  mat4 model;
  mat4 normalMat;
  vec4 tint;
  vec4 flags;
  vec4 skin;
  uvec4 lamps;
  vec4 unused[4];
};
layout(std140) uniform Draws {
  Draw draws[64];
};
#define draw draws[gl_InstanceID]
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aColor;
#ifdef BENT
layout(location = 4) in uvec4 aBones;
layout(location = 5) in vec4 aWeights;
uniform highp sampler2D uBones;
// The three rows of a bone, one after the other, 256 bones in a line of the picture.
vec4 boneRow(uint bone, int row) {
  int at = int(draw.flags.z) + int(bone);
  return texelFetch(uBones, ivec2((at % 256) * 3 + row, at / 256), 0);
}
vec4 bend(int row) {
  return aWeights.x * boneRow(aBones.x, row) + aWeights.y * boneRow(aBones.y, row) + aWeights.z * boneRow(aBones.z, row) + aWeights.w * boneRow(aBones.w, row);
}
#endif
out vec2 vUvp;
out vec3 vUvw;
out vec4 vColor;
out vec3 vLit;
out vec3 vSun;
out float vFog;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vShadow;
flat out vec2 vLook;
flat out vec4 vSkin;
flat out uvec4 vLamps;
out vec3 vPlace;
// The place on a side of a thing in metres, seen from where the side looks. A block, which reaches from -0.5 to 0.5, begins with a whole picture at a corner.
vec2 metres() {
  vec3 p = (aPos + 0.5) * vec3(length(draw.model[0].xyz), length(draw.model[1].xyz), length(draw.model[2].xyz));
  vec3 n = abs(aNormal);
  if (n.y >= n.x && n.y >= n.z) return vec2(p.x, aNormal.y < 0.0 ? -p.z : p.z);
  if (n.x > n.z) return vec2(aNormal.x < 0.0 ? p.z : -p.z, -p.y);
  return vec2(aNormal.z < 0.0 ? -p.x : p.x, -p.y);
}
// The wind: the foot of a thing stands still, and the higher a part is, the more it moves. Leaves tremble a little on their own.
vec3 blown(vec3 at, float high) {
  float much = draw.skin.w * clamp(high, 0.0, 12.0) * 0.02;
  float t = wet2.z;
  float slow = sin(t * 1.1 + at.x * 0.13 + at.z * 0.17) + 0.5 * sin(t * 2.3 + at.z * 0.31);
  float quick = sin(t * 5.3 + at.x * 3.1 + at.y * 2.3 + at.z * 2.7) * 0.35;
  return at + vec3(slow + quick, quick * 0.4, slow * 0.6 - quick) * much;
}
void main() {
#ifdef BENT
  vec4 r0 = bend(0), r1 = bend(1), r2 = bend(2);
  vec4 at = vec4(aPos, 1.0);
  vec4 world = vec4(dot(r0, at), dot(r1, at), dot(r2, at), 1.0);
#else
  vec4 world = draw.model * vec4(aPos, 1.0);
  if (draw.skin.w > 0.0 && (int(draw.flags.x) & 8) == 0) world.xyz = blown(world.xyz, aPos.y * length(draw.model[1].xyz));
#endif
  vec2 uv = draw.flags.y > 0.0 ? metres() * draw.flags.y : aUv;
  vUvp = uv;
  vColor = vec4(aColor.rgb * draw.tint.rgb, aColor.a * draw.tint.a);
#ifdef SHADOW
  vec4 seen = shadowMat * world;
  gl_Position = vec4(seen.xy, seen.z * 2.0 - seen.w, seen.w);
#else
  vec4 viewPos = view * world;
  vec4 clip = proj * viewPos;
  vec2 res = style2.yz;
  float snap = style.x;
  if (snap > 0.0 && clip.w > 0.0) {
    vec2 px = (clip.xy / clip.w * 0.5 + 0.5) * res;
    vec2 snapped = floor(px / snap + 0.5) * snap;
    clip.xy = (snapped / res * 2.0 - 1.0) * clip.w;
  }
  // The core emits WebGPU clip space (z in [0, w]); GL expects [-w, w].
  gl_Position = vec4(clip.xy, clip.z * 2.0 - clip.w, clip.w);
  vUvw = vec3(uv * clip.w, clip.w);
#ifndef FIRST
  vWorld = world.xyz;
  vLit = vColor.rgb;
  vSun = vec3(0.0);
  vShadow = vec3(0.0);
#ifdef BENT
  vec3 n = normalize(vec3(dot(r0.xyz, aNormal), dot(r1.xyz, aNormal), dot(r2.xyz, aNormal)));
#else
  vec3 n = normalize((draw.normalMat * vec4(aNormal, 0.0)).xyz);
#endif
  vNormal = n;
  int kind = int(draw.flags.x);
  vSkin = vec4(draw.skin.xyz, (kind & 8) != 0 ? draw.skin.w : 0.0);
  vLamps = draw.lamps;
  vPlace = aPos * vec3(length(draw.model[0].xyz), length(draw.model[1].xyz), length(draw.model[2].xyz));
  bool window = (kind & 2) != 0;
  bool lit = ambient.w > 0.5 && (kind & 1) == 0;
  vLook = vec2((lit ? 1.0 : 0.0) + (window ? 2.0 : 0.0) + ((kind & 16) != 0 ? 4.0 : 0.0), draw.flags.w);
  if (lit) {
    if (style2.w < 0.5) {
      vec3 none;
      vLit = vColor.rgb * (shade(n) + lampsOn(world.xyz, n, n, 1.0, n, false, draw.lamps.xyz, none));
      vSun = vColor.rgb * lightColor.rgb * max(dot(n, lightDir.xyz), 0.0);
    }
    if (shadow.x > 0.0) vShadow = (shadowMat * vec4(world.xyz + n * shadow.w, 1.0)).xyz;
  }
  vFog = fogColor.w > 0.5 && (kind & 4) == 0 ? (-viewPos.z - fogParams.x) / (fogParams.y - fogParams.x) : 0.0;
#endif
#endif
}
