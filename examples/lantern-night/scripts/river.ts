import { Behavior, type Entity, math, rng, world } from 'retro32';

/** The prefab "lantern" has every paper in five sizes. */
const PAPERS = 4;
const SIZES = 5;

interface Lantern {
  entity: Entity;
  /** 0 is in front, 1 is so far away that it cannot be seen any more. */
  way: number;
  /** Left (-1) or right (1) of the middle of the river. */
  side: number;
  paper: number;
}

/** Lanterns that float away on the river, from the front to where the water meets the sky. */
export default class River extends Behavior<{
  /**
   * How many lanterns float there.
   * @min 0
   * @max 60
   */
  count?: number;
  /**
   * Seconds until a lantern is out of sight.
   * @min 4
   * @max 120
   */
  seconds?: number;
}> {
  lanterns: Lantern[] = [];
  seconds = 0;

  onStart(): void {
    const count = this.props.count ?? 14;
    for (let i = 0; i < count; i++) {
      const entity = world.spawn('lantern', { x: 0, y: 0 });
      if (entity) this.lanterns.push({ entity, way: i / count, side: rng.range(-1, 1), paper: i % PAPERS });
    }
  }

  onUpdate(dt: number): void {
    this.seconds += dt;
    for (const [i, one] of this.lanterns.entries()) {
      one.way += dt / (this.props.seconds ?? 26);
      if (one.way > 1) {
        one.way = 0;
        one.side = rng.range(-1, 1);
      }
      // What is far away is small, high up in the picture, slow, and near the middle.
      const near = (1 - one.way) * (1 - one.way);
      const { transform2D, sprite } = one.entity;
      if (!transform2D || !sprite) continue;
      transform2D.x = 128 + one.side * (16 + near * 120) + math.sin(this.seconds * 0.9 + i) * 3 * near;
      transform2D.y = 111 + near * 138;
      sprite.frame = one.paper * SIZES + Math.min(SIZES - 1, Math.floor(near * SIZES * 1.2));
      sprite.order = Math.round(near * 100);
    }
  }
}
