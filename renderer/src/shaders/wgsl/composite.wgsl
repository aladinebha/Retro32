// Lays a pass target on the picture, or the picture on the output: with hard pixels, filtered, with its edges smoothed, or larger along its edges.
struct CompositeUniforms {
  rect: vec4f, // x0, y0, x1, y1 in NDC
};
@group(0) @binding(0) var<uniform> u: CompositeUniforms;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var srcSampler: sampler;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> VsOut {
  let corner = vec2f(f32(vi & 1u), f32((vi >> 1u) & 1u));
  var o: VsOut;
  o.pos = vec4f(mix(u.rect.xy, u.rect.zw, corner), 0.0, 1.0);
  o.uv = vec2f(corner.x, 1.0 - corner.y);
  return o;
}

@fragment
fn fs(i: VsOut) -> @location(0) vec4f {
  return textureSample(src, srcSampler, i.uv);
}

// How bright a colour is, from 0 to 2.
fn light(c: vec3f) -> f32 {
  return c.g + 0.5 * (c.r + c.b);
}

fn lightAt(uv: vec2f) -> f32 {
  return light(textureSampleLevel(src, srcSampler, uv, 0.0).rgb);
}

// Edges are smoothed in what is drawn already, after an idea of Timothy Lottes (FXAA): where one side of a place is brighter than the other, the edge between
// them is followed both ways to where it ends. The nearer such an end is, the more of the other side a place gets, as a finer picture would have given it.
@fragment
fn evened(i: VsOut) -> @location(0) vec4f {
  let px = 1.0 / vec2f(textureDimensions(src));
  let own = textureSampleLevel(src, srcSampler, i.uv, 0.0);
  let here = light(own.rgb);
  let n = lightAt(i.uv + vec2f(0.0, -px.y));
  let s = lightAt(i.uv + vec2f(0.0, px.y));
  let w = lightAt(i.uv + vec2f(-px.x, 0.0));
  let e = lightAt(i.uv + vec2f(px.x, 0.0));
  let high = max(here, max(max(n, s), max(w, e)));
  let range = high - min(here, min(min(n, s), min(w, e)));
  if (range < max(0.06, high * 0.125)) {
    return own;
  }
  let nw = lightAt(i.uv + vec2f(-px.x, -px.y));
  let ne = lightAt(i.uv + vec2f(px.x, -px.y));
  let sw = lightAt(i.uv + vec2f(-px.x, px.y));
  let se = lightAt(i.uv + vec2f(px.x, px.y));
  // What stands out from all around it is something thin, or a single point.
  let alone = smoothstep(0.0, 1.0, abs((2.0 * (n + s + w + e) + nw + ne + sw + se) / 12.0 - here) / range);
  let lying = abs(nw + sw - 2.0 * w) + 2.0 * abs(n + s - 2.0 * here) + abs(ne + se - 2.0 * e);
  let standing = abs(nw + ne - 2.0 * n) + 2.0 * abs(w + e - 2.0 * here) + abs(sw + se - 2.0 * s);
  let lies = lying >= standing;
  let before = select(w, n, lies);
  let behind = select(e, s, lies);
  let first = abs(before - here) >= abs(behind - here);
  let other = select(behind, before, first);
  let across = select(vec2f(px.x, 0.0), vec2f(0.0, px.y), lies) * select(1.0, -1.0, first);
  let along = select(vec2f(0.0, px.y), vec2f(px.x, 0.0), lies);
  // Halfway between the two sides, the filter mixes them: where that changes, the edge ends.
  let middle = 0.5 * (here + other);
  let much = 0.25 * abs(other - here);
  let from_ = i.uv + 0.5 * across;
  var step_ = 1.0;
  var a = 0.0;
  var b = 0.0;
  var atA = 0.0;
  var atB = 0.0;
  for (var k = 0; k < 6; k++) {
    let goA = abs(atA) < much;
    let goB = abs(atB) < much;
    if (!goA && !goB) {
      break;
    }
    if (goA) {
      a += step_;
      atA = lightAt(from_ - along * a) - middle;
    }
    if (goB) {
      b += step_;
      atB = lightAt(from_ + along * b) - middle;
    }
    step_ *= 1.5;
  }
  // Only one of the two sides gives way at an end of the edge.
  let end = select(atB, atA, a < b);
  let gives = (here < middle) != (end < 0.0);
  let by = max(select(0.0, 0.5 - min(a, b) / max(a + b, 1.0), gives), alone * alone * 0.75);
  return textureSampleLevel(src, srcSampler, i.uv + across * by, 0.0);
}

fn taken(at: vec2i, last: vec2i) -> vec3f {
  return textureLoad(src, clamp(at, vec2i(0), last), 0).rgb;
}

