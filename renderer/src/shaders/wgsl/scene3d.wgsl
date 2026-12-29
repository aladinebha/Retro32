// Retro 3D scene pass: vertex snapping, light for each corner or each pixel, shadows,
// affine/perspective texture blend, linear fog, colour quantisation and ordered dithering.
struct Frame {
  view: mat4x4f,
  proj: mat4x4f,
  fogColor: vec4f,
  fogParams: vec4f,
  ambient: vec4f,
  lightDir: vec4f,
  lightColor: vec4f, // rgb, how often it is looked for in the air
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
  flags: vec4f, // 1 unlit + 2 a window + 4 without fog + 8 it has an edge + 16 it is added, repeats of the texture in a metre, first bone, how strongly it shines by itself
  skin: vec4f,  // relief, gloss, metal; how far the wind moves it, or how bright its edge is
  // How many lamps reach it, and which: four bits for each one; and the fine picture laid over its texture: 256 x (how often in 4096 metres) + how much of it.
  @size(80) lamps: vec4u,
};
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var shadowTex: texture_depth_2d;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
@group(0) @binding(3) var mirrorTex: texture_2d<f32>;
@group(0) @binding(4) var beyondTex: texture_2d<f32>;
@group(0) @binding(5) var mirrorSampler: sampler;
// How far away everything is; with several samples in a pixel, the backend puts another type here.
@group(0) @binding(6) var farTex: texture_depth_2d;
@group(1) @binding(0) var tex: texture_2d<f32>;
@group(1) @binding(1) var texSampler: sampler;
@group(1) @binding(2) var glowTex: texture_2d<f32>;
@group(1) @binding(3) var detailTex: texture_2d<f32>;
@group(1) @binding(4) var detailSampler: sampler;
@group(2) @binding(0) var<storage, read> draws: array<Draw>;
@group(2) @binding(1) var<storage, read> bones: array<mat3x4f>;
// Which of the things a corner belongs to. Those that are alike are drawn with one order.
var<private> thing: u32;

struct VsOut {
  @builtin(position) @invariant pos: vec4f,
  @location(0) uvp: vec2f,
  @location(1) uvw: vec3f,
  @location(2) color: vec4f,
  @location(3) fog: f32,
  @location(4) lit: vec3f,
  @location(5) sun: vec3f,
  @location(6) world: vec3f,
  @location(7) normal: vec3f,
  @location(8) shadow: vec3f,
  // 1 it is lit, 2 it is a window, 4 it is added; and how strongly it shines by itself.
  @location(9) @interpolate(flat) look: vec2f,
  // Relief, gloss, metal, and how bright the edge is; the wind has done its part.
  @location(10) @interpolate(flat) skin: vec4f,
  @location(11) @interpolate(flat) lamps: vec4u,
  // Where it is on the thing itself, in metres: a fine picture stays where it is when the thing moves.
  @location(12) place: vec3f,
};

// The light in the shade: the colour of the sky for what looks up, that of the ground for what looks down.
fn shade(n: vec3f) -> vec3f {
  return mix(frame.ground.rgb, frame.ambient.rgb, n.y * 0.5 + 0.5);
}

struct Shone {
  soft: vec3f,
  shiny: vec3f,
};

// One lamp on a surface: what it scatters, (reach) x (cone) x (how much a side is turned to it), and what a smooth one throws back.
fn lampOn(i: i32, at: vec3f, n: vec3f, v: vec3f, dull: f32, back: vec3f, smooth_: bool) -> Shone {
  let place = frame.lamps[i];
  let to = place.xyz - at;
  let far = dot(to, to);
  let reach = place.w * place.w;
  let l = to * inverseSqrt(max(far, 1e-8));
  let turned = dot(n, l);
  if (far >= reach || turned <= 0.0) {
    return Shone(vec3f(0.0), vec3f(0.0));
  }
  var much = 1.0 - far / reach;
  much *= much;
  let cone = frame.lamps[i + 1];
  if (cone.w > -1.0) {
    much *= smoothstep(cone.w, mix(cone.w, 1.0, 0.25), dot(-l, cone.xyz));
  }
  let light = frame.lamps[i + 2].rgb * much;
  var o = Shone(light * turned, vec3f(0.0));
  if (smooth_ && much > 0.0) {
    o.shiny = light * spark(n, v, l, dull, back);
  }
  return o;
}

