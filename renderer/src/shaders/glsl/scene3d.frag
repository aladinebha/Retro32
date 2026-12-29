// NOTHING: only how far away it is. SHADOW and FIRST: the same for what has parts cut out. CUT, MIRRORED and THROUGH: the colours of what has such parts,
// of a picture upside down, which finds out for itself what is nearest, and of what is seen through.
#ifdef NOTHING
void main() {}
#else
uniform sampler2D uTex;
in vec2 vUvp;
in vec4 vColor;
#ifdef SHADOW
void main() {
  if (texture(uTex, vUvp).a * vColor.a < 0.5) discard;
}
#else
in vec3 vUvw;
#ifdef FIRST
void main() {
  if (texture(uTex, mix(vUvp, vUvw.xy / vUvw.z, style.y)).a * vColor.a < 0.5) discard;
}
#else
uniform highp sampler2DShadow uShadow;
uniform sampler2D uGlow;
uniform sampler2D uMirror;
uniform sampler2D uBeyond;
uniform highp sampler2D uFar;
uniform sampler2D uDetail;
in vec3 vLit;
in vec3 vSun;
in float vFog;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vShadow;
// 1 it is lit, 2 it is a window, 4 it is added; and how strongly it shines by itself.
flat in vec2 vLook;
// Relief, gloss, metal, and how bright the edge is; the wind has done its part.
flat in vec4 vSkin;
// The lamps that reach it, and the fine picture laid over its texture: 256 x (how often in 4096 metres) + how much of it.
flat in uvec4 vLamps;
// Where it is on the thing itself, in metres: a fine picture stays where it is when the thing moves.
in vec3 vPlace;
out vec4 outColor;

// Where a picture is on a surface, and how that changes to the right and down.
struct Laid {
  vec2 uv;
  vec2 ux;
  vec2 uy;
};

struct Texel {
  Laid at;
  vec4 colour;
  float height; // how bright the texture is there, before anything is laid over it
  vec3 px;
  vec3 py;
  Laid fine;
  float much;   // how much is seen of the fine picture that is laid over the texture
  float ridge;  // how bright that one is there
};

// How bright a colour is.
float brightness(vec3 c) {
  return dot(c, vec3(0.3, 0.59, 0.11));
}

