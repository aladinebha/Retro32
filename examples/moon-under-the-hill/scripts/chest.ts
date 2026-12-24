import { audio, Behavior, vars, world } from 'retro32';

/** A chest. It is opened once, and is still open when the mouse comes back. */
export default class Chest extends Behavior<{
  /** The prefab that is in it. */
  holds?: string;
  /** The game variable that remembers that it is open. Each chest needs one of its own. */
  keeps?: string;
}> {
  onStart(): void {
    if (vars.get(this.props.keeps ?? 'chest') === true) this.open();
  }

  onUpdate(): void {
    if (vars.get('used') !== this.entity.id) return;
    vars.set('used', 0);
    audio.play('confirm');
    vars.set(this.props.keeps ?? 'chest', true);
    // What is in it comes out where the mouse is, so that the mouse has it.
    const mouse = world.find('Mouse')?.transform2D;
    if (mouse) world.spawn(this.props.holds ?? 'heart', { x: mouse.x, y: mouse.y });
    this.open();
  }

  /** An open chest is another prefab: nothing can be done with it any more, so there is no sign over it. */
  open(): void {
    const at = this.entity.transform2D;
    const open = at ? world.spawn('open-chest', { x: at.x, y: at.y }) : undefined;
    if (open?.sprite && at) open.sprite.order = Math.round(at.y);
    this.entity.destroy();
  }
}