// Which lamp is the one with the number `k` in a list: four bits for each one.
fn lampAt(list: vec3u, k: i32) -> i32 {
  return i32((select(list.y, list.z, k >= 8) >> (u32(k & 7) * 4u)) & 15u) * 3;
}

// The lamps that reach a surface.
fn lampsOn(at: vec3f, n: vec3f, v: vec3f, dull: f32, back: vec3f, smooth_: bool, list: vec3u) -> Shone {
  var sum = Shone(vec3f(0.0), vec3f(0.0));
  for (var k = 0; k < i32(list.x); k++) {
    let one = lampOn(lampAt(list, k), at, n, v, dull, back, smooth_);
    sum.soft += one.soft;
    sum.shiny += one.shiny;
  }
  return sum;
}

// The place on a side of a thing in metres, seen from where the side looks. A block, which reaches from -0.5 to 0.5, begins with a whole picture at a corner.
fn metres(position: vec3f, normal: vec3f) -> vec2f {
  let p = (position + 0.5) * vec3f(length(draws[thing].model[0].xyz), length(draws[thing].model[1].xyz), length(draws[thing].model[2].xyz));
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
  if (draws[thing].flags.y > 0.0) {
    return metres(position, normal) * draws[thing].flags.y;
  }
  return uv;
}

// The rows of what the bones do to a corner, each as much as the corner hangs from it.
fn bend(which: vec4u, weights: vec4f) -> mat3x4f {
  let first = u32(draws[thing].flags.z);
  return bones[first + which.x] * weights.x + bones[first + which.y] * weights.y + bones[first + which.z] * weights.z + bones[first + which.w] * weights.w;
}

// The wind: the foot of a thing stands still, and the higher a part is, the more it moves. Leaves tremble a little on their own.
fn blown(at: vec4f, high: f32) -> vec4f {
  if (draws[thing].skin.w <= 0.0 || (u32(draws[thing].flags.x) & 8u) != 0u) {
    return at;
  }
  let much = draws[thing].skin.w * clamp(high, 0.0, 12.0) * 0.02;
  let t = frame.wet2.z;
  let slow = sin(t * 1.1 + at.x * 0.13 + at.z * 0.17) + 0.5 * sin(t * 2.3 + at.z * 0.31);
  let quick = sin(t * 5.3 + at.x * 3.1 + at.y * 2.3 + at.z * 2.7) * 0.35;
  return vec4f(at.xyz + vec3f(slow + quick, quick * 0.4, slow * 0.6 - quick) * much, 1.0);
}

@vertex
fn vs(@builtin(instance_index) one: u32, @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) vcolor: vec4f) -> VsOut {
  thing = one;
  return corner(position, normal, uv, vcolor, blown(draws[thing].model * vec4f(position, 1.0), position.y * length(draws[thing].model[1].xyz)), (draws[thing].normalMat * vec4f(normal, 0.0)).xyz);
}

@vertex
fn bentVs(
  @builtin(instance_index) one: u32,
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) vcolor: vec4f,
  @location(4) which: vec4u,
  @location(5) weights: vec4f,
) -> VsOut {
  thing = one;
  let rows = bend(which, weights);
  return corner(position, normal, uv, vcolor, vec4f(vec4f(position, 1.0) * rows, 1.0), vec4f(normal, 0.0) * rows);
}

// Where a corner lands in the picture. Old machines had a grid for that.
fn placed(world: vec4f) -> vec4f {
  let clip = frame.proj * (frame.view * world);
  let res = frame.style2.yz;
  let snap = frame.style.x;
  if (snap > 0.0 && clip.w > 0.0) {
    let px = (clip.xy / clip.w * 0.5 + 0.5) * res;
    let snapped = floor(px / snap + 0.5) * snap;
    return vec4f((snapped / res * 2.0 - 1.0) * clip.w, clip.z, clip.w);
  }
  return clip;
}

