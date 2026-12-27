// Retro 3D scene pass: vertex snapping, light for each corner or each pixel, shadows,
// affine/perspective texture blend, linear fog, colour quantisation and ordered dithering.
struct Frame {
  view: mat4x4f,
  proj: mat4x4f,
  fogColor: vec4f,
  fogParams: vec4f,
  ambient: vec4f,
  lightDir: vec4f,
  lightColor: vec4f,
  style: vec4f,   // snap, affine, colorBits, ditherMode
  style2: vec4f,  // ditherStrength, targetW, targetH, light for each pixel
  shadow: vec4f,  // on, strength, soft, how far a side is moved towards where it looks
  shadow2: vec4f, // how much nearer it counts, a pixel of the shadow picture, lamps, how much the air shows
  shadowMat: mat4x4f,
  lamps: array<vec4f, 48>,
  wet: vec4f,     // height, strength, puddles, streaks
  wet2: vec4f,    // ripples, whether this is a mirrored picture, seconds, whether the other side has a picture
  eye: vec4f,
  ground: vec4f,
};
struct Draw {
  model: mat4x4f,
  normalMat: mat4x4f,
  tint: vec4f,
  flags: vec4f, // 1 unlit + 2 a window + 4 without fog, repeats of the texture in a metre, first bone, how strongly it shines by itself
  skin: vec4f,  // relief, gloss, metal, how far the wind moves it
};
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var shadowTex: texture_depth_2d;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
@group(0) @binding(3) var mirrorTex: texture_2d<f32>;
@group(0) @binding(4) var beyondTex: texture_2d<f32>;
@group(0) @binding(5) var mirrorSampler: sampler;
@group(0) @binding(6) var farTex: texture_depth_2d;
@group(1) @binding(0) var tex: texture_2d<f32>;
@group(1) @binding(1) var texSampler: sampler;
@group(1) @binding(2) var glowTex: texture_2d<f32>;
@group(2) @binding(0) var<uniform> draw: Draw;
@group(2) @binding(1) var<storage, read> bones: array<mat3x4f>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uvp: vec2f,
  @location(1) uvw: vec3f,
  @location(2) color: vec4f,
  @location(3) fog: f32,
  @location(4) lit: vec3f,
  @location(5) sun: vec3f,
  @location(6) world: vec3f,
  @location(7) normal: vec3f,
  @location(8) shadow: vec3f,
  // 1 it is lit, 2 it is a window; and how strongly it shines by itself.
  @location(9) @interpolate(flat) look: vec2f,
  // Relief, gloss, metal; the wind has done its part.
  @location(10) @interpolate(flat) skin: vec4f,
};

// The light in the shade: the colour of the sky for what looks up, that of the ground for what looks down.
fn shade(n: vec3f) -> vec3f {
  return mix(frame.ground.rgb, frame.ambient.rgb, n.y * 0.5 + 0.5);
}

// What the lamps add: (reach) x (cone) x (how much a side is turned to them).
fn lampLight(at: vec3f, n: vec3f) -> vec3f {
  var sum = vec3f(0.0);
  let count = i32(frame.shadow2.z);
  for (var i = 0; i < count; i++) {
    let place = frame.lamps[i * 3];
    let cone = frame.lamps[i * 3 + 1];
    let to = place.xyz - at;
    let d = length(to);
    let near = clamp(1.0 - (d * d) / (place.w * place.w), 0.0, 1.0);
    let l = to / max(d, 1e-4);
    var inside = 1.0;
    if (cone.w > -1.0) {
      inside = smoothstep(cone.w, mix(cone.w, 1.0, 0.25), dot(-l, cone.xyz));
    }
    sum += frame.lamps[i * 3 + 2].rgb * (near * near * inside * max(dot(n, l), 0.0));
  }
  return sum;
}

// The place on a side of a thing in metres, seen from where the side looks. A block, which reaches from -0.5 to 0.5, begins with a whole picture at a corner.
fn metres(position: vec3f, normal: vec3f) -> vec2f {
  let p = (position + 0.5) * vec3f(length(draw.model[0].xyz), length(draw.model[1].xyz), length(draw.model[2].xyz));
  let n = abs(normal);
  if (n.y >= n.x && n.y >= n.z) {
    return vec2f(p.x, select(p.z, -p.z, normal.y < 0.0));
  }
  if (n.x > n.z) {
    return vec2f(select(-p.z, p.z, normal.x < 0.0), -p.y);
  }
  return vec2f(select(p.x, -p.x, normal.z < 0.0), -p.y);
}

