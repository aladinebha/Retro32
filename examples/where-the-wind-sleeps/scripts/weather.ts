import { Behavior, math, vars, world } from 'retro32';

type Colour = readonly [red: number, green: number, blue: number];
/** The colours in the fog, and those when the wind is awake. */
const FOG: Colour = [147, 167, 180];
const SKY: Colour = [126, 196, 232];
const HAZE: Colour = [196, 226, 232];
const DULL: Colour = [201, 210, 218];
const SUNNY: Colour = [255, 240, 206];
const SHADE: Colour = [102, 116, 138];
const WARM: Colour = [124, 134, 160];

/** How far the camera is from the hero: the fog begins behind the hero, not in front. */
const CAMERA = 8;

const mix = (a: Colour, b: Colour, part: number): number => {
  const [r, g, blue] = a.map((v, i) => Math.round(math.lerp(v, b[i] ?? v, part))) as [number, number, number];
  return ((r << 24) | (g << 16) | (blue << 8) | 255) >>> 0;
};

/** The weather. Every breeze that was found blows some of the fog away. When the wind wakes up, the rest of it goes, and the sun comes out. */
export default class Weather extends Behavior<{
  /** Metres that one can see at the beginning. @min 1 @max 200 */
  see?: number;
  /** Metres that every breeze adds to that. @min 0 @max 100 */
  further?: number;
}> {
  far: number | undefined;
  sun = 0;

  onUpdate(dt: number): void {
    const [sky, light] = [world.environment, this.entity.light];
    const awake = vars.get('state') === 'home';
    const wanted = awake ? 170 : (this.props.see ?? 8) + (this.props.further ?? 4) * Number(vars.get('found') ?? 0);
    this.far = math.lerp(this.far ?? wanted, wanted, math.clamp(dt * (awake ? 0.8 : 1.6), 0, 1));
    sky.fogNear = CAMERA + this.far * 0.1;
    sky.fogFar = CAMERA + this.far;

    // The more breezes there are, the more blue is in the grey.
    const bright = awake ? 1 : 0.4 * (Number(vars.get('found') ?? 0) / math.clamp(Number(vars.get('all') ?? 1), 1, 1000));
    this.sun = math.lerp(this.sun, bright, math.clamp(dt * 0.9, 0, 1));
    sky.clearColor = mix(FOG, SKY, this.sun);
    sky.fogColor = mix(FOG, HAZE, this.sun);
    if (!light) return;
    light.color = mix(DULL, SUNNY, this.sun);
    light.ambient = mix(SHADE, WARM, this.sun);
  }
}