fn corner(position: vec3f, normal: vec3f, uv: vec2f, vcolor: vec4f, world: vec4f, facing: vec3f) -> VsOut {
  let clip = placed(world);
  var o: VsOut;
  o.color = vec4f(vcolor.rgb * draws[thing].tint.rgb, vcolor.a * draws[thing].tint.a);
  o.world = world.xyz;
  let n = normalize(facing);
  o.normal = n;
  let kind = u32(draws[thing].flags.x);
  o.skin = vec4f(draws[thing].skin.xyz, select(0.0, draws[thing].skin.w, (kind & 8u) != 0u));
  o.lamps = draws[thing].lamps;
  o.place = position * vec3f(length(draws[thing].model[0].xyz), length(draws[thing].model[1].xyz), length(draws[thing].model[2].xyz));
  let window = select(0.0, 2.0, (kind & 2u) != 0u);
  let isLit = frame.ambient.w > 0.5 && (kind & 1u) == 0u;
  o.look = vec2f(select(0.0, 1.0, isLit) + window + select(0.0, 4.0, (kind & 16u) != 0u), draws[thing].flags.w);
  o.lit = o.color.rgb;
  o.sun = vec3f(0.0);
  o.shadow = vec3f(0.0);
  if (isLit) {
    if (frame.style2.w < 0.5) {
      o.lit = o.color.rgb * (shade(n) + lampsOn(world.xyz, n, n, 1.0, n, false, draws[thing].lamps.xyz).soft);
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
  o.fog = select(0.0, (-(frame.view * world).z - frame.fogParams.x) / (frame.fogParams.y - frame.fogParams.x), foggy);
  return o;
}

fn bayer4(p: vec2u) -> f32 {
  var m = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (m[(p.y % 4u) * 4u + (p.x % 4u)] + 0.5) / 16.0;
}

fn free(uv: vec2f, depth: f32) -> f32 {
  return textureSampleCompareLevel(shadowTex, shadowSampler, uv, depth);
}

// A number from 0 to 1 that is another one for each pixel around.
fn grain(pixel: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
}

// How much of the sun gets through the air between the eye and here: a few looks at its picture, not at the same places in neighbouring pixels.
fn sunBetween(way: vec3f, far: f32, pixel: vec2f) -> f32 {
  let looks = frame.lightColor.w;
  let reach = min(far, frame.fogParams.z);
  let first = frame.shadowMat * vec4f(frame.eye.xyz, 1.0);
  let along = frame.shadowMat * vec4f(way * reach, 0.0);
  let from_ = grain(pixel);
  var open = 0.0;
  for (var i = 0.0; i < looks; i += 1.0) {
    let at = first.xyz + along.xyz * ((i + from_) / looks);
    if (max(abs(at.x), abs(at.y)) < 1.0 && at.z < 1.0) {
      open += free(vec2f(at.x * 0.5 + 0.5, 0.5 - at.y * 0.5), at.z);
    } else {
      open += 1.0;
    }
  }
  return open / looks;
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
    // Each look is at four places of the picture and between them.
    let near = frame.shadow2.y * 0.85;
    open = (free(uv + vec2f(near, near), depth) + free(uv + vec2f(-near, near), depth) + free(uv + vec2f(near, -near), depth) + free(uv - vec2f(near, near), depth)) * 0.25;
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
  var seen = vec4f(0.0);
  if (spread * frame.style2.z < 0.5) {
    seen = textureSampleLevel(mirrorTex, mirrorSampler, at, 0.0);
  } else {
    let jitter = grain(floor(i.pos.xy)) - 0.5;
    var sum = 0.0;
    for (var s = -3; s <= 3; s++) {
      let k = (f32(s) + jitter) / 3.5;
      let much = 1.0 - abs(k) * 0.85;
      let m = textureSampleLevel(mirrorTex, mirrorSampler, at - vec2f(0.0, k * spread), 0.0);
      let bright = max(m.r, max(m.g, m.b));
      seen += vec4f(m.rgb * (1.0 + 1.5 * bright * bright * (1.0 - pool)), m.a) * much;
      sum += much;
    }
    seen /= sum;
  }
  if (through > 0.0) {
    seen = mix(seen, textureSampleLevel(beyondTex, mirrorSampler, at, 0.0), through);
  }
  let stones = mix(0.45, 1.0, smoothstep(0.05, 0.4, dot(t, vec3f(0.3, 0.6, 0.1))));
  var amount = strength * shine * mix(stones * 0.7, 1.0, pool);
  amount = mix(amount, max(amount, 0.9), through);
  let dark = 1.0 - strength * mix(0.35, 0.6, pool);
  return c * dark * (1.0 - amount * seen.a) + seen.rgb * amount;
}

// How bright a colour is.
fn brightness(c: vec3f) -> f32 {
  return dot(c, vec3f(0.3, 0.59, 0.11));
}

// The slope of a surface whose picture has dark parts that lie lower. The last ones are how things change to the right and down, and how deep it is.
fn rough(map: texture_2d<f32>, how: sampler, n: vec3f, at: Laid, height: f32, px: vec3f, py: vec3f, deep: f32) -> vec3f {
  let size = vec2f(textureDimensions(map));
  let ux = at.ux;
  let uy = at.uy;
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
  let right = brightness(textureSampleGrad(map, how, at.uv + vec2f(far.x, 0.0), ux, uy).rgb) - height;
  let down = brightness(textureSampleGrad(map, how, at.uv + vec2f(0.0, far.y), ux, uy).rgb) - height;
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
  let edge = 1.0 - max(dot(v, h), 0.0);
  let f = own + (1.0 - own) * (edge * edge * edge * edge * edge);
  return f * min(a * a / (d * d) * nl / (4.0 * mix(max(dot(n, v), 0.0), 1.0, k) * mix(nl, 1.0, k)), 4.0);
}

// Whether a lamp is seen from a place: a ray goes there step by step through the picture of how far away everything is. What is not in the picture stops nothing.
fn lampFree(at: vec3f, n: vec3f, lamp: vec3f, pixel: vec2f) -> f32 {
  let steps = frame.lightDir.w - 1.0;
  let from_ = at + n * (0.03 + length(frame.eye.xyz - at) * 0.006);
  let to = lamp - from_;
  let long = length(to);
  // What holds the lamp does not stand in its light.
  let reach = min(long - 0.6, 9.0);
  if (steps < 1.0 || reach <= 0.1) {
    return 1.0;
  }
  let first = frame.proj * (frame.view * vec4f(from_, 1.0));
  let along = frame.proj * (frame.view * vec4f(to / long, 0.0));
  // Along a wall that is seen from the side, one point of the picture is many centimetres deep.
  let flat_ = abs(dot(n, normalize(frame.eye.xyz - at)));
  let least = (0.02 + first.w * 0.004) / clamp(flat_ * 2.0, 0.2, 1.0);
  let begin = grain(pixel);
  for (var i = 0.0; i < steps; i += 1.0) {
    let k = (i + begin) / steps;
    let on = first + along * (reach * k * (0.35 + 0.65 * k));
    let uv = vec2f(on.x / on.w * 0.5 + 0.5, 0.5 - on.y / on.w * 0.5);
    if (on.w <= 0.05 || min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) >= 1.0) {
      return 1.0;
    }
    let gap = on.w - frame.proj[3].z / (textureLoad(farTex, vec2i(uv * frame.style2.yz), 0) + frame.proj[2].z);
    // Nobody knows how thick a thing is; about as thick as somebody who stands there.
    if (gap > least && gap < 0.7) {
      return smoothstep(0.75, 1.0, k);
    }
  }
  return 1.0;
}

// The lamps that reach a surface, without those that something stands in front of.
fn lampsSeen(at: vec3f, plain: vec3f, n: vec3f, v: vec3f, dull: f32, back: vec3f, smooth_: bool, list: vec3u, pixel: vec2f) -> Shone {
  var sum = Shone(vec3f(0.0), vec3f(0.0));
  for (var k = 0; k < i32(list.x); k++) {
    let i = lampAt(list, k);
    var one = lampOn(i, at, n, v, dull, back, smooth_);
    let much = max(one.soft.r, max(one.soft.g, one.soft.b)) + max(one.shiny.r, max(one.shiny.g, one.shiny.b));
    if (much > 0.03 && frame.lightDir.w > 1.5) {
      let open = lampFree(at, plain, frame.lamps[i].xyz, pixel);
      one.soft *= open;
      one.shiny *= open;
    }
    sum.soft += one.soft;
    sum.shiny += one.shiny;
  }
  return sum;
}

// How much of the light from all around reaches a place. What stands close to it takes some away: it is looked for in a picture of how far away everything is.
fn openHere(n: vec3f, world: vec3f, pixel: vec2f) -> f32 {
  if (frame.lightDir.w < 0.5) {
    return 1.0;
  }
  let here = (frame.view * vec4f(world, 1.0)).xyz;
  let up = (frame.view * vec4f(n, 0.0)).xyz;
  let far = -here.z;
  let reach = clamp(far * 0.06, 0.5, 5.0);
  // Less than this is the surface itself, whose pixels are not looked at where they are.
  let least = 0.01 + far * 0.002;
  let turn = 6.2832 * grain(pixel);
  let a = normalize(select(cross(up, vec3f(1.0, 0.0, 0.0)), cross(up, vec3f(0.0, 1.0, 0.0)), abs(up.y) < 0.9));
  let b = cross(up, a);
  var round = vec2f(cos(turn), sin(turn));
  var closed = 0.0;
  for (var i = 0; i < 8; i++) {
    let k = (f32(i) + 0.5) / 8.0;
    let to = (a * round.x + b * round.y) * sqrt(k) + up * sqrt(1.0 - k);
    // The angle between two seeds of a sunflower.
    round = vec2f(round.x * -0.737369 - round.y * 0.675490, round.x * 0.675490 - round.y * 0.737369);
    let at = frame.proj * vec4f(here + to * reach * (0.2 + 0.8 * fract(k * 7.0 + 0.3)), 1.0);
    let uv = vec2f(at.x / at.w * 0.5 + 0.5, 0.5 - at.y / at.w * 0.5);
    if (at.w <= 0.0 || min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) >= 1.0) {
      continue;
    }
    let gap = at.w - frame.proj[3].z / (textureLoad(farTex, vec2i(uv * frame.style2.yz), 0) + frame.proj[2].z);
    closed += smoothstep(least, least * 3.0, gap) * (1.0 - smoothstep(reach, reach * 2.0, gap));
  }
  return 1.0 - closed / 8.0;
}

