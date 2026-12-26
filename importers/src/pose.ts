/** Where the corners of a figure are at a moment of a movement, worked out as the engine does it: for a look at it before it is in a game. */
import { MESH_VERTEX_STRIDE } from '@retro32/renderer/resources';
import type { Figure, FigureTrack } from './figure.ts';
import { matrixOf, times, turnBy, turnOf } from './space.ts';

const WORDS = MESH_VERTEX_STRIDE / 4;
const AXES = ['x', 'y', 'z'] as const;

function valueAt(keys: FigureTrack['keys'], t: number): number {
  let [low, high] = [0, keys.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((keys[mid] as readonly [number, number])[0] <= t) low = mid + 1;
    else high = mid;
  }
  const [a, b] = [keys[low - 1], keys[low]];
  if (!a || !b) return (a ?? b)?.[1] ?? 0;
  return a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
}

/** The places of the corners of each part, three numbers for each corner. Without a clip as the figure stands at rest. */
export function posedCorners(figure: Figure, clip: number | undefined, time: number): Float32Array[] {
  const tracks = new Map<string, Map<string, FigureTrack['keys']>>();
  for (const { target, property, keys } of figure.clips[clip ?? -1]?.tracks ?? []) {
    const own = tracks.get(target) ?? new Map<string, FigureTrack['keys']>();
    tracks.set(target, own.set(property, keys));
  }
  const world: number[][] = [];
  const at = new Map<string, number[]>();
  for (const thing of figure.things) {
    const own = tracks.get(thing.name);
    const three = (what: string, still: number): [number, number, number] =>
      AXES.map((a) => {
        const keys = own?.get(`${what}.${a}`);
        return keys ? valueAt(keys, time) : still;
      }) as [number, number, number];
    const [move, turn, size] = [three('position', 0), three('rotation', 0), three('scale', 1)];
    const place = matrixOf({
      position: thing.position.map((v, i) => v + (move[i] as number)),
      rotation: own ? turnBy(thing.rotation, turnOf(turn)) : thing.rotation,
      scale: thing.scale.map((v, i) => v * (size[i] as number)),
    });
    const m = thing.parent < 0 ? place : times(world[thing.parent] as number[], place);
    world.push(m);
    at.set(thing.name, m);
  }
  return figure.parts.map(({ mesh: { vertices, skin }, bones, thing }) => {
    const count = vertices.length / WORDS;
    const out = new Float32Array(count * 3);
    const put = (m: readonly number[], v: number, share: number): void => {
      const [x, y, z] = [vertices[v * WORDS] as number, vertices[v * WORDS + 1] as number, vertices[v * WORDS + 2] as number];
      for (let r = 0; r < 3; r++)
        out[v * 3 + r] =
          (out[v * 3 + r] as number) + share * ((m[r] as number) * x + (m[4 + r] as number) * y + (m[8 + r] as number) * z + (m[12 + r] as number));
    };
    if (!skin) {
      const m = world[thing] ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      for (let v = 0; v < count; v++) put(m, v, 1);
      return out;
    }
    const joints = bones.map((b, i) => times(at.get(b) as number[], skin.rest.subarray(i * 16, i * 16 + 16)));
    for (let v = 0; v < count; v++)
      for (let k = 0; k < 4; k++) {
        const share = skin.bends[v * 8 + 4 + k] as number;
        if (share > 0) put(joints[skin.bends[v * 8 + k] as number] as number[], v, share / 255);
      }
    return out;
  });
}
