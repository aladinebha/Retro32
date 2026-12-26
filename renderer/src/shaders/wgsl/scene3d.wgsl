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
  shadow2: vec4f, // how much nearer it counts, a pixel of the shadow picture, lamps, 0
  shadowMat: mat4x4f,
  lamps: array<vec4f, 24>,
};
struct Draw {
  model: mat4x4f,
  normalMat: mat4x4f,
  tint: vec4f,
  flags: vec4f, // unlit, repeats of the texture in a metre, first bone
};
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var shadowTex: texture_depth_2d;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
@group(1) @binding(0) var tex: texture_2d<f32>;
@group(1) @binding(1) var texSampler: sampler;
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
};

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

@vertex
fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) vcolor: vec4f) -> VsOut {
  return corner(position, normal, uv, vcolor, draw.model * vec4f(position, 1.0), (draw.normalMat * vec4f(normal, 0.0)).xyz);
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
  o.normal = vec3f(0.0);
  o.lit = o.color.rgb;
  o.sun = vec3f(0.0);
  o.shadow = vec3f(0.0);
  if (frame.ambient.w > 0.5 && draw.flags.x < 0.5) {
    let n = normalize(facing);
    o.normal = n;
    if (frame.style2.w < 0.5) {
      o.lit = o.color.rgb * (frame.ambient.rgb + lampLight(world.xyz, n));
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
  o.fog = select(0.0, (-viewPos.z - frame.fogParams.x) / (frame.fogParams.y - frame.fogParams.x), frame.fogColor.w > 0.5);
  return o;
}

fn bayer4(p: vec2u) -> f32 {
  var m = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (m[(p.y % 4u) * 4u + (p.x % 4u)] + 0.5) / 16.0;
}

fn free(uv: vec2f, depth: f32) -> f32 {
  return textureSampleCompareLevel(shadowTex, shadowSampler, uv, depth);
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

@fragment
fn fs(i: VsOut) -> @location(0) vec4f {
  let uvAffine = i.uvw.xy / i.uvw.z;
  let uv = mix(i.uvp, uvAffine, frame.style.y);
  let t = textureSample(tex, texSampler, uv);
  let a = t.a * i.color.a;
  if (a < 0.5) {
    discard;
  }
  var lit = i.lit + i.sun * sunHere(i.shadow);
  if (frame.style2.w > 0.5 && dot(i.normal, i.normal) > 0.0) {
    let n = normalize(i.normal);
    let sun = max(dot(n, frame.lightDir.xyz), 0.0);
    lit = i.color.rgb * (frame.ambient.rgb + lampLight(i.world, n) + frame.lightColor.rgb * sun * sunHere(i.shadow));
  }
  var c = mix(t.rgb * lit, frame.fogColor.rgb, clamp(i.fog, 0.0, 1.0));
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

// The picture that the sun takes: only how far away everything is.
struct SeenOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) alpha: f32,
};

@vertex
fn seen(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) vcolor: vec4f) -> SeenOut {
  var o: SeenOut;
  o.pos = vec4f((frame.shadowMat * draw.model * vec4f(position, 1.0)).xyz, 1.0);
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
  o.pos = vec4f((frame.shadowMat * vec4f(vec4f(position, 1.0) * bend(which, weights), 1.0)).xyz, 1.0);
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
};

@vertex
fn boardVs(@location(0) position: vec3f, @location(1) uv: vec2f, @location(2) color: vec4f) -> BoardOut {
  let viewPos = frame.view * vec4f(position, 1.0);
  var o: BoardOut;
  o.pos = frame.proj * viewPos;
  o.uv = uv;
  o.color = color;
  o.fog = select(0.0, (-viewPos.z - frame.fogParams.x) / (frame.fogParams.y - frame.fogParams.x), frame.fogColor.w > 0.5);
  return o;
}

@fragment
fn boardFs(i: BoardOut) -> @location(0) vec4f {
  let t = textureSample(tex, texSampler, i.uv) * i.color;
  if (t.a <= 0.0) {
    discard;
  }
  // What is far away in the fog is not seen, whichever way it is laid on.
  return vec4f(t.rgb, t.a * (1.0 - clamp(i.fog, 0.0, 1.0)));
}