// All the light on a surface with depth and gloss: what it scatters in its own colour, and what it throws back.
fn surface(own: vec3f, n: vec3f, plain: vec3f, v: vec3f, bright: f32, sunny: f32, world: vec3f, skin: vec4f, open: f32, list: vec3u, pixel: vec2f) -> vec3f {
  let wetness = frame.wet.y * 0.3 * clamp(n.y * 0.5 + 0.7, 0.0, 1.0);
  let gloss = clamp(skin.y * mix(0.7, 1.1, bright) + select(0.0, wetness, skin.y > 0.0), 0.0, 0.92);
  let dull = 1.0 - gloss;
  let back = mix(vec3f(0.04), own, skin.z);
  let soft = own * (1.0 - skin.z * 0.85);
  let shone = lampsSeen(world, plain, n, v, dull, back, gloss > 0.0, list, pixel);
  var sum = soft * (shade(n) * open + shone.soft * (0.4 + 0.6 * open)) + shone.shiny;
  if (sunny > 0.0) {
    sum += frame.lightColor.rgb * sunny * (soft * max(dot(n, frame.lightDir.xyz), 0.0) + select(vec3f(0.0), spark(n, v, frame.lightDir.xyz, dull, back), gloss > 0.0));
  }
  if (gloss <= 0.0) {
    return sum;
  }
  // The sky and the ground in it, more of them where it is seen aslant.
  let edge = 1.0 - max(dot(n, v), 0.0);
  return sum + shade(reflect(-v, n)) * (back + (max(vec3f(gloss), back) - back) * (edge * edge * edge * edge * edge)) * gloss * bright * 1.6 * open;
}