float bayer4(ivec2 p) {
  int i = (p.y & 3) * 4 + (p.x & 3);
  float m[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (m[i] + 0.5) / 16.0;
}

// The pixel, counted from the top left as WebGPU does, so that both backends have the same patterns.
ivec2 pixel() {
  return ivec2(int(gl_FragCoord.x), int(style2.z) - 1 - int(gl_FragCoord.y));
}

// A number from 0 to 1 that is another one for each pixel around.
float grain() {
  return fract(52.9829189 * fract(dot(vec2(pixel()), vec2(0.06711056, 0.00583715))));
}

// How much of the sun gets through the air between the eye and here: a few looks at its picture, not at the same places in neighbouring pixels.
float sunBetween(vec3 way, float far) {
  float looks = lightColor.w;
  float reach = min(far, fogParams.z);
  vec3 start = (shadowMat * vec4(eye.xyz, 1.0)).xyz;
  vec3 along = (shadowMat * vec4(way * reach, 0.0)).xyz;
  float first = grain();
  float open = 0.0;
  for (float i = 0.0; i < looks; i += 1.0) {
    vec3 at = start + along * ((i + first) / looks);
    bool inside = max(abs(at.x), abs(at.y)) < 1.0 && at.z < 1.0;
    open += inside ? textureLod(uShadow, vec3(at.xy * 0.5 + 0.5, at.z), 0.0) : 1.0;
  }
  return open / looks;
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
    // Each look is at four places of the picture and between them.
    float near = shadow2.y * 0.85;
    free = (texture(uShadow, vec3(at.xy + vec2(near, near), at.z)) + texture(uShadow, vec3(at.xy + vec2(-near, near), at.z)) + texture(uShadow, vec3(at.xy + vec2(near, -near), at.z)) + texture(uShadow, vec3(at.xy - vec2(near, near), at.z))) * 0.25;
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
  vec4 seen = vec4(0.0);
  if (spread * style2.z < 0.5) {
    seen = textureLod(uMirror, at, 0.0);
  } else {
    float jitter = grain() - 0.5;
    float sum = 0.0;
    for (int i = -3; i <= 3; i++) {
      float k = (float(i) + jitter) / 3.5;
      float much = 1.0 - abs(k) * 0.85;
      vec4 m = textureLod(uMirror, at + vec2(0.0, k * spread), 0.0);
      float bright = max(m.r, max(m.g, m.b));
      seen += vec4(m.rgb * (1.0 + 1.5 * bright * bright * (1.0 - pool)), m.a) * much;
      sum += much;
    }
    seen /= sum;
  }
  if (through > 0.0) seen = mix(seen, textureLod(uBeyond, at, 0.0), through);
  float stones = mix(0.45, 1.0, smoothstep(0.05, 0.4, dot(t, vec3(0.3, 0.6, 0.1))));
  float amount = strength * shine * mix(stones * 0.7, 1.0, pool);
  amount = mix(amount, max(amount, 0.9), through);
  float dark = 1.0 - strength * mix(0.35, 0.6, pool);
  return c * dark * (1.0 - amount * seen.a) + seen.rgb * amount;
}

// The slope of a surface whose picture has dark parts that lie lower. The last ones are how things change to the right and down, and how deep it is.
vec3 rough(sampler2D map, vec3 n, Laid at, float height, vec3 px, vec3 py, float deep) {
  vec2 size = vec2(textureSize(map, 0));
  vec2 ux = at.ux, uy = at.uy;
  vec3 a = cross(py, n);
  vec3 b = cross(n, px);
  float side = dot(px, a) < 0.0 ? -1.0 : 1.0;
  vec3 along = (a * ux.x + b * uy.x) * side;
  vec3 across = (a * ux.y + b * uy.y) * side;
  float longest = max(dot(along, along), dot(across, across));
  if (longest < 1e-20) return n;
  vec2 far = max(vec2(1.0), max(abs(ux), abs(uy)) * size) / size;
  float right = brightness(textureGrad(map, at.uv + vec2(far.x, 0.0), ux, uy).rgb) - height;
  float down = brightness(textureGrad(map, at.uv + vec2(0.0, far.y), ux, uy).rgb) - height;
  return normalize(n - (along * right + across * down) * (deep * 7.0 / sqrt(longest)));
}

// A place on a thing as its side sees it that looks there most. What lies exactly between two sides, as many walls and roofs do, goes to the same one
// at every pixel: `way` is never quite exact.
vec2 sideOf(vec3 p, vec3 way) {
  if (way.y > max(way.x, way.z) * 1.07) return p.xz;
  return way.x > way.z * 1.07 ? vec2(p.z, -p.y) : vec2(p.x, -p.y);
}

// The texture of a surface and the fine picture that is laid over it. That makes the texture brighter and darker by as much as it is brighter and
// darker than its own middle; from far away that is nothing.
Texel texel(vec2 uv, vec4 t) {
  vec3 ox = dFdx(vPlace), oy = dFdy(vPlace);
  Texel o;
  o.at = Laid(uv, dFdx(uv), dFdy(uv));
  o.colour = t;
  o.height = brightness(t.rgb);
  o.px = dFdx(vWorld);
  o.py = dFdy(vWorld);
  o.much = wet2.y > 0.5 ? 0.0 : float(vLamps.w & 255u) / 255.0;
  o.fine = o.at;
  o.ridge = 0.0;
  if (o.much > 0.0) {
    float often = float(vLamps.w >> 8) / 4096.0;
    vec3 way = abs(cross(ox, oy));
    o.fine = Laid(sideOf(vPlace, way) * often, sideOf(ox, way) * often, sideOf(oy, way) * often);
    vec3 fine = textureGrad(uDetail, o.fine.uv, o.fine.ux, o.fine.uy).rgb;
    vec3 middle = textureLod(uDetail, o.fine.uv, 16.0).rgb;
    o.ridge = brightness(fine);
    o.colour.rgb *= mix(vec3(1.0), min(fine / max(middle, vec3(0.04)), vec3(2.0)), o.much);
  }
  return o;
}

// How a surface with depth is turned. A texture that is seen larger than it is made has no depth to tell of, only soft humps; a fine one over it has.
vec3 turnedAs(Texel t, vec3 n) {
  if (t.much <= 0.0) return rough(uTex, n, t.at, t.height, t.px, t.py, vSkin.x);
  vec2 texels = max(abs(t.at.ux), abs(t.at.uy)) * vec2(textureSize(uTex, 0));
  float blurred = clamp(1.0 - 2.0 * max(texels.x, texels.y), 0.0, 1.0);
  vec3 coarse = rough(uTex, n, t.at, t.height, t.px, t.py, vSkin.x * (1.0 - 0.75 * blurred * t.much));
  return rough(uDetail, coarse, t.fine, t.ridge, t.px, t.py, vSkin.x * t.much);
}

// Whether a lamp is seen from a place: a ray goes there step by step through the picture of how far away everything is. What is not in the picture stops nothing.
float lampFree(vec3 at, vec3 lamp, float much) {
  float steps = lightDir.w - 1.0;
  if (steps < 1.0 || much <= 0.03 || wet2.y > 0.5) return 1.0;
  vec3 n = normalize(vNormal);
  vec3 start = at + (dot(n, eye.xyz - at) < 0.0 ? -n : n) * (0.03 + length(eye.xyz - at) * 0.006);
  vec3 to = lamp - start;
  float far = length(to);
  // What holds the lamp does not stand in its light.
  float reach = min(far - 0.6, 9.0);
  if (reach <= 0.1) return 1.0;
  vec4 first = proj * (view * vec4(start, 1.0));
  vec4 along = proj * (view * vec4(to / far, 0.0));
  // Along a wall that is seen from the side, one point of the picture is many centimetres deep.
  float turned = abs(dot(n, normalize(eye.xyz - at)));
  float least = (0.02 + first.w * 0.004) / clamp(turned * 2.0, 0.2, 1.0);
  float begin = grain();
  for (float i = 0.0; i < steps; i += 1.0) {
    float k = (i + begin) / steps;
    vec4 on = first + along * (reach * k * (0.35 + 0.65 * k));
    vec2 uv = on.xy / on.w * 0.5 + 0.5;
    if (on.w <= 0.05 || min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) >= 1.0) return 1.0;
    float gap = on.w - proj[3].z / (texelFetch(uFar, ivec2(uv * style2.yz), 0).r + proj[2].z);
    // Nobody knows how thick a thing is; about as thick as somebody who stands there.
    if (gap > least && gap < 0.7) return smoothstep(0.75, 1.0, k);
  }
  return 1.0;
}

