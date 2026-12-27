uniform sampler2D uTex;
in vec2 vUvp;
in vec4 vColor;
#ifdef SHADOW
void main() {
  if (texture(uTex, vUvp).a * vColor.a < 0.5) discard;
}
#else
uniform highp sampler2DShadow uShadow;
uniform sampler2D uGlow;
uniform sampler2D uMirror;
uniform sampler2D uBeyond;
in vec3 vUvw;
in vec3 vLit;
in vec3 vSun;
in float vFog;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vShadow;
// 1 it is lit, 2 it is a window; and how strongly it shines by itself.
flat in vec2 vLook;
out vec4 outColor;

float bayer4(ivec2 p) {
  int i = (p.y & 3) * 4 + (p.x & 3);
  float m[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (m[i] + 0.5) / 16.0;
}

// How much of the sun arrives here: 1 all of it. Outside of the picture that the sun has taken there is no shadow, and it fades towards its edge.
float sunHere() {
  if (shadow.x < 0.5) return 1.0;
  vec3 at = vec3(vShadow.xy * 0.5 + 0.5, vShadow.z - shadow2.x);
  vec2 edge = abs(vShadow.xy);
  float far = max(edge.x, edge.y);
  if (far >= 1.0 || at.z >= 1.0) return 1.0;
  float free = 0.0;
  if (shadow.z > 0.5) {
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) free += texture(uShadow, vec3(at.xy + vec2(float(x), float(y)) * shadow2.y, at.z));
    free /= 9.0;
  } else {
    free = step(0.5, texture(uShadow, at));
  }
  return 1.0 - (1.0 - free) * shadow.y * (1.0 - smoothstep(0.8, 1.0, far));
}

// The pixel, counted from the top left as WebGPU does, so that both backends have the same patterns.
ivec2 pixel() {
  return ivec2(int(gl_FragCoord.x), int(style2.z) - 1 - int(gl_FragCoord.y));
}

float scatter(ivec2 p) {
  uint h = uint(p.x) * 374761393u + uint(p.y) * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return float((h ^ (h >> 16)) & 0xffffu) / 65535.0;
}

float hills(vec2 p) {
  vec2 whole = floor(p);
  vec2 f = p - whole;
  f = f * f * (3.0 - 2.0 * f);
  ivec2 c = ivec2(whole);
  float a = mix(scatter(c), scatter(c + ivec2(1, 0)), f.x);
  float b = mix(scatter(c + ivec2(0, 1)), scatter(c + ivec2(1, 1)), f.x);
  return mix(a, b, f.y);
}

// What a wet ground looks like: darker, and it shows what stands on it. In puddles clearly, on the stones between them drawn out to streaks.
vec3 wetted(vec3 c, vec3 t, float solid) {
  bool window = vLook.x > 1.5;
  if (wet2.y > 0.5) return c;
  if (!window && (wet.y <= 0.0 || vNormal.y < 0.9 * length(vNormal) || abs(vWorld.y - wet.x) > 0.3)) return c;
  vec2 p = vWorld.xz;
  float pool = window ? 1.0 : smoothstep(0.0, 0.07, wet.z - hills(p * 0.45) * 0.65 - hills(p * 1.7) * 0.35);
  float through = window ? smoothstep(0.5, 1.0, solid) * wet2.w : 0.0;
  float strength = window ? 1.0 : wet.y;
  vec3 to = eye.xyz - vWorld;
  float far = max(length(to), 0.01);
  float slant = 1.0 - clamp(to.y / far, 0.0, 1.0);
  float shine = 0.35 + 0.65 * slant * slant * slant;
  vec2 moved = vec2(hills(p * 3.0 + vec2(0.7, 0.4) * wet2.z), hills(p * 3.0 + vec2(17.0, 5.0) - vec2(0.3, 0.6) * wet2.z)) - 0.5;
  vec2 at = gl_FragCoord.xy / style2.yz + moved * wet2.x * 0.25 / max(far, 2.0);
  float spread = wet.w * (1.0 - pool) * 0.16;
  float jitter = bayer4(pixel()) - 0.5;
  vec4 seen = vec4(0.0);
  float sum = 0.0;
  for (int i = -6; i <= 6; i++) {
    float k = (float(i) + jitter) / 6.0;
    float much = 1.0 - abs(k) * 0.85;
    vec4 m = textureLod(uMirror, at + vec2(0.0, k * spread), 0.0);
    float bright = max(m.r, max(m.g, m.b));
    seen += vec4(m.rgb * (1.0 + 1.5 * bright * bright * (1.0 - pool)), m.a) * much;
    sum += much;
  }
  seen = mix(seen / sum, textureLod(uBeyond, at, 0.0), through);
  float stones = mix(0.45, 1.0, smoothstep(0.05, 0.4, dot(t, vec3(0.3, 0.6, 0.1))));
  float amount = strength * shine * mix(stones * 0.7, 1.0, pool);
  amount = mix(amount, max(amount, 0.9), through);
  float dark = 1.0 - strength * mix(0.35, 0.6, pool);
  return c * dark * (1.0 - amount * seen.a) + seen.rgb * amount;
}

void main() {
  // A mirrored picture has only what stands above the ground.
  if (wet2.y > 0.5 && vWorld.y < wet.x + 0.02) discard;
  vec2 uvAffine = vUvw.xy / vUvw.z;
  vec2 uv = mix(vUvp, uvAffine, style.y);
  vec4 t = texture(uTex, uv);
  float a = t.a * vColor.a;
  if (a < 0.5) discard;
  vec3 lit = vLit + vSun * sunHere();
  if (style2.w > 0.5 && mod(vLook.x, 2.0) > 0.5) {
    vec3 n = normalize(vNormal);
    float sun = max(dot(n, lightDir.xyz), 0.0);
    lit = vColor.rgb * (ambient.rgb + lampLight(vWorld, n) + lightColor.rgb * sun * sunHere());
  }
  vec3 c = wetted(t.rgb * lit, t.rgb, a) + texture(uGlow, uv).rgb * vLook.y;
  c = mix(c, fogColor.rgb, clamp(vFog, 0.0, 1.0));
  float bits = style.z;
  if (bits > 0.5) {
    float levels = exp2(bits) - 1.0;
    float d = 0.0;
    if (style.w > 0.5) {
      d = (bayer4(pixel()) - 0.5) * style2.x;
    }
    c = clamp(floor(clamp(c, 0.0, 1.0) * levels + 0.5 + d) / levels, 0.0, 1.0);
  }
  outColor = vec4(c, 1.0);
}
#endif
