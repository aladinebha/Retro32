// Retro 3D scene pass: vertex snapping, Gouraud lighting, affine/perspective
// texture blend, linear fog, colour quantisation and ordered dithering.
struct Frame {
  view: mat4x4f,
  proj: mat4x4f,
  fogColor: vec4f,
  fogParams: vec4f,
  ambient: vec4f,
  lightDir: vec4f,
  lightColor: vec4f,
  style: vec4f,  // snap, affine, colorBits, ditherMode
  style2: vec4f, // ditherStrength, targetW, targetH, 0
};
struct Draw {
  model: mat4x4f,
  normalMat: mat4x4f,
  tint: vec4f,
  flags: vec4f, // unlit, repeats of the texture in a metre
};
@group(0) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(0) var<uniform> draw: Draw;
@group(2) @binding(0) var tex: texture_2d<f32>;
@group(2) @binding(1) var texSampler: sampler;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uvp: vec2f,
  @location(1) uvw: vec3f,
  @location(2) color: vec4f,
  @location(3) fog: f32,
};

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

@vertex
fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) vcolor: vec4f) -> VsOut {
  let world = draw.model * vec4f(position, 1.0);
  let viewPos = frame.view * world;
  var clip = frame.proj * viewPos;
  let res = frame.style2.yz;
  let snap = frame.style.x;
  if (snap > 0.0 && clip.w > 0.0) {
    let px = (clip.xy / clip.w * 0.5 + 0.5) * res;
    let snapped = floor(px / snap + 0.5) * snap;
    clip = vec4f((snapped / res * 2.0 - 1.0) * clip.w, clip.z, clip.w);
  }
  var light = vec3f(1.0);
  if (frame.ambient.w > 0.5 && draw.flags.x < 0.5) {
    let n = normalize((draw.normalMat * vec4f(normal, 0.0)).xyz);
    light = frame.ambient.rgb + frame.lightColor.rgb * max(dot(n, frame.lightDir.xyz), 0.0);
  }
  var laid = uv;
  if (draw.flags.y > 0.0) {
    laid = metres(position, normal) * draw.flags.y;
  }
  var o: VsOut;
  o.pos = clip;
  o.uvp = laid;
  o.uvw = vec3f(laid * clip.w, clip.w);
  o.color = vec4f(vcolor.rgb * draw.tint.rgb * light, vcolor.a * draw.tint.a);
  o.fog = select(0.0, (-viewPos.z - frame.fogParams.x) / (frame.fogParams.y - frame.fogParams.x), frame.fogColor.w > 0.5);
  return o;
}

fn bayer4(p: vec2u) -> f32 {
  var m = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (m[(p.y % 4u) * 4u + (p.x % 4u)] + 0.5) / 16.0;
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
  var c = mix(t.rgb * i.color.rgb, frame.fogColor.rgb, clamp(i.fog, 0.0, 1.0));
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