// How much of the light from all around reaches a place. What stands close to it takes some away: it is looked for in a picture of how far away everything is.
float openHere(vec3 n) {
  if (lightDir.w < 0.5) return 1.0;
  vec3 here = (view * vec4(vWorld, 1.0)).xyz;
  vec3 up = (view * vec4(n, 0.0)).xyz;
  float far = -here.z;
  float reach = clamp(far * 0.06, 0.5, 5.0);
  // Less than this is the surface itself, whose pixels are not looked at where they are.
  float least = 0.01 + far * 0.002;
  float turn = 6.2832 * grain();
  vec3 a = normalize(abs(up.y) < 0.9 ? cross(up, vec3(0.0, 1.0, 0.0)) : cross(up, vec3(1.0, 0.0, 0.0)));
  vec3 b = cross(up, a);
  vec2 round_ = vec2(cos(turn), sin(turn));
  float closed = 0.0;
  for (int i = 0; i < 8; i++) {
    float k = (float(i) + 0.5) / 8.0;
    vec3 to = (a * round_.x + b * round_.y) * sqrt(k) + up * sqrt(1.0 - k);
    // The angle between two seeds of a sunflower.
    round_ = vec2(round_.x * -0.737369 - round_.y * 0.675490, round_.x * 0.675490 - round_.y * 0.737369);
    vec4 at = proj * vec4(here + to * reach * (0.2 + 0.8 * fract(k * 7.0 + 0.3)), 1.0);
    vec2 uv = at.xy / at.w * 0.5 + 0.5;
    if (at.w <= 0.0 || min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) >= 1.0) continue;
    float gap = at.w - proj[3].z / (texelFetch(uFar, ivec2(uv * style2.yz), 0).r + proj[2].z);
    closed += smoothstep(least, least * 3.0, gap) * (1.0 - smoothstep(reach, reach * 2.0, gap));
  }
  return 1.0 - closed / 8.0;
}

