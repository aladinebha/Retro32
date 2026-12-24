import { audio, Behavior, math, vars, world } from 'retro32';

/**
 * The hero. The stick or the arrow keys make it walk, and a button makes it jump. This script chooses the movement that fits, and lets the hero jump higher with
 * every breeze that was found.
 *
 * To change how it moves, open "Movements" in the Inspector. How fast it walks is in "Character controller 3D".
 */
export default class Hero extends Behavior<{
  /** Metres that it jumps before it has found anybody. @min 0.2 @max 6 */
  jump?: number;
  /** Metres that every breeze adds to that. @min 0 @max 2 */
  higher?: number;
  /** Metres a second at which the steps of the walk are as they were made. @min 0.1 @max 20 */
  walkSpeed?: number;
  /** Metres a second at which the steps of the run are as they were made. @min 0.1 @max 40 */
  runSpeed?: number;
}> {
  /** Seconds that are left of being glad. */
  glad = 0;
  stood = true;

  onUpdate(dt: number): void {
    const [body, animation] = [this.entity.controller3D, this.entity.animation];
    if (!body || !animation) return;
    const state = vars.get('state');
    animation.speed = 1;
    // It stands still while somebody talks, on the title, and in the end.
    body.enabled = state === 'play' && !world.find('Talk')?.dialogue?.playing;
    if (!body.enabled) {
      [body.velocityX, body.velocityZ] = [0, 0];
      animation.play(state === 'title' ? 'wave' : state === 'home' ? 'cheer' : state === 'wet' ? 'fall' : 'idle');
      return;
    }

    // From how high it should jump to how fast it has to leave the ground.
    const high = (this.props.jump ?? 1) + (this.props.higher ?? 0.15) * Number(vars.get('found') ?? 0);
    body.jumpSpeed = math.sqrt(2 * body.gravity * high) + (body.gravity * dt) / 2;

    // Whoever makes it glad sets this variable.
    this.glad -= dt;
    if (vars.get('glad') === true) {
      vars.set('glad', false);
      this.glad = 1.1;
    }

    if (body.velocityY > 0 && this.stood) audio.play('jump', { volume: 0.6 });
    if (body.grounded && !this.stood) audio.play('land');
    this.stood = body.grounded;
    if (!body.grounded) {
      animation.play(body.velocityY > 0 ? 'jump' : 'fall');
      return;
    }
    const pace = math.sqrt(body.velocityX * body.velocityX + body.velocityZ * body.velocityZ);
    const [walk, run] = [this.props.walkSpeed ?? 1.1, this.props.runSpeed ?? 3.2];
    if (pace < 0.15) animation.play(this.glad > 0 ? 'cheer' : 'idle');
    else if (pace < (walk + run) / 2) {
      animation.play('walk');
      animation.speed = pace / walk;
    } else {
      animation.play('run');
      animation.speed = pace / run;
    }
  }
}
