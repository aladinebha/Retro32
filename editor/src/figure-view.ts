/**
 * A look at a figure before it is in the project: its triangles with their colours and pictures, seen from any side, in plain pixels. Small and without a
 * graphics card, because the engine only knows what is in the project. What is nearer hides what is behind it, pixel by pixel.
 */
import type { Figure } from '@retro32/importers';
import { type ImageData8, MESH_VERTEX_STRIDE } from '@retro32/renderer/resources';

export interface Look {
  /** Turned about the vertical, and tilted from above, in radians. 0 looks into the face of a figure that looks towards -z. */
  yaw: number;
  tilt: number;
  width: number;
  height: number;
  /** Seen in this box, so that it stays where it is while it moves. */
  box: Figure['box'];
}

const WORDS = MESH_VERTEX_STRIDE / 4;
/** Where the light comes from, seen from the eye. */
const LIGHT = [0.36, 0.64, 0.68] as const;

/** Draws the parts of a figure whose corners are at `corners`. What nothing covers stays clear. */
export function drawFigure(
  figure: Pick<Figure, 'parts'>,
  corners: readonly Float32Array[],
  pictures: readonly (ImageData8 | undefined)[],
  look: Look,
): ImageData8 {
  const { width, height, box } = look;
  const data = new Uint8Array(width * height * 4);
  const depth = new Float32Array(width * height).fill(Number.NEGATIVE_INFINITY);
  const middle = box.min.map((v, i) => (v + (box.max[i] as number)) / 2) as [number, number, number];
  // As large as it is however it is turned, with room for an arm that goes up.
  const [wide, high] = [
    Math.hypot((box.max[0] as number) - (box.min[0] as number), (box.max[2] as number) - (box.min[2] as number)),
    (box.max[1] as number) - (box.min[1] as number),
  ];
  const scale = 0.84 * Math.min(width / Math.max(wide, 1e-6), height / Math.max(high * Math.cos(look.tilt) + wide * Math.sin(look.tilt), 1e-6));
  const [cy, sy, ct, st] = [Math.cos(look.yaw), Math.sin(look.yaw), Math.cos(look.tilt), Math.sin(look.tilt)];

  figure.parts.forEach((part, n) => {
    const { vertices, indices } = part.mesh;
    const places = corners[n] as Float32Array;
    const picture = part.picture === undefined ? undefined : pictures[part.picture];
    const colours = new Uint8Array(vertices.buffer, vertices.byteOffset, vertices.byteLength);
    const count = places.length / 3;
    const seen = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      // The eye is where the figure looks to, at -z: right is -x there.
      const [x, y, z] = [middle[0] - (places[i * 3] as number), (places[i * 3 + 1] as number) - middle[1], middle[2] - (places[i * 3 + 2] as number)];
      const [x1, z1] = [x * cy + z * sy, z * cy - x * sy];
      seen[i * 3] = width / 2 + x1 * scale;
      seen[i * 3 + 1] = height / 2 - (y * ct - z1 * st) * scale;
      seen[i * 3 + 2] = (y * st + z1 * ct) * scale;
    }
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const [a, b, c] = [indices[t] as number, indices[t + 1] as number, indices[t + 2] as number];
      const [ax, ay, az] = [seen[a * 3] as number, seen[a * 3 + 1] as number, seen[a * 3 + 2] as number];
      const [bx, by, bz] = [seen[b * 3] as number, seen[b * 3 + 1] as number, seen[b * 3 + 2] as number];
      const [px, py, pz] = [seen[c * 3] as number, seen[c * 3 + 1] as number, seen[c * 3 + 2] as number];
      // Down is more on a picture: what is seen from its front turns to the left, so its size is negative here.
      const size = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
      if (size === 0 || !Number.isFinite(size) || (size > 0 && !part.doubleSided)) continue;
      const normal = [(by - ay) * (pz - az) - (bz - az) * (py - ay), (bz - az) * (px - ax) - (bx - ax) * (pz - az), size];
      const length = Math.hypot(...normal) || 1;
      const side = size > 0 ? 1 : -1;
      const falls = (side * (-(normal[0] as number) * LIGHT[0] + (normal[1] as number) * LIGHT[1] + (normal[2] as number) * LIGHT[2])) / length;
      const light = part.unlit ? 1 : 0.5 + 0.5 * Math.max(0, falls);
      const [x0, x1] = [Math.max(0, Math.floor(Math.min(ax, bx, px))), Math.min(width - 1, Math.ceil(Math.max(ax, bx, px)))];
      const [y0, y1] = [Math.max(0, Math.floor(Math.min(ay, by, py))), Math.min(height - 1, Math.ceil(Math.max(ay, by, py)))];
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const [qx, qy] = [x + 0.5, y + 0.5];
          const wa = ((bx - qx) * (py - qy) - (by - qy) * (px - qx)) / size;
          const wb = ((px - qx) * (ay - qy) - (py - qy) * (ax - qx)) / size;
          const wc = 1 - wa - wb;
          if (wa < 0 || wb < 0 || wc < 0) continue;
          const at = y * width + x;
          const z = wa * az + wb * bz + wc * pz;
          if (z <= (depth[at] as number)) continue;
          let texel = -1;
          if (picture) {
            const u = wa * (vertices[a * WORDS + 6] as number) + wb * (vertices[b * WORDS + 6] as number) + wc * (vertices[c * WORDS + 6] as number);
            const v = wa * (vertices[a * WORDS + 7] as number) + wb * (vertices[b * WORDS + 7] as number) + wc * (vertices[c * WORDS + 7] as number);
            const [tx, ty] = [Math.floor((u - Math.floor(u)) * picture.width), Math.floor((v - Math.floor(v)) * picture.height)];
            texel = (Math.min(ty, picture.height - 1) * picture.width + Math.min(tx, picture.width - 1)) * 4;
            if ((picture.data[texel + 3] as number) < 128) continue;
          }
          depth[at] = z;
          for (let k = 0; k < 3; k++) {
            const own =
              wa * (colours[a * MESH_VERTEX_STRIDE + 32 + k] as number) +
              wb * (colours[b * MESH_VERTEX_STRIDE + 32 + k] as number) +
              wc * (colours[c * MESH_VERTEX_STRIDE + 32 + k] as number);
            data[at * 4 + k] = own * light * (picture ? (picture.data[texel + k] as number) / 255 : 1);
          }
          data[at * 4 + 3] = 255;
        }
    }
  });
  return { width, height, data };
}