// All the light on a surface with depth and gloss: what it scatters in its own colour, and what it throws back.
vec3 surface(vec3 own, vec3 n, vec3 v, float bright, float sunny, float open) {
  float wetness = wet.y * 0.3 * clamp(n.y * 0.5 + 0.7, 0.0, 1.0);
  float gloss = clamp(vSkin.y * mix(0.7, 1.1, bright) + (vSkin.y > 0.0 ? wetness : 0.0), 0.0, 0.92);
  float dull = 1.0 - gloss;
  vec3 back = mix(vec3(0.04), own, vSkin.z);
  vec3 soft = own * (1.0 - vSkin.z * 0.85);
  vec3 shiny;
  vec3 scattered = lampsOn(vWorld, n, v, dull, back, gloss > 0.0, vLamps.xyz, shiny);
  vec3 sum = soft * (shade(n) * open + scattered * (0.4 + 0.6 * open)) + shiny;
  if (sunny > 0.0) sum += lightColor.rgb * sunny * (soft * max(dot(n, lightDir.xyz), 0.0) + (gloss > 0.0 ? spark(n, v, lightDir.xyz, dull, back) : vec3(0.0)));
  if (gloss <= 0.0) return sum;
  // The sky and the ground in it, more of them where it is seen aslant.
  float edge = 1.0 - max(dot(n, v), 0.0);
  return sum + shade(reflect(-v, n)) * (back + (max(vec3(gloss), back) - back) * (edge * edge * edge * edge * edge)) * gloss * bright * 1.6 * open;
}

// A thin light along the edge of a figure, as if something shone behind it: more of it where it looks up.
vec3 rim(vec3 n, vec3 v) {
  float aslant = 1.0 - max(dot(n, v), 0.0);
  return (ambient.rgb * 2.0 + 0.12) * (aslant * aslant * aslant * vSkin.w * (0.45 + 0.55 * clamp(n.y + 0.5, 0.0, 1.0)));
}

// How wide the angle is that has the cosine `c`, to within a ten-thousandth.
float angle(float c) {
  float x = min(abs(c), 1.0);
  float a = sqrt(1.0 - x) * (1.5707288 + x * (-0.2121144 + x * (0.074261 - x * 0.0187293)));
  return c >= 0.0 ? a : 3.1415927 - a;
}

// What the air shows of the light between the eye and here: lamps with a glow around them, and a brighter side towards the sun.
vec3 air() {
  vec3 to = vWorld - eye.xyz;
  float far = length(to);
  vec3 way = to / max(far, 1e-4);
  float sunny = max(dot(way, lightDir.xyz), 0.0);
  float more = sunny * sunny * sunny;
  vec3 sum = lightColor.rgb * (more * more * (1.0 - exp(-far * 0.008)) * 0.6);
  if (fogParams.w > 0.5 && shadow.x > 0.5) {
    float open = sunBetween(way, far);
    float side = 0.12 + 0.88 * more;
    sum = sum * mix(0.35, 1.0, open) + lightColor.rgb * open * side * (1.0 - exp(-min(far, fogParams.z) * 0.022)) * 0.55;
  }
  int count = int(shadow2.z);
  for (int i = 0; i < count; i++) {
    vec4 place = lamps[i * 3];
    vec3 l = place.xyz - eye.xyz;
    float along = dot(l, way);
    float aside = max(dot(l, l) - along * along, 0.0) + 0.04;
    float near = 1.0 - aside / (place.w * place.w);
    // Most lamps are nowhere near the line from the eye to here.
    if (near <= 0.0) continue;
    // The light that is scattered on the way is as much as the angle under which the lamp sees that way.
    float beyond = far - along;
    float wide = angle((aside - along * beyond) * inversesqrt((along * along + aside) * (beyond * beyond + aside)));
    sum += lamps[i * 3 + 2].rgb * (near * near * near * wide / (sqrt(aside) + 0.5) * 0.13);
  }
  return sum * shadow2.w;
}

