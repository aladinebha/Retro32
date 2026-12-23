import { Behavior, math, vars, world } from 'retro32';

/** Colours that the pictures are multiplied with, and how well the stars can be seen, at each time of the day. */
const TIMES = [
  { sky: 0xffffff, land: 0xffffff, stars: 0 }, // The sun goes down: the pictures as they were drawn.
  { sky: 0x5048c0, land: 0x8088d8, stars: 1 }, // Night.
  { sky: 0xffb4d8, land: 0xe8c0e8, stars: 0.3 }, // Morning.
];

/** Mixes two colours: 0 is the first, 1 is the second. */
const mix = (a: number, b: number, part: number): number => {
  let out = 0;
  for (const shift of [16, 8, 0]) {
    const [from, to] = [(a >> shift) & 255, (b >> shift) & 255];
    out = out * 256 + Math.round(from + (to - from) * part);
  }
  // The last two digits say how solid it is.
  return out * 256 + 255;
};

/** The day goes by as the fox runs: evening, night, morning, and evening again. */
export default class Sky extends Behavior<{
  /** After how many metres it is the next time of the day. @min 20 @max 5000 */
  every?: number;
}> {
  onUpdate(): void {
    const day = Number(vars.get('metres') ?? 0) / (this.props.every ?? 200);
    const [now, next] = [TIMES[Math.floor(day) % TIMES.length], TIMES[(Math.floor(day) + 1) % TIMES.length]];
    if (!now || !next) return;
    // Most of the time nothing changes; the last third is the change to the next one.
    const part = math.clamp(((day % 1) - 0.66) * 3, 0, 1);

    for (const name of ['Sky', 'Far mountains']) this.paint(name, mix(now.sky, next.sky, part));
    for (const name of ['Hills', 'Pines', 'Ground']) this.paint(name, mix(now.land, next.land, part));
    const stars = now.stars + (next.stars - now.stars) * part;
    this.paint('Stars', 0xffffff00 + Math.round(stars * 255));

    // The sun and the moon take turns: one goes down while the other comes up.
    const [sun, moon] = [world.find('Sun')?.transform2D, world.find('Moon')?.transform2D];
    if (sun) sun.y = 84 + stars * 90;
    if (moon) moon.y = 150 - stars * 104;
  }

  paint(name: string, colour: number): void {
    const thing = world.find(name);
    if (thing?.sprite) thing.sprite.tint = colour;
    if (thing?.tilemap2D) thing.tilemap2D.tint = colour;
  }
}
