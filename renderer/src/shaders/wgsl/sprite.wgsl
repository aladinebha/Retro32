// 2D sprite pass: vertices arrive in virtual pixels (y down).
struct SpriteUniforms {
  virtualSize: vec4f,
};
@group(0) @binding(0) var<uniform> u: SpriteUniforms;
@group(1) @binding(0) var atlas: texture_2d<f32>;
@group(1) @binding(1) var atlasSampler: sampler;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) color: vec4f,
};

fn placed(p: vec2f) -> vec4f {
  return vec4f(p.x / u.virtualSize.x * 2.0 - 1.0, 1.0 - p.y / u.virtualSize.y * 2.0, 0.0, 1.0);
}

@vertex
fn vs(@location(0) p: vec2f, @location(1) uv: vec2f, @location(2) color: vec4f) -> VsOut {
  var o: VsOut;
  o.pos = placed(p);
  o.uv = uv;
  o.color = color;
  return o;
}

@fragment
fn fs(i: VsOut) -> @location(0) vec4f {
  let t = textureSample(atlas, atlasSampler, i.uv) * i.color;
  if (t.a <= 0.0) {
    discard;
  }
  return t;
}

// Sprites that are drawn larger or smaller than they are: each knows its place on its sheet, so that nothing of its neighbours shines in.
struct SmoothOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) color: vec4f,
  @location(2) @interpolate(flat) rect: vec4u,
};

@vertex
fn smoothVs(@location(0) p: vec2f, @location(1) uv: vec2f, @location(2) color: vec4f, @location(3) rect: vec4u) -> SmoothOut {
  return SmoothOut(placed(p), uv, color, rect);
}

fn pixel(p: vec2i, rect: vec4u) -> vec4f {
  let t = textureLoad(atlas, clamp(p, vec2i(rect.xy), vec2i(rect.zw) - 1), 0);
  return vec4f(t.rgb * t.a, t.a);
}

@fragment
fn smoothFs(i: SmoothOut) -> @location(0) vec4f {
  var p = i.uv * vec2f(textureDimensions(atlas));
  let w = max(fwidth(p), vec2f(1e-5));
  if (u.virtualSize.z < 0.5) {
    // Hard pixels whose edges are as wide as one pixel of the screen.
    let seam = floor(p + 0.5);
    p = seam + clamp((p - seam) / w, vec2f(-0.5), vec2f(0.5));
  }
  let q = p - 0.5;
  let c = vec2i(floor(q));
  let f = q - floor(q);
  let top = mix(pixel(c, i.rect), pixel(c + vec2i(1, 0), i.rect), f.x);
  let bottom = mix(pixel(c + vec2i(0, 1), i.rect), pixel(c + vec2i(1, 1), i.rect), f.x);
  let t = mix(top, bottom, f.y);
  if (t.a <= 0.0) {
    discard;
  }
  return vec4f(t.rgb / t.a, t.a) * i.color;
}