// The colour of a surface with all the light that is on it, before the ground is wet and the air is between.
vec3 litAs(Texel it) {
  vec4 t = it.colour;
  if (style2.w < 0.5 || mod(vLook.x, 2.0) < 0.5) {
    vec3 light = vLit;
    if (max(vSun.r, max(vSun.g, vSun.b)) > 0.0) light += vSun * sunHere();
    return t.rgb * light;
  }
  vec3 own = t.rgb * vColor.rgb;
  vec3 n = normalize(vNormal);
  bool sunny = dot(n, lightDir.xyz) > -0.6 && max(lightColor.r, max(lightColor.g, lightColor.b)) > 0.0;
  float sun = sunny ? sunHere() : 0.0;
  if (vSkin.x + vSkin.y <= 0.0 || wet2.y > 0.5) {
    vec3 none;
    vec3 light = shade(n) + lampsOn(vWorld, n, n, 1.0, n, false, vLamps.xyz, none) + lightColor.rgb * max(dot(n, lightDir.xyz), 0.0) * sun;
    if (vSkin.w <= 0.0 || wet2.y > 0.5) return own * light;
    return own * light + rim(n, normalize(eye.xyz - vWorld));
  }
  vec3 v = normalize(eye.xyz - vWorld);
  if (dot(n, v) < 0.0) n = -n;
  float bright = brightness(t.rgb);
  vec3 plain = n;
  if (vSkin.x > 0.0) n = turnedAs(it, n);
  vec3 lit = surface(own, n, v, bright, sun, openHere(n));
  return vSkin.w > 0.0 ? lit + rim(plain, v) : lit;
}

vec3 few(vec3 c) {
  float bits = style.z;
  if (bits < 0.5) return c;
  float levels = exp2(bits) - 1.0;
  float d = style.w > 0.5 ? (bayer4(pixel()) - 0.5) * style2.x : 0.0;
  return clamp(floor(clamp(c, 0.0, 1.0) * levels + 0.5 + d) / levels, 0.0, 1.0);
}

// How much a surface turns away from the eye: 0 it is seen from the front, 1 at the edge of the thing.
float aslant() {
  return 1.0 - min(abs(dot(normalize(vNormal), normalize(eye.xyz - vWorld))), 1.0);
}

void main() {
  vec2 uv = mix(vUvp, vUvw.xy / vUvw.z, style.y);
  vec3 glow = texture(uGlow, uv).rgb * vLook.y;
  Texel t = texel(uv, texture(uTex, uv));
  float a = t.colour.a * vColor.a;
#ifdef CUT
  // A little less is cut than before, so that both agree about every pixel that is left.
  if (a < 0.49) discard;
#endif
#ifdef MIRRORED
  // A mirrored picture has only what stands above the ground.
  if (a < 0.5 || vWorld.y < wet.x + 0.02) discard;
#endif
  float edge = vSkin.w > 0.0 ? aslant() : 0.0;
  edge *= edge;
  if (vSkin.w > 0.0) glow *= mix(1.0, edge, vSkin.w);
  float fog = clamp(vFog, 0.0, 1.0);
#ifdef THROUGH
  // Glass and water, which are laid over what is behind them, and light that is added to it. They have no part in what is nearest.
  if (wet2.y > 0.5 && vWorld.y < wet.x + 0.02) discard;
  if (vLook.x > 3.5) outColor = vec4(t.colour.rgb * vColor.rgb + glow, a * (vSkin.w > 0.0 ? mix(1.0, edge, vSkin.w) : 1.0) * (1.0 - fog));
  else outColor = vec4(few(mix(litAs(t) + glow, fogColor.rgb, fog)), a + (1.0 - a) * edge * vSkin.w * t.colour.a);
#else
  vec3 c = wetted(litAs(t), t.colour.rgb, a) + glow;
  c = mix(c, fogColor.rgb, fog);
  if (shadow2.w > 0.0 && wet2.y < 0.5) c += air();
  outColor = vec4(few(c), 1.0);
#endif
}
#endif
#endif
#endif
