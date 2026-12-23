import { Behavior, vars, world } from 'retro32';

/** Tiles that one can stand on, in the picture of the garden: the ground, and the pipes and bricks. */
const isSolid = (tile: number): boolean => (tile >= 0 && tile < 16) || (tile >= 32 && tile < 38);

/** A beetle of rust. It walks to and fro, and turns around where the ground ends or where something is in its way. */
export default class Beetle extends Behavior<{
  /** Pixels per second. @min 0 @max 200 */
  speed?: number;
}> {
  /** -1 to the left, 1 to the right. */
  way = -1;

  onUpdate(dt: number): void {
    const [at, sprite, map] = [this.entity.transform2D, this.entity.sprite, world.find('Garden')?.tilemap2D];
    if (!at || !sprite || !map || vars.get('state') !== 'play') return;
    const next = map.cellAt(at.x + this.way * 10, at.y - 4);
    const tile = map.get(next.column, next.row);
    // Plants are no obstacle, but everything from the pipes on is one: also the thorns.
    const free = !isSolid(tile) && tile < 32 && isSolid(map.get(next.column, next.row + 1));
    if (free) at.x += this.way * (this.props.speed ?? 26) * dt;
    else this.way = -this.way;
    sprite.flipX = this.way > 0;
  }
}