fn laidOn(position: vec3f, normal: vec3f, uv: vec2f) -> vec2f {
  if (draw.flags.y > 0.0) {
    return metres(position, normal) * draw.flags.y;
  }
  return uv;
}

// The rows of what the bones do to a corner, each as much as the corner hangs from it.
fn bend(which: vec4u, weights: vec4f) -> mat3x4f {
  let first = u32(draw.flags.z);
  return bones[first + which.x] * weights.x + bones[first + which.y] * weights.y + bones[first + which.z] * weights.z + bones[first + which.w] * weights.w;
}

// The wind: the foot of a thing stands still, and the higher a part is, the more it moves. Leaves tremble a little on their own.
fn blown(at: vec4f, high: f32) -> vec4f {
  if (draw.skin.w <= 0.0) {
    return at;
  }
  let much = draw.skin.w * clamp(high, 0.0, 12.0) * 0.02;
  let t = frame.wet2.z;
  let slow = sin(t * 1.1 + at.x * 0.13 + at.z * 0.17) + 0.5 * sin(t * 2.3 + at.z * 0.31);
  let quick = sin(t * 5.3 + at.x * 3.1 + at.y * 2.3 + at.z * 2.7) * 0.35;
  return vec4f(at.xyz + vec3f(slow + quick, quick * 0.4, slow * 0.6 - quick) * much, 1.0);
}

@vertex
fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) vcolor: vec4f) -> VsOut {
  return corner(position, normal, uv, vcolor, blown(draw.model * vec4f(position, 1.0), position.y * length(draw.model[1].xyz)), (draw.normalMat * vec4f(normal, 0.0)).xyz);
}

@vertex
fn bentVs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) vcolor: vec4f,
  @location(4) which: vec4u,
  @location(5) weights: vec4f,
) -> VsOut {
  let rows = bend(which, weights);
  return corner(position, normal, uv, vcolor, vec4f(vec4f(position, 1.0) * rows, 1.0), vec4f(normal, 0.0) * rows);
}

fn corner(position: vec3f, normal: vec3f, uv: vec2f, vcolor: vec4f, world: vec4f, facing: vec3f) -> VsOut {
  let viewPos = frame.view * world;
  var clip = frame.proj * viewPos;
  let res = frame.style2.yz;
  let snap = frame.style.x;
  if (snap > 0.0 && clip.w > 0.0) {
    let px = (clip.xy / clip.w * 0.5 + 0.5) * res;
    let snapped = floor(px / snap + 0.5) * snap;
    clip = vec4f((snapped / res * 2.0 - 1.0) * clip.w, clip.z, clip.w);
  }
  var o: VsOut;
  o.color = vec4f(vcolor.rgb * draw.tint.rgb, vcolor.a * draw.tint.a);
  o.world = world.xyz;
  let n = normalize(facing);
  o.normal = n;
  o.skin = draw.skin;
  let kind = u32(draw.flags.x);
  let window = select(0.0, 2.0, (kind & 2u) != 0u);
  let isLit = frame.ambient.w > 0.5 && (kind & 1u) == 0u;
  o.look = vec2f(select(0.0, 1.0, isLit) + window, draw.flags.w);
  o.lit = o.color.rgb;
  o.sun = vec3f(0.0);
  o.shadow = vec3f(0.0);
  if (isLit) {
    if (frame.style2.w < 0.5) {
      o.lit = o.color.rgb * (shade(n) + lampLight(world.xyz, n));
      o.sun = o.color.rgb * frame.lightColor.rgb * max(dot(n, frame.lightDir.xyz), 0.0);
    }
    if (frame.shadow.x > 0.0) {
      o.shadow = (frame.shadowMat * vec4f(world.xyz + n * frame.shadow.w, 1.0)).xyz;
    }
  }
  let laid = laidOn(position, normal, uv);
  o.pos = clip;
  o.uvp = laid;
  o.uvw = vec3f(laid * clip.w, clip.w);
  let foggy = frame.fogColor.w > 0.5 && (kind & 4u) == 0u;
  o.fog = select(0.0, (-viewPos.z - frame.fogParams.x) / (frame.fogParams.y - frame.fogParams.x), foggy);
  return o;
}

fn bayer4(p: vec2u) -> f32 {
  var m = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (m[(p.y % 4u) * 4u + (p.x % 4u)] + 0.5) / 16.0;
}

