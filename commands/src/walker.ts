/** The script that `character.create` gives to a character that the player moves. It belongs to the project from then on, to be read and changed. */
export const WALKER_SCRIPT = `/**
 * Shows what a 3D character is doing: it stands, walks, runs, jumps or falls. The character is moved by its CharacterController3D (its speed and how high
 * it jumps are there); this script only chooses the movement that fits, and plays the steps as fast as the character goes, so that its feet do not slide.
 */
import { Behavior, math } from 'retro32';

export default class Walker extends Behavior<{
  /** Metres a second at which the steps of the walk are as they were made. @min 0.1 @max 20 */
  walkSpeed?: number;
  /** Metres a second at which the steps of the run are as they were made. @min 0.1 @max 40 */
  runSpeed?: number;
}> {
  onUpdate(): void {
    const body = this.entity.controller3D;
    const animation = this.entity.animation;
    if (!body || !animation) return;

    if (!body.grounded) {
      animation.speed = 1;
      // An animal has no movement for falling: it stays as it jumped.
      if (body.velocityY > 0 || !animation.play('fall')) animation.play('jump');
      return;
    }

    const pace = math.sqrt(body.velocityX * body.velocityX + body.velocityZ * body.velocityZ);
    const walk = this.props.walkSpeed ?? 1.4;
    const run = this.props.runSpeed ?? 4.1;
    if (pace < 0.15) {
      animation.speed = 1;
      animation.play('idle');
    } else if (pace < (walk + run) / 2) {
      animation.speed = pace / walk;
      animation.play('walk');
    } else {
      animation.speed = pace / run;
      animation.play('run');
    }
  }
}
`;