// Which way it gets brighter around one place, and how surely: what is brighter on both sides of it is no edge.
fn told(up: f32, left: f32, here: f32, right: f32, down: f32) -> vec3f {
  let way = vec2f(right - left, down - up);
  let most = vec2f(max(abs(right - here), abs(here - left)), max(abs(down - here), abs(here - up)));
  let sure = min(abs(way) / max(most, vec2f(1e-5)), vec2f(1.0));
  return vec3f(way, dot(sure, sure));
}

struct Mixed {
  sum: vec3f,
  weight: f32,
};

// A picture is shown larger along its edges and not across them, after an idea of Timothy Lottes (FidelityFX Super Resolution 1): twelve places are looked at, and
// what lies along the edge counts from farther away than what lies across it. Where the four in the middle are nearly the same, there is nothing to be gained.
@fragment
fn enlarged(i: VsOut) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(src));
  let last = size - 1;
  let p = i.uv * vec2f(size) - 0.5;
  let at = vec2i(floor(p));
  let f = p - floor(p);
  let c00 = taken(at, last);
  let c10 = taken(at + vec2i(1, 0), last);
  let c01 = taken(at + vec2i(0, 1), last);
  let c11 = taken(at + vec2i(1, 1), last);
  let l00 = light(c00);
  let l10 = light(c10);
  let l01 = light(c01);
  let l11 = light(c11);
  if (max(max(l00, l10), max(l01, l11)) - min(min(l00, l10), min(l01, l11)) < 0.05) {
    return vec4f(mix(mix(c00, c10, f.x), mix(c01, c11, f.x), f.y), 1.0);
  }
  let a0 = taken(at + vec2i(0, -1), last);
  let a1 = taken(at + vec2i(1, -1), last);
  let b0 = taken(at + vec2i(-1, 0), last);
  let b3 = taken(at + vec2i(2, 0), last);
  let c0 = taken(at + vec2i(-1, 1), last);
  let c3 = taken(at + vec2i(2, 1), last);
  let d0 = taken(at + vec2i(0, 2), last);
  let d1 = taken(at + vec2i(1, 2), last);
  let edge = told(light(a0), light(b0), l00, l10, l01) * (1.0 - f.x) * (1.0 - f.y) + told(light(a1), l00, l10, light(b3), l11) * f.x * (1.0 - f.y) +
    told(l00, light(c0), l01, l11, light(d0)) * (1.0 - f.x) * f.y + told(l10, l01, l11, light(c3), light(d1)) * f.x * f.y;
  let steep = length(edge.xy);
  let way = select(edge.xy / max(steep, 1e-5), vec2f(1.0, 0.0), steep < 0.0055);
  let sure = 0.25 * edge.z * edge.z;
  // The edge stands across `way`. What lies along it counts from twice as far, and what lies across one that is aslant from less far.
  let reach = vec2f(1.0 + (1.0 / max(abs(way.x), abs(way.y)) - 1.0) * sure, 1.0 - 0.5 * sure);
  let lobe = 0.5 - 0.29 * sure;
  var o = Mixed(vec3f(0.0), 0.0);
  o = mixed(o, vec2f(0.0, -1.0) - f, way, reach, lobe, a0);
  o = mixed(o, vec2f(1.0, -1.0) - f, way, reach, lobe, a1);
  o = mixed(o, vec2f(-1.0, 0.0) - f, way, reach, lobe, b0);
  o = mixed(o, vec2f(0.0, 0.0) - f, way, reach, lobe, c00);
  o = mixed(o, vec2f(1.0, 0.0) - f, way, reach, lobe, c10);
  o = mixed(o, vec2f(2.0, 0.0) - f, way, reach, lobe, b3);
  o = mixed(o, vec2f(-1.0, 1.0) - f, way, reach, lobe, c0);
  o = mixed(o, vec2f(0.0, 1.0) - f, way, reach, lobe, c01);
  o = mixed(o, vec2f(1.0, 1.0) - f, way, reach, lobe, c11);
  o = mixed(o, vec2f(2.0, 1.0) - f, way, reach, lobe, c3);
  o = mixed(o, vec2f(0.0, 2.0) - f, way, reach, lobe, d0);
  o = mixed(o, vec2f(1.0, 2.0) - f, way, reach, lobe, d1);
  // Never brighter or darker than the four in the middle, so that no edge gets a bright line beside it.
  return vec4f(clamp(o.sum / o.weight, min(min(c00, c10), min(c01, c11)), max(max(c00, c10), max(c01, c11))), 1.0);
}

// One of the twelve: how much it counts falls off as a window over a wave does that goes below nothing a little, which keeps it sharp.
fn mixed(o: Mixed, off: vec2f, way: vec2f, reach: vec2f, lobe: f32, colour: vec3f) -> Mixed {
  let v = vec2f(dot(off, way), dot(off, vec2f(-way.y, way.x))) * reach;
  let far = min(dot(v, v), 1.0 / lobe);
  let wave = 0.4 * far - 1.0;
  let window = lobe * far - 1.0;
  let much = (1.5625 * wave * wave - 0.5625) * window * window;
  return Mixed(o.sum + colour * much, o.weight + much);
}