// A thin light along the edge of a figure, as if something shone behind it: more of it where it looks up.
fn rim(n: vec3f, v: vec3f, much: f32) -> vec3f {
  let aslant = 1.0 - max(dot(n, v), 0.0);
  return (frame.ambient.rgb * 2.0 + 0.12) * (aslant * aslant * aslant * much * (0.45 + 0.55 * clamp(n.y + 0.5, 0.0, 1.0)));
}

// How wide the angle is that has the cosine `c`, to within a ten-thousandth.
fn angle(c: f32) -> f32 {
  let x = min(abs(c), 1.0);
  let a = sqrt(1.0 - x) * (1.5707288 + x * (-0.2121144 + x * (0.074261 - x * 0.0187293)));
  return select(3.1415927 - a, a, c >= 0.0);
}

// What the air shows of the light between the eye and here: lamps with a glow around them, and a brighter side towards the sun.
fn air(world: vec3f, pixel: vec2f) -> vec3f {
  let to = world - frame.eye.xyz;
  let far = length(to);
  let way = to / max(far, 1e-4);
  let sunny = max(dot(way, frame.lightDir.xyz), 0.0);
  let more = sunny * sunny * sunny;
  var sum = frame.lightColor.rgb * (more * more * (1.0 - exp(-far * 0.008)) * 0.6);
  if (frame.fogParams.w > 0.5 && frame.shadow.x > 0.5) {
    let open = sunBetween(way, far, pixel);
    let side = 0.12 + 0.88 * more;
    sum = sum * mix(0.35, 1.0, open) + frame.lightColor.rgb * open * side * (1.0 - exp(-min(far, frame.fogParams.z) * 0.022)) * 0.55;
  }
  let count = i32(frame.shadow2.z);
  for (var i = 0; i < count; i++) {
    let place = frame.lamps[i * 3];
    let l = place.xyz - frame.eye.xyz;
    let along = dot(l, way);
    let aside = max(dot(l, l) - along * along, 0.0) + 0.04;
    let near = 1.0 - aside / (place.w * place.w);
    // Most lamps are nowhere near the line from the eye to here.
    if (near <= 0.0) {
      continue;
    }
    // The light that is scattered on the way is as much as the angle under which the lamp sees that way.
    let beyond = far - along;
    let wide = angle((aside - along * beyond) * inverseSqrt((along * along + aside) * (beyond * beyond + aside)));
    sum += frame.lamps[i * 3 + 2].rgb * (near * near * near * wide / (sqrt(aside) + 0.5) * 0.13);
  }
  return sum * frame.shadow2.w;
}