fn free(uv: vec2f, depth: f32) -> f32 {
  return textureSampleCompareLevel(shadowTex, shadowSampler, uv, depth);
}

// How much of the sun gets through the air between the eye and here: a few looks at its picture, not at the same places in neighbouring pixels.
fn sunBetween(way: vec3f, far: f32, pixel: vec2f) -> f32 {
  let reach = min(far, frame.fogParams.z);
  var open = 0.0;
  let first = fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
  for (var i = 0; i < 16; i++) {
    let at = frame.shadowMat * vec4f(frame.eye.xyz + way * (reach * (f32(i) + first) / 16.0), 1.0);
    if (max(abs(at.x), abs(at.y)) < 1.0 && at.z < 1.0) {
      open += free(vec2f(at.x * 0.5 + 0.5, 0.5 - at.y * 0.5), at.z);
    } else {
      open += 1.0;
    }
  }
  return open / 16.0;
}

// How much of the sun arrives here: 1 all of it. Outside of the picture that the sun has taken there is no shadow, and it fades towards its edge.
fn sunHere(at: vec3f) -> f32 {
  if (frame.shadow.x < 0.5) {
    return 1.0;
  }
  let edge = abs(at.xy);
  let far = max(edge.x, edge.y);
  let depth = at.z - frame.shadow2.x;
  if (far >= 1.0 || depth >= 1.0) {
    return 1.0;
  }
  let uv = vec2f(at.x * 0.5 + 0.5, 0.5 - at.y * 0.5);
  var open = 0.0;
  if (frame.shadow.z > 0.5) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        open += free(uv + vec2f(f32(x), f32(y)) * frame.shadow2.y, depth);
      }
    }
    open /= 9.0;
  } else {
    open = step(0.5, free(uv, depth));
  }
  return 1.0 - (1.0 - open) * frame.shadow.y * (1.0 - smoothstep(0.8, 1.0, far));
}

fn scatter(p: vec2i) -> f32 {
  var h = bitcast<u32>(p.x) * 374761393u + bitcast<u32>(p.y) * 668265263u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return f32((h ^ (h >> 16u)) & 0xffffu) / 65535.0;
}

fn hills(p: vec2f) -> f32 {
  let whole = floor(p);
  var f = p - whole;
  f = f * f * (3.0 - 2.0 * f);
  let c = vec2i(whole);
  let a = mix(scatter(c), scatter(c + vec2i(1, 0)), f.x);
  let b = mix(scatter(c + vec2i(0, 1)), scatter(c + vec2i(1, 1)), f.x);
  return mix(a, b, f.y);
}

// What a wet ground looks like: darker, and it shows what stands on it. In puddles clearly, on the stones between them drawn out to streaks.
fn wetted(c: vec3f, t: vec3f, solid: f32, i: VsOut) -> vec3f {
  let window = i.look.x > 1.5;
  if (frame.wet2.y > 0.5) {
    return c;
  }
  if (!window && (frame.wet.y <= 0.0 || i.normal.y < 0.9 * length(i.normal) || abs(i.world.y - frame.wet.x) > 0.3)) {
    return c;
  }
  let p = i.world.xz;
  var pool = 1.0;
  var through = 0.0;
  var strength = 1.0;
  if (window) {
    through = smoothstep(0.5, 1.0, solid) * frame.wet2.w;
  } else {
    pool = smoothstep(0.0, 0.07, frame.wet.z - hills(p * 0.45) * 0.65 - hills(p * 1.7) * 0.35 - i.skin.x * (dot(t, vec3f(0.3, 0.6, 0.1)) - 0.3) * 0.5);
    strength = frame.wet.y;
  }
  let to = frame.eye.xyz - i.world;
  let far = max(length(to), 0.01);
  let slant = 1.0 - clamp(to.y / far, 0.0, 1.0);
  let shine = 0.35 + 0.65 * slant * slant * slant;
  let moved = vec2f(hills(p * 3.0 + vec2f(0.7, 0.4) * frame.wet2.z), hills(p * 3.0 + vec2f(17.0, 5.0) - vec2f(0.3, 0.6) * frame.wet2.z)) - 0.5;
  // Down is up here, unlike in WebGL2.
  let at = i.pos.xy / frame.style2.yz + vec2f(moved.x, -moved.y) * frame.wet2.x * 0.25 / max(far, 2.0);
  let spread = frame.wet.w * (1.0 - pool) * 0.16;
  let jitter = bayer4(vec2u(i.pos.xy)) - 0.5;
  var seen = vec4f(0.0);
  var sum = 0.0;
  for (var s = -6; s <= 6; s++) {
    let k = (f32(s) + jitter) / 6.0;
    let much = 1.0 - abs(k) * 0.85;
    let m = textureSampleLevel(mirrorTex, mirrorSampler, at - vec2f(0.0, k * spread), 0.0);
    let bright = max(m.r, max(m.g, m.b));
    seen += vec4f(m.rgb * (1.0 + 1.5 * bright * bright * (1.0 - pool)), m.a) * much;
    sum += much;
  }
  seen = mix(seen / sum, textureSampleLevel(beyondTex, mirrorSampler, at, 0.0), through);
  let stones = mix(0.45, 1.0, smoothstep(0.05, 0.4, dot(t, vec3f(0.3, 0.6, 0.1))));
  var amount = strength * shine * mix(stones * 0.7, 1.0, pool);
  amount = mix(amount, max(amount, 0.9), through);
  let dark = 1.0 - strength * mix(0.35, 0.6, pool);
  return c * dark * (1.0 - amount * seen.a) + seen.rgb * amount;
}

