import { Behavior, vars, world } from 'retro32';

/** The sign over whatever the button would do something with. The mouse says in `front` which thing that is. */
export default class Mark extends Behavior<{
  /** How far above the thing it is, in pixels. @min 0 @max 100 */
  above?: number;
}> {
  onUpdate(): void {
    const [at, sprite] = [this.entity.transform2D, this.entity.sprite];
    const thing = world.get(Number(vars.get('front') ?? 0))?.transform2D;
    if (!at || !sprite) return;
    sprite.visible = thing !== undefined && vars.get('state') === 'play' && world.find('Talk')?.dialogue?.playing !== true;
    if (thing) this.entity.teleport(thing.x, thing.y - (this.props.above ?? 34));
  }
}
