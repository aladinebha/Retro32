import { audio, Behavior, type Entity, vars } from 'retro32';

/** Whoever lands on it is thrown up high. */
export default class Mushroom extends Behavior<{
  /** How strong it is: the speed at which it throws, in pixels per second. @min 0 @max 1200 */
  power?: number;
}> {
  onTriggerEnter(other: Entity): void {
    const body = other.controller2D;
    if (!body || body.velocityY <= 0) return;
    body.velocityY = -(this.props.power ?? 470);
    body.grounded = false;
    body.coyote = 0;
    // The robot asks for this: letting go of the jump button does not end a flight from a mushroom.
    vars.set('thrown', true);
    this.entity.playSprite('throws');
    audio.play('jump', { pitch: 0.7 });
  }
}
