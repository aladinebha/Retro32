import { audio, Behavior, type Entity, vars, world } from 'retro32';

/** The way out of a garden. It opens as soon as enough flowers are open. */
export default class Gate extends Behavior<{
  /** How many flowers have to be open. @min 0 @max 200 */
  needs?: number;
  /** The scene behind the gate. */
  next?: string;
}> {
  open = false;
  robot: Entity | undefined;

  onUpdate(): void {
    const missing = (this.props.needs ?? 0) - Number(vars.get('flowers'));
    if (missing <= 0 && !this.open) {
      this.open = true;
      audio.play('door', { at: this.entity });
      this.entity.playSprite('opens');
    }
    // What is written above it, for whoever stands in front of it too early.
    vars.set('gate', missing > 0 && this.robot ? `${missing} more ${missing === 1 ? 'flower' : 'flowers'}` : '');
    if (this.open && this.robot?.controller2D?.grounded && vars.get('state') === 'play') {
      vars.set('next', this.props.next ?? world.scene);
      vars.set('state', 'leave');
      audio.play('power-up');
    }
  }

  onTriggerEnter(other: Entity): void {
    if (other.hasTag('robot')) this.robot = other;
  }

  onTriggerExit(other: Entity): void {
    if (other.hasTag('robot')) this.robot = undefined;
  }
}