// The slope of a surface whose picture has dark parts that lie lower. `size` is that of the texture, the others are how things change to the right and down.
fn rough(n: vec3f, uv: vec2f, height: f32, size: vec2f, ux: vec2f, uy: vec2f, px: vec3f, py: vec3f, deep: f32) -> vec3f {
  let a = cross(py, n);
  let b = cross(n, px);
  let side = select(1.0, -1.0, dot(px, a) < 0.0);
  let along = (a * ux.x + b * uy.x) * side;
  let across = (a * ux.y + b * uy.y) * side;
  let longest = max(dot(along, along), dot(across, across));
  if (longest < 1e-20) {
    return n;
  }
  let far = max(vec2f(1.0), max(abs(ux), abs(uy)) * size) / size;
  let right = dot(textureSampleGrad(tex, texSampler, uv + vec2f(far.x, 0.0), ux, uy).rgb, vec3f(0.3, 0.59, 0.11)) - height;
  let down = dot(textureSampleGrad(tex, texSampler, uv + vec2f(0.0, far.y), ux, uy).rgb, vec3f(0.3, 0.59, 0.11)) - height;
  return normalize(n - (along * right + across * down) * (deep * 7.0 / sqrt(longest)));
}

// What light from `l` leaves on the surface when it is smooth.
fn spark(n: vec3f, v: vec3f, l: vec3f, dull: f32, own: vec3f) -> vec3f {
  let h = normalize(v + l);
  let nl = max(dot(n, l), 0.0);
  let nh = max(dot(n, h), 0.0);
  let a = dull * dull;
  let d = nh * nh * (a * a - 1.0) + 1.0;
  let k = dull * 0.5 + 0.1;
  let f = own + (1.0 - own) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return f * min(a * a / (d * d) * nl / (4.0 * mix(max(dot(n, v), 0.0), 1.0, k) * mix(nl, 1.0, k)), 4.0);
}

// How much of the light from all around reaches a place. What stands close to it takes some away: it is looked for in a picture of how far away everything is.
fn openHere(n: vec3f, world: vec3f, pixel: vec2f) -> f32 {
  if (frame.lightDir.w < 0.5) {
    return 1.0;
  }
  let far = -(frame.view * vec4f(world, 1.0)).z;
  let reach = clamp(far * 0.06, 0.5, 5.0);
  let turn = 6.2832 * fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
  let a = normalize(select(cross(n, vec3f(1.0, 0.0, 0.0)), cross(n, vec3f(0.0, 1.0, 0.0)), abs(n.y) < 0.9));
  let b = cross(n, a);
  var closed = 0.0;
  for (var i = 0; i < 12; i++) {
    let k = (f32(i) + 0.5) / 12.0;
    let w = f32(i) * 2.39996 + turn;
    let to = (a * cos(w) + b * sin(w)) * sqrt(k) + n * sqrt(1.0 - k);
    let at = frame.proj * frame.view * vec4f(world + to * reach * (0.2 + 0.8 * fract(k * 7.0 + 0.3)), 1.0);
    let uv = vec2f(at.x / at.w * 0.5 + 0.5, 0.5 - at.y / at.w * 0.5);
    if (at.w <= 0.0 || min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) >= 1.0) {
      continue;
    }
    let gap = at.w - frame.proj[3].z / (textureLoad(farTex, vec2i(uv * frame.style2.yz), 0) + frame.proj[2].z);
    if (gap > 0.02 + far * 0.004) {
      closed += 1.0 - smoothstep(reach, reach * 2.0, gap);
    }
  }
  return 1.0 - closed / 12.0;
}

