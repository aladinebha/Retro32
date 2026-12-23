import { Behavior, math, rng, type Tilemap2DAccess, world } from 'retro32';

/** The picture of the garden has every tile twice: dry, and eight numbers further on the same one with water. */
const FRESHER = 8;
/** What may come up on free ground: a tuft, grass, daisies and a fern. */
const PLANTS = [24, 25, 25, 26, 30];

const isDry = (tile: number): boolean => tile >= 0 && tile < 32 && tile % 16 < FRESHER;
/** Ground with grass on it. */
const isTop = (tile: number): boolean => tile % 16 < 4 && tile >= 0 && tile < 16;

/** Water spreads from here through the map "Garden": ring by ring, dry tiles become fresh ones, and new plants come up. */
export default class Ripple extends Behavior<{
  /** How far the water gets, in tiles. @min 1 @max 30 */
  reach?: number;
  /** How fast it spreads, in tiles per second. @min 1 @max 60 */
  speed?: number;
  /** How often a new plant comes up: 0 for never, 1 for wherever there is room. @min 0 @max 1 */
  plants?: number;
}> {
  far = 0;

  onUpdate(dt: number): void {
    const [at, map] = [this.entity.transform2D, world.find('Garden')?.tilemap2D];
    if (!at || !map) return;
    const was = this.far;
    this.far = Math.min(was + (this.props.speed ?? 16) * dt, this.props.reach ?? 6);
    const { column, row } = map.cellAt(at.x, at.y - 8);
    const wide = Math.ceil(this.far);
    for (let r = -wide; r <= wide; r++)
      for (let c = -wide; c <= wide; c++) {
        const away = math.sqrt(c * c + r * r);
        if (away >= was && away < this.far) this.water(map, column + c, row + r);
      }
    if (this.far >= (this.props.reach ?? 6)) this.entity.destroy();
  }

  water(map: Tilemap2DAccess, column: number, row: number): void {
    const tile = map.get(column, row);
    if (!isDry(tile)) return;
    map.set(column, row, tile + FRESHER);
    if (isTop(tile) && map.get(column, row - 1) === -1 && rng.chance(this.props.plants ?? 0.4)) map.set(column, row - 1, rng.pick(PLANTS));
  }
}