// Where a picture is on a surface, and how that changes to the right and down.
struct Laid {
  uv: vec2f,
  ux: vec2f,
  uy: vec2f,
};

struct Texel {
  at: Laid,
  colour: vec4f,
  height: f32, // how bright the texture is there, before anything is laid over it
  glow: vec3f,
  px: vec3f,
  py: vec3f,
  fine: Laid,
  much: f32,   // how much is seen of the fine picture that is laid over the texture
  ridge: f32,  // how bright that one is there
};

// A place on a thing as its side sees it that looks there most. What lies exactly between two sides, as many walls and roofs do, goes to the same one
// at every pixel: `way` is never quite exact.
fn sideOf(p: vec3f, way: vec3f) -> vec2f {
  if (way.y > max(way.x, way.z) * 1.07) {
    return p.xz;
  }
  return select(vec2f(p.x, -p.y), vec2f(p.z, -p.y), way.x > way.z * 1.07);
}

// How much a surface turns away from the eye: 0 it is seen from the front, 1 at the edge of the thing.
fn aslant(i: VsOut) -> f32 {
  return 1.0 - min(abs(dot(normalize(i.normal), normalize(frame.eye.xyz - i.world))), 1.0);
}

fn texel(i: VsOut) -> Texel {
  let uv = mix(i.uvp, i.uvw.xy / i.uvw.z, frame.style.y);
  let t = textureSample(tex, texSampler, uv);
  var glow = textureSample(glowTex, texSampler, uv).rgb * i.look.y;
  if (i.skin.w > 0.0) {
    let edge = aslant(i);
    glow *= mix(1.0, edge * edge, i.skin.w);
  }
  let ox = dpdx(i.place);
  let oy = dpdy(i.place);
  var o: Texel;
  o.at = Laid(uv, dpdx(uv), dpdy(uv));
  o.colour = t;
  o.height = brightness(t.rgb);
  o.glow = glow;
  o.px = dpdx(i.world);
  o.py = dpdy(i.world);
  o.much = select(f32(i.lamps.w & 255u) / 255.0, 0.0, frame.wet2.y > 0.5);
  if (o.much > 0.0) {
    // It makes the texture brighter and darker by as much as it is brighter and darker than its own middle; from far away that is nothing.
    let often = f32(i.lamps.w >> 8u) / 4096.0;
    let way = abs(cross(ox, oy));
    o.fine = Laid(sideOf(i.place, way) * often, sideOf(ox, way) * often, sideOf(oy, way) * often);
    let fine = textureSampleGrad(detailTex, detailSampler, o.fine.uv, o.fine.ux, o.fine.uy).rgb;
    let middle = textureSampleLevel(detailTex, detailSampler, o.fine.uv, 16.0).rgb;
    o.ridge = brightness(fine);
    o.colour = vec4f(t.rgb * mix(vec3f(1.0), min(fine / max(middle, vec3f(0.04)), vec3f(2.0)), o.much), t.a);
  }
  return o;
}