// All the light on a surface with depth and gloss: what it scatters in its own colour, and what it throws back.
fn surface(own: vec3f, n: vec3f, bright: f32, sunny: f32, world: vec3f, skin: vec4f, open: f32) -> vec3f {
  let v = normalize(frame.eye.xyz - world);
  let wetness = frame.wet.y * 0.3 * clamp(n.y * 0.5 + 0.7, 0.0, 1.0);
  let gloss = clamp(skin.y * mix(0.7, 1.1, bright) + select(0.0, wetness, skin.y > 0.0), 0.0, 0.92);
  let dull = 1.0 - gloss;
  let back = mix(vec3f(0.04), own, skin.z);
  let soft = own * (1.0 - skin.z * 0.85);
  var sum = soft * (shade(n) * open + lampLight(world, n) * (0.4 + 0.6 * open)) + frame.lightColor.rgb * sunny * (soft * max(dot(n, frame.lightDir.xyz), 0.0) + select(vec3f(0.0), spark(n, v, frame.lightDir.xyz, dull, back), gloss > 0.0));
  if (gloss <= 0.0) {
    return sum;
  }
  let count = i32(frame.shadow2.z);
  for (var i = 0; i < count; i++) {
    let place = frame.lamps[i * 3];
    let cone = frame.lamps[i * 3 + 1];
    let to = place.xyz - world;
    let d = length(to);
    let near = clamp(1.0 - (d * d) / (place.w * place.w), 0.0, 1.0);
    let l = to / max(d, 1e-4);
    var inside = 1.0;
    if (cone.w > -1.0) {
      inside = smoothstep(cone.w, mix(cone.w, 1.0, 0.25), dot(-l, cone.xyz));
    }
    if (near * inside > 0.0) {
      sum += frame.lamps[i * 3 + 2].rgb * near * near * inside * spark(n, v, l, dull, back);
    }
  }
  // The sky and the ground in it, more of them where it is seen aslant.
  let edge = pow(1.0 - max(dot(n, v), 0.0), 5.0);
  return sum + shade(reflect(-v, n)) * (back + (max(vec3f(gloss), back) - back) * edge) * gloss * bright * 1.6 * open;
}

// What the air shows of the light between the eye and here: lamps with a glow around them, and a brighter side towards the sun.
fn air(world: vec3f, pixel: vec2f) -> vec3f {
  let to = world - frame.eye.xyz;
  let far = length(to);
  let way = to / max(far, 1e-4);
  var sum = frame.lightColor.rgb * pow(max(dot(way, frame.lightDir.xyz), 0.0), 6.0) * (1.0 - exp(-far * 0.008)) * 0.6;
  if (frame.fogParams.w > 0.5 && frame.shadow.x > 0.5) {
    let open = sunBetween(way, far, pixel);
    let side = 0.12 + 0.88 * pow(max(dot(way, frame.lightDir.xyz), 0.0), 3.0);
    sum = sum * mix(0.35, 1.0, open) + frame.lightColor.rgb * open * side * (1.0 - exp(-min(far, frame.fogParams.z) * 0.022)) * 0.55;
  }
  let count = i32(frame.shadow2.z);
  for (var i = 0; i < count; i++) {
    let place = frame.lamps[i * 3];
    let l = place.xyz - frame.eye.xyz;
    let along = dot(l, way);
    let off = sqrt(max(dot(l, l) - along * along, 0.0) + 0.04);
    let near = clamp(1.0 - (off * off) / (place.w * place.w), 0.0, 1.0);
    sum += frame.lamps[i * 3 + 2].rgb * (near * near * near * (atan((far - along) / off) + atan(along / off)) / (off + 0.5) * 0.13);
  }
  return sum * frame.shadow2.w;
}

