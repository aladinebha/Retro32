import { Behavior, vars, world } from 'retro32';

/** What stands for what: the first sign in the picture is a flower, the second a beetle, and so on. */
const PREFABS = ['flower', 'beetle', 'mushroom', 'fountain'];

/**
 * The map "Things" is painted with signs: a small flower, a small beetle and so on. When the game starts, the real ones come to where the signs are.
 * So a flower or a beetle is put into the level with the same brush as the ground.
 */
export default class Things extends Behavior<{
  /** How many columns of the map are looked at. A level that is longer needs more. @min 1 @max 2000 */
  columns?: number;
  /** How many rows of the map are looked at. @min 1 @max 200 */
  rows?: number;
}> {
  onStart(): void {
    const map = this.entity.tilemap2D;
    if (!map) return;
    map.visible = false;
    /** How many there are of each. They are called "beetle 1", "beetle 2" and so on, from left to right. */
    const counted: Record<string, number> = {};
    for (let column = 0; column < (this.props.columns ?? 200); column++)
      for (let row = 0; row < (this.props.rows ?? 15); row++) {
        const prefab = PREFABS[map.get(column, row)];
        if (!prefab) continue;
        const middle = map.centerOf(column, row);
        const number = (counted[prefab] ?? 0) + 1;
        counted[prefab] = number;
        world.spawn(prefab, { x: middle.x, y: middle.y + map.cellHeight / 2, name: `${prefab} ${number}` });
      }
    vars.set('of', counted.flower ?? 0);
  }
}