// How a surface with depth is turned. A texture that is seen larger than it is made has no depth to tell of, only soft humps; a fine one over it has.
fn turnedAs(t: Texel, n: vec3f, deep: f32) -> vec3f {
  if (t.much <= 0.0) {
    return rough(tex, texSampler, n, t.at, t.height, t.px, t.py, deep);
  }
  let texels = max(abs(t.at.ux), abs(t.at.uy)) * vec2f(textureDimensions(tex));
  let blurred = clamp(1.0 - 2.0 * max(texels.x, texels.y), 0.0, 1.0);
  let coarse = rough(tex, texSampler, n, t.at, t.height, t.px, t.py, deep * (1.0 - 0.75 * blurred * t.much));
  return rough(detailTex, detailSampler, coarse, t.fine, t.ridge, t.px, t.py, deep * t.much);
}

// The colour of a surface with all the light that is on it, before the ground is wet and the air is between.
fn litAs(t: Texel, i: VsOut) -> vec3f {
  let own = t.colour.rgb * i.color.rgb;
  if (frame.style2.w < 0.5 || i.look.x % 2.0 < 0.5) {
    var light = i.lit;
    if (max(i.sun.r, max(i.sun.g, i.sun.b)) > 0.0) {
      light += i.sun * sunHere(i.shadow);
    }
    return t.colour.rgb * light;
  }
  var n = normalize(i.normal);
  let sunny = dot(n, frame.lightDir.xyz) > -0.6 && max(frame.lightColor.r, max(frame.lightColor.g, frame.lightColor.b)) > 0.0;
  var sun = 0.0;
  if (sunny) {
    sun = sunHere(i.shadow);
  }
  if (i.skin.x + i.skin.y <= 0.0 || frame.wet2.y > 0.5) {
    let light = shade(n) + lampsSeen(i.world, n, n, n, 1.0, n, false, i.lamps.xyz, floor(i.pos.xy)).soft + frame.lightColor.rgb * max(dot(n, frame.lightDir.xyz), 0.0) * sun;
    if (i.skin.w <= 0.0 || frame.wet2.y > 0.5) {
      return own * light;
    }
    return own * light + rim(n, normalize(frame.eye.xyz - i.world), i.skin.w);
  }
  let v = normalize(frame.eye.xyz - i.world);
  if (dot(n, v) < 0.0) {
    n = -n;
  }
  let bright = brightness(t.colour.rgb);
  let plain = n;
  if (i.skin.x > 0.0) {
    n = turnedAs(t, n, i.skin.x);
  }
  let lit = surface(own, n, plain, v, bright, sun, i.world, i.skin, openHere(n, i.world, floor(i.pos.xy)), i.lamps.xyz, floor(i.pos.xy));
  if (i.skin.w > 0.0) {
    return lit + rim(plain, v, i.skin.w);
  }
  return lit;
}

fn few(c: vec3f, pos: vec4f) -> vec3f {
  let bits = frame.style.z;
  if (bits < 0.5) {
    return c;
  }
  let levels = exp2(bits) - 1.0;
  var d = 0.0;
  if (frame.style.w > 0.5) {
    d = (bayer4(vec2u(pos.xy)) - 0.5) * frame.style2.x;
  }
  return clamp(floor(clamp(c, vec3f(0.0), vec3f(1.0)) * levels + 0.5 + d) / levels, vec3f(0.0), vec3f(1.0));
}

fn finished(t: Texel, i: VsOut) -> vec4f {
  var c = wetted(litAs(t, i), t.colour.rgb, t.colour.a * i.color.a, i) + t.glow;
  c = mix(c, frame.fogColor.rgb, clamp(i.fog, 0.0, 1.0));
  if (frame.shadow2.w > 0.0 && frame.wet2.y < 0.5) {
    c += air(i.world, floor(i.pos.xy));
  }
  return vec4f(few(c, i.pos), 1.0);
}

