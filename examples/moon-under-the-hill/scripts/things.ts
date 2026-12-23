import { Behavior, vars, world } from 'retro32';

/** What stands for what: the first sign in the picture is a slime, the second the golden slime, and so on. */
const PREFABS = ['slime', 'golden-slime', 'brazier', 'lantern', 'firefly'];

/**
 * The map "Things" is painted with signs: a small slime, a small lantern and so on. When the game starts, the real ones come to where the signs are.
 * So a slime is put into a scene with the same brush as the ground.
 */
export default class Things extends Behavior<{
  /** How many columns of the map are looked at. @min 1 @max 400 */
  columns?: number;
  /** How many rows of the map are looked at. @min 1 @max 400 */
  rows?: number;
}> {
  onStart(): void {
    const map = this.entity.tilemap2D;
    if (!map) return;
    map.visible = false;
    /** How many there are of each. They are called "slime 1", "slime 2" and so on, from the top to the bottom. */
    const counted: Record<string, number> = {};
    for (let row = 0; row < (this.props.rows ?? 40); row++)
      for (let column = 0; column < (this.props.columns ?? 44); column++) {
        const prefab = PREFABS[map.get(column, row)];
        if (!prefab) continue;
        // The golden slime does not come back when the mouse has its key.
        if (prefab === 'golden-slime' && vars.get('key') === true) continue;
        const middle = map.centerOf(column, row);
        const number = (counted[prefab] ?? 0) + 1;
        counted[prefab] = number;
        const made = world.spawn(prefab, { x: middle.x, y: middle.y + map.cellHeight / 2, name: `${prefab} ${number}` });
        if (made?.sprite) made.sprite.order = Math.round(middle.y + map.cellHeight / 2);
      }
    vars.set('fires', counted.brazier ?? 0);
    vars.set('lit', 0);
  }
}
