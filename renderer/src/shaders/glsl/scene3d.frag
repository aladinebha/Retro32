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
uniform highp sampler2D uFar;
in vec3 vUvw;
in vec3 vLit;
in vec3 vSun;
in float vFog;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vShadow;
// 1 it is lit, 2 it is a window; and how strongly it shines by itself.
flat in vec2 vLook;
// Relief, gloss, metal; the wind has done its part.
flat in vec4 vSkin;
out vec4 outColor;

float bayer4(ivec2 p) {
  int i = (p.y & 3) * 4 + (p.x & 3);
  float m[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (m[i] + 0.5) / 16.0;
}

// The pixel, counted from the top left as WebGPU does, so that both backends have the same patterns.
ivec2 pixel() {
  return ivec2(int(gl_FragCoord.x), int(style2.z) - 1 - int(gl_FragCoord.y));
}

// How much of the sun gets through the air between the eye and here: a few looks at its picture, not at the same places in neighbouring pixels.
float sunBetween(vec3 way, float far) {
  float reach = min(far, fogParams.z);
  float open = 0.0;
  float first = fract(52.9829189 * fract(dot(vec2(pixel()), vec2(0.06711056, 0.00583715))));
  for (int i = 0; i < 16; i++) {
    vec4 at = shadowMat * vec4(eye.xyz + way * (reach * (float(i) + first) / 16.0), 1.0);
    bool inside = max(abs(at.x), abs(at.y)) < 1.0 && at.z < 1.0;
    open += inside ? textureLod(uShadow, vec3(at.xy * 0.5 + 0.5, at.z), 0.0) : 1.0;
  }
  return open / 16.0;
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
  float pool = window ? 1.0 : smoothstep(0.0, 0.07, wet.z - hills(p * 0.45) * 0.65 - hills(p * 1.7) * 0.35 - vSkin.x * (dot(t, vec3(0.3, 0.6, 0.1)) - 0.3) * 0.5);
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

// The slope of a surface whose picture has dark parts that lie lower. `size` is that of the texture, the others are how things change to the right and down.
vec3 rough(vec3 n, vec2 uv, float height, vec2 size, vec2 ux, vec2 uy, vec3 px, vec3 py) {
  vec3 a = cross(py, n);
  vec3 b = cross(n, px);
  float side = dot(px, a) < 0.0 ? -1.0 : 1.0;
  vec3 along = (a * ux.x + b * uy.x) * side;
  vec3 across = (a * ux.y + b * uy.y) * side;
  float longest = max(dot(along, along), dot(across, across));
  if (longest < 1e-20) return n;
  vec2 far = max(vec2(1.0), max(abs(ux), abs(uy)) * size) / size;
  float right = dot(textureGrad(uTex, uv + vec2(far.x, 0.0), ux, uy).rgb, vec3(0.3, 0.59, 0.11)) - height;
  float down = dot(textureGrad(uTex, uv + vec2(0.0, far.y), ux, uy).rgb, vec3(0.3, 0.59, 0.11)) - height;
  return normalize(n - (along * right + across * down) * (vSkin.x * 7.0 / sqrt(longest)));
}

// What light from `l` leaves on the surface when it is smooth.
vec3 spark(vec3 n, vec3 v, vec3 l, float dull, vec3 own) {
  vec3 h = normalize(v + l);
  float nl = max(dot(n, l), 0.0);
  float nh = max(dot(n, h), 0.0);
  float a = dull * dull;
  float d = nh * nh * (a * a - 1.0) + 1.0;
  float k = dull * 0.5 + 0.1;
  vec3 f = own + (1.0 - own) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return f * min(a * a / (d * d) * nl / (4.0 * mix(max(dot(n, v), 0.0), 1.0, k) * mix(nl, 1.0, k)), 4.0);
}

// How much of the light from all around reaches a place. What stands close to it takes some away: it is looked for in a picture of how far away everything is.
float openHere(vec3 n) {
  if (lightDir.w < 0.5) return 1.0;
  float far = -(view * vec4(vWorld, 1.0)).z;
  float reach = clamp(far * 0.06, 0.5, 5.0);
  float turn = 6.2832 * fract(52.9829189 * fract(dot(vec2(pixel()), vec2(0.06711056, 0.00583715))));
  vec3 a = normalize(abs(n.y) < 0.9 ? cross(n, vec3(0.0, 1.0, 0.0)) : cross(n, vec3(1.0, 0.0, 0.0)));
  vec3 b = cross(n, a);
  float closed = 0.0;
  for (int i = 0; i < 12; i++) {
    float k = (float(i) + 0.5) / 12.0;
    float w = float(i) * 2.39996 + turn;
    vec3 to = (a * cos(w) + b * sin(w)) * sqrt(k) + n * sqrt(1.0 - k);
    vec4 at = proj * view * vec4(vWorld + to * reach * (0.2 + 0.8 * fract(k * 7.0 + 0.3)), 1.0);
    vec2 uv = at.xy / at.w * 0.5 + 0.5;
    if (at.w <= 0.0 || min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) >= 1.0) continue;
    float gap = at.w - proj[3].z / (texelFetch(uFar, ivec2(uv * style2.yz), 0).r + proj[2].z);
    if (gap > 0.02 + far * 0.004) closed += 1.0 - smoothstep(reach, reach * 2.0, gap);
  }
  return 1.0 - closed / 12.0;
}

// All the light on a surface with depth and gloss: what it scatters in its own colour, and what it throws back.
vec3 surface(vec3 own, vec3 n, float bright, float sunny) {
  vec3 v = normalize(eye.xyz - vWorld);
  float wetness = wet.y * 0.3 * clamp(n.y * 0.5 + 0.7, 0.0, 1.0);
  float gloss = clamp(vSkin.y * mix(0.7, 1.1, bright) + (vSkin.y > 0.0 ? wetness : 0.0), 0.0, 0.92);
  float dull = 1.0 - gloss;
  vec3 back = mix(vec3(0.04), own, vSkin.z);
  vec3 soft = own * (1.0 - vSkin.z * 0.85);
  float open = openHere(n);
  vec3 sum = soft * (shade(n) * open + lampLight(vWorld, n) * (0.4 + 0.6 * open)) + lightColor.rgb * sunny * (soft * max(dot(n, lightDir.xyz), 0.0) + (gloss > 0.0 ? spark(n, v, lightDir.xyz, dull, back) : vec3(0.0)));
  if (gloss <= 0.0) return sum;
  int count = int(shadow2.z);
  for (int i = 0; i < count; i++) {
    vec4 place = lamps[i * 3];
    vec4 cone = lamps[i * 3 + 1];
    vec3 to = place.xyz - vWorld;
    float d = length(to);
    float near = clamp(1.0 - (d * d) / (place.w * place.w), 0.0, 1.0);
    vec3 l = to / max(d, 1e-4);
    float inside = cone.w <= -1.0 ? 1.0 : smoothstep(cone.w, mix(cone.w, 1.0, 0.25), dot(-l, cone.xyz));
    if (near * inside > 0.0) sum += lamps[i * 3 + 2].rgb * near * near * inside * spark(n, v, l, dull, back);
  }
  // The sky and the ground in it, more of them where it is seen aslant.
  float edge = pow(1.0 - max(dot(n, v), 0.0), 5.0);
  return sum + shade(reflect(-v, n)) * (back + (max(vec3(gloss), back) - back) * edge) * gloss * bright * 1.6 * open;
}

// What the air shows of the light between the eye and here: lamps with a glow around them, and a brighter side towards the sun.
vec3 air() {
  vec3 to = vWorld - eye.xyz;
  float far = length(to);
  vec3 way = to / max(far, 1e-4);
  vec3 sum = lightColor.rgb * pow(max(dot(way, lightDir.xyz), 0.0), 6.0) * (1.0 - exp(-far * 0.008)) * 0.6;
  if (fogParams.w > 0.5 && shadow.x > 0.5) {
    float open = sunBetween(way, far);
    float side = 0.12 + 0.88 * pow(max(dot(way, lightDir.xyz), 0.0), 3.0);
    sum = sum * mix(0.35, 1.0, open) + lightColor.rgb * open * side * (1.0 - exp(-min(far, fogParams.z) * 0.022)) * 0.55;
  }
  int count = int(shadow2.z);
  for (int i = 0; i < count; i++) {
    vec4 place = lamps[i * 3];
    vec3 l = place.xyz - eye.xyz;
    float along = dot(l, way);
    float off = sqrt(max(dot(l, l) - along * along, 0.0) + 0.04);
    float near = clamp(1.0 - (off * off) / (place.w * place.w), 0.0, 1.0);
    sum += lamps[i * 3 + 2].rgb * (near * near * near * (atan((far - along) / off) + atan(along / off)) / (off + 0.5) * 0.13);
  }
  return sum * shadow2.w;
}

void main() {
  // A mirrored picture has only what stands above the ground.
  if (wet2.y > 0.5 && vWorld.y < wet.x + 0.02) discard;
  vec2 uvAffine = vUvw.xy / vUvw.z;
  vec2 uv = mix(vUvp, uvAffine, style.y);
  vec4 t = texture(uTex, uv);
  float a = t.a * vColor.a;
  vec2 ux = dFdx(uv), uy = dFdy(uv);
  vec3 px = dFdx(vWorld), py = dFdy(vWorld);
  if (a < 0.5) discard;
  bool worked = false;
  vec3 lit = vLit + vSun * sunHere();
  if (style2.w > 0.5 && mod(vLook.x, 2.0) > 0.5) {
    vec3 n = normalize(vNormal);
    if (vSkin.x + vSkin.y > 0.0 && wet2.y < 0.5) {
      if (dot(n, eye.xyz - vWorld) < 0.0) n = -n;
      float bright = dot(t.rgb, vec3(0.3, 0.59, 0.11));
      if (vSkin.x > 0.0) n = rough(n, uv, bright, vec2(textureSize(uTex, 0)), ux, uy, px, py);
      lit = surface(t.rgb * vColor.rgb, n, bright, sunHere());
      worked = true;
    } else {
      float sun = max(dot(n, lightDir.xyz), 0.0);
      lit = vColor.rgb * (shade(n) + lampLight(vWorld, n) + lightColor.rgb * sun * sunHere());
    }
  }
  vec3 c = wetted(worked ? lit : t.rgb * lit, t.rgb, a) + texture(uGlow, uv).rgb * vLook.y;
  c = mix(c, fogColor.rgb, clamp(vFog, 0.0, 1.0));
  if (shadow2.w > 0.0 && wet2.y < 0.5) c += air();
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
