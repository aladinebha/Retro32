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

// How much each of four places counts, by how far away it is (squared): it falls off as a window over a wave does that goes below nothing a little, which
// keeps an edge sharp.
fn counted(far: vec4f, lobe: f32) -> vec4f {
  let d = min(far, vec4f(1.0 / lobe));
  let wave = 0.4 * d - 1.0;
  let window = lobe * d - 1.0;
  return (1.5625 * wave * wave - 0.5625) * window * window;
}

// A picture is shown larger along its edges and not across them, after an idea of Timothy Lottes (FidelityFX Super Resolution 1): twelve places are looked at, and
// what lies along the edge counts from farther away than what lies across it. Only their green is, which is the most of how bright they are, and the mixed colour
// is made brighter or darker by what comes out of it. Where the four in the middle are nearly the same, there is nothing to be gained.
@fragment
fn enlarged(i: VsOut) -> @location(0) vec4f {
  let own = textureSampleLevel(src, srcSampler, i.uv, 0.0);
  let size = vec2f(textureDimensions(src));
  let p = i.uv * size - 0.5;
  let at = floor(p);
  let f = p - at;
  // Four places at once: below on the left, below on the right, above on the right, above on the left.
  let left = textureGather(1, src, srcSampler, (at + vec2f(0.0, 1.0)) / size);
  let right = textureGather(1, src, srcSampler, (at + vec2f(2.0, 1.0)) / size);
  let middle = vec4f(left.z, right.w, left.y, right.x);
  let low = min(min(middle.x, middle.y), min(middle.z, middle.w));
  let high = max(max(middle.x, middle.y), max(middle.z, middle.w));
  if (high - low < 0.025) {
    return own;
  }
  let up = textureGather(1, src, srcSampler, (at + vec2f(1.0, 0.0)) / size);
  let down = textureGather(1, src, srcSampler, (at + vec2f(1.0, 2.0)) / size);
  // Which way it gets brighter around each of the four in the middle, mixed as they are.
  let much = vec4f((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
  let slope = vec2f(
    dot(vec4f(right.w, right.z, right.x, right.y) - vec4f(left.w, left.z, left.x, left.y), much),
    dot(vec4f(left.y, right.x, down.x, down.y) - vec4f(up.w, up.z, left.z, right.w), much),
  );
  let steep = dot(slope, slope);
  let way = select(slope * inverseSqrt(max(steep, 1e-6)), vec2f(1.0, 0.0), steep < 1e-5);
  // How surely that is an edge: something thin is as dark on its one side as on the other. Edges that lie aslant need it most.
  let edge = 0.5 * min(steep / ((high - low) * (high - low)), 2.0);
  let sure = edge * edge;
  // The edge stands across `way`. What lies along it counts from twice as far, and what lies across one that is aslant from less far.
  let reach = vec2f(1.0 + (1.0 / max(abs(way.x), abs(way.y)) - 1.0) * sure, 1.0 - 0.5 * sure);
  let lobe = 0.5 - 0.29 * sure;
  // How far away a place is, squared, is a sum of three: of its column, of its row, and of both.
  let ww = way * way;
  let rr = reach * reach;
  let x = vec4f(-1.0, 0.0, 1.0, 2.0) - f.x;
  let y = vec4f(-1.0, 0.0, 1.0, 2.0) - f.y;
  let column = x * x * dot(ww, rr);
  let row = y * y * dot(ww.yx, rr);
  let both = y * (2.0 * way.x * way.y * (rr.x - rr.y));
  let outer = counted(vec4f(column.yz + row.x + x.yz * both.x, column.yz + row.w + x.yz * both.w), lobe);
  let first = counted(column + row.y + x * both.y, lobe);
  let second = counted(column + row.z + x * both.z, lobe);
  let sum = dot(outer, vec4f(up.w, up.z, down.x, down.y)) + dot(first, vec4f(left.w, left.z, right.w, right.z)) + dot(second, vec4f(left.x, left.y, right.x, right.y));
  // Never brighter or darker than the four in the middle, so that no edge gets a bright line beside it.
  let green = clamp(sum / dot(outer + first + second, vec4f(1.0)), low, high);
  return vec4f(own.rgb + (green - own.g), 1.0);
}
