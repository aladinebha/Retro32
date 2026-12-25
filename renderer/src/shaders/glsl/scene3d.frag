uniform sampler2D uTex;
in vec2 vUvp;
in vec4 vColor;
#ifdef SHADOW
void main() {
  if (texture(uTex, vUvp).a * vColor.a < 0.5) discard;
}
#else
uniform highp sampler2DShadow uShadow;
in vec3 vUvw;
in vec3 vLit;
in vec3 vSun;
in float vFog;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vShadow;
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

void main() {
  vec2 uvAffine = vUvw.xy / vUvw.z;
  vec2 uv = mix(vUvp, uvAffine, style.y);
  vec4 t = texture(uTex, uv);
  float a = t.a * vColor.a;
  if (a < 0.5) discard;
  vec3 lit = vLit + vSun * sunHere();
  if (style2.w > 0.5 && dot(vNormal, vNormal) > 0.0) {
    vec3 n = normalize(vNormal);
    float sun = max(dot(n, lightDir.xyz), 0.0);
    lit = vColor.rgb * (ambient.rgb + lampLight(vWorld, n) + lightColor.rgb * sun * sunHere());
  }
  vec3 c = mix(t.rgb * lit, fogColor.rgb, clamp(vFog, 0.0, 1.0));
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
#endif
