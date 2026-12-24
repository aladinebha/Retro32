/** The player: walks left and right along the ground and catches the stars that fall on it. */
import { audio, Behavior, type Entity, input, math, vars } from 'retro32';

const LEFT = 16;
const RIGHT = 304;

export default class Catcher extends Behavior<{
  /** How fast the catcher walks, in pixels per second. @min 0 @max 400 */
  speed?: number;
}> {
  onUpdate(dt: number): void {
    const at = this.entity.transform2D;
    if (!at) return;
    const over = vars.get('won') === true || vars.get('lost') === true;
    const axis = over ? 0 : input.axis('move').x;
    at.x = math.clamp(at.x + axis * (this.props.speed ?? 140) * dt, LEFT, RIGHT);
    this.entity.playSprite(axis === 0 ? 'idle' : 'walk');
    const sprite = this.entity.sprite;
    if (sprite && axis !== 0) sprite.flipX = axis < 0;
    if (sprite && vars.get('lost') === true) sprite.tint = 0xff6060ff;
  }

  onTriggerEnter(other: Entity): void {
    if (!other.alive || !other.hasTag('star')) return;
    if (vars.get('won') === true || vars.get('lost') === true) return;
    const caught = vars.get('caught');
    vars.set('caught', (typeof caught === 'number' ? caught : 0) + 1);
    other.destroy();
    audio.play('coin-sound');
  }
}