@fragment
fn fs(i: VsOut) -> @location(0) vec4f {
  let uvAffine = i.uvw.xy / i.uvw.z;
  let uv = mix(i.uvp, uvAffine, frame.style.y);
  let t = textureSample(tex, texSampler, uv);
  let glow = textureSample(glowTex, texSampler, uv).rgb * i.look.y;
  let a = t.a * i.color.a;
  let ux = dpdx(uv);
  let uy = dpdy(uv);
  let px = dpdx(i.world);
  let py = dpdy(i.world);
  // A mirrored picture has only what stands above the ground.
  if (a < 0.5 || (frame.wet2.y > 0.5 && i.world.y < frame.wet.x + 0.02)) {
    discard;
  }
  var worked = false;
  var lit = i.lit + i.sun * sunHere(i.shadow);
  if (frame.style2.w > 0.5 && i.look.x % 2.0 > 0.5) {
    var n = normalize(i.normal);
    if (i.skin.x + i.skin.y > 0.0 && frame.wet2.y < 0.5) {
      if (dot(n, frame.eye.xyz - i.world) < 0.0) {
        n = -n;
      }
      let bright = dot(t.rgb, vec3f(0.3, 0.59, 0.11));
      if (i.skin.x > 0.0) {
        n = rough(n, uv, bright, vec2f(textureDimensions(tex)), ux, uy, px, py, i.skin.x);
      }
      lit = surface(t.rgb * i.color.rgb, n, bright, sunHere(i.shadow), i.world, i.skin, openHere(n, i.world, floor(i.pos.xy)));
      worked = true;
    } else {
      let sun = max(dot(n, frame.lightDir.xyz), 0.0);
      lit = i.color.rgb * (shade(n) + lampLight(i.world, n) + frame.lightColor.rgb * sun * sunHere(i.shadow));
    }
  }
  var c = wetted(select(t.rgb * lit, lit, worked), t.rgb, a, i) + glow;
  c = mix(c, frame.fogColor.rgb, clamp(i.fog, 0.0, 1.0));
  if (frame.shadow2.w > 0.0 && frame.wet2.y < 0.5) {
    c += air(i.world, floor(i.pos.xy));
  }
  let bits = frame.style.z;
  if (bits > 0.5) {
    let levels = exp2(bits) - 1.0;
    var d = 0.0;
    if (frame.style.w > 0.5) {
      d = (bayer4(vec2u(i.pos.xy)) - 0.5) * frame.style2.x;
    }
    c = clamp(floor(clamp(c, vec3f(0.0), vec3f(1.0)) * levels + 0.5 + d) / levels, vec3f(0.0), vec3f(1.0));
  }
  return vec4f(c, 1.0);
}

// The picture that the sun takes, and the one that the camera takes beforehand: only how far away everything is.
struct SeenOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) alpha: f32,
};

@vertex
fn seen(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) vcolor: vec4f) -> SeenOut {
  var o: SeenOut;
  o.pos = frame.shadowMat * blown(draw.model * vec4f(position, 1.0), position.y * length(draw.model[1].xyz));
  o.uv = laidOn(position, normal, uv);
  o.alpha = vcolor.a * draw.tint.a;
  return o;
}

@vertex
fn bentSeen(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) vcolor: vec4f,
  @location(4) which: vec4u,
  @location(5) weights: vec4f,
) -> SeenOut {
  var o: SeenOut;
  o.pos = frame.shadowMat * vec4f(vec4f(position, 1.0) * bend(which, weights), 1.0);
  o.uv = uv;
  o.alpha = vcolor.a * draw.tint.a;
  return o;
}

@fragment
fn cut(i: SeenOut) {
  if (textureSample(tex, texSampler, i.uv).a * i.alpha < 0.5) {
    discard;
  }
}

// Pictures in a 3D scene that look at the camera: their corners are worked out beforehand, in the world.
struct BoardOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) color: vec4f,
  @location(2) fog: f32,
  @location(3) high: f32,
};

@vertex
fn boardVs(@location(0) position: vec3f, @location(1) uv: vec2f, @location(2) color: vec4f) -> BoardOut {
  let viewPos = frame.view * vec4f(position, 1.0);
  var o: BoardOut;
  o.pos = frame.proj * viewPos;
  o.uv = uv;
  o.color = color;
  o.high = select(1.0, position.y - frame.wet.x, frame.wet2.y > 0.5);
  o.fog = select(0.0, (-viewPos.z - frame.fogParams.x) / (frame.fogParams.y - frame.fogParams.x), frame.fogColor.w > 0.5);
  return o;
}

@fragment
fn boardFs(i: BoardOut) -> @location(0) vec4f {
  let t = textureSample(tex, texSampler, i.uv) * i.color;
  if (t.a <= 0.0 || i.high < 0.0) {
    discard;
  }
  // What is far away in the fog is not seen, whichever way it is laid on.
  return vec4f(t.rgb, t.a * (1.0 - clamp(i.fog, 0.0, 1.0)));
}