// What is nearest has been found out before (`first`), so nothing is worked out that nobody sees.
@fragment
fn fs(i: VsOut) -> @location(0) vec4f {
  return finished(texel(i), i);
}

// The same for what has parts cut out. A little less is cut than there, so that both agree about every pixel that is left.
@fragment
fn cutFs(i: VsOut) -> @location(0) vec4f {
  let t = texel(i);
  if (t.colour.a * i.color.a < 0.49) {
    discard;
  }
  return finished(t, i);
}

// A mirrored picture has only what stands above the ground, and finds out for itself what is nearest.
@fragment
fn mirroredFs(i: VsOut) -> @location(0) vec4f {
  let t = texel(i);
  if (t.colour.a * i.color.a < 0.5 || i.world.y < frame.wet.x + 0.02) {
    discard;
  }
  return finished(t, i);
}

// Glass and water, which are laid over what is behind them, and light that is added to it. They have no part in what is nearest.
@fragment
fn throughFs(i: VsOut) -> @location(0) vec4f {
  let t = texel(i);
  if (frame.wet2.y > 0.5 && i.world.y < frame.wet.x + 0.02) {
    discard;
  }
  let fog = clamp(i.fog, 0.0, 1.0);
  let edge = aslant(i);
  let solid = t.colour.a * i.color.a;
  if (i.look.x > 3.5) {
    return vec4f(t.colour.rgb * i.color.rgb + t.glow, solid * mix(1.0, edge * edge, i.skin.w) * (1.0 - fog));
  }
  return vec4f(few(mix(litAs(t, i) + t.glow, frame.fogColor.rgb, fog), i.pos), solid + (1.0 - solid) * edge * edge * i.skin.w * t.colour.a);
}

// The picture that the sun takes: only how far away everything is.
struct SeenOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) alpha: f32,
};

@vertex
fn seen(@builtin(instance_index) one: u32, @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) vcolor: vec4f) -> SeenOut {
  thing = one;
  var o: SeenOut;
  o.pos = frame.shadowMat * blown(draws[thing].model * vec4f(position, 1.0), position.y * length(draws[thing].model[1].xyz));
  o.uv = laidOn(position, normal, uv);
  o.alpha = vcolor.a * draws[thing].tint.a;
  return o;
}

@vertex
fn bentSeen(
  @builtin(instance_index) one: u32,
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) vcolor: vec4f,
  @location(4) which: vec4u,
  @location(5) weights: vec4f,
) -> SeenOut {
  thing = one;
  var o: SeenOut;
  o.pos = frame.shadowMat * vec4f(vec4f(position, 1.0) * bend(which, weights), 1.0);
  o.uv = uv;
  o.alpha = vcolor.a * draws[thing].tint.a;
  return o;
}

// What is nearest in each pixel, before anything is coloured. A corner has to land exactly where it lands later.
struct FirstOut {
  @builtin(position) @invariant pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) alpha: f32,
  @location(2) uvw: vec3f,
};

fn firstAt(world: vec4f, uv: vec2f, alpha: f32) -> FirstOut {
  let pos = placed(world);
  return FirstOut(pos, uv, alpha, vec3f(uv * pos.w, pos.w));
}

@vertex
fn first(@builtin(instance_index) one: u32, @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) vcolor: vec4f) -> FirstOut {
  thing = one;
  return firstAt(blown(draws[thing].model * vec4f(position, 1.0), position.y * length(draws[thing].model[1].xyz)), laidOn(position, normal, uv), vcolor.a * draws[thing].tint.a);
}

@vertex
fn bentFirst(
  @builtin(instance_index) one: u32,
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) vcolor: vec4f,
  @location(4) which: vec4u,
  @location(5) weights: vec4f,
) -> FirstOut {
  thing = one;
  return firstAt(vec4f(vec4f(position, 1.0) * bend(which, weights), 1.0), uv, vcolor.a * draws[thing].tint.a);
}

@fragment
fn cutFirst(i: FirstOut) {
  if (textureSample(tex, texSampler, mix(i.uv, i.uvw.xy / i.uvw.z, frame.style.y)).a * i.alpha < 0.5) {
    discard;
  }
}

// Where the same pass goes on with the colours, it has to have one that leaves them alone.
@fragment
fn nothing() {}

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
