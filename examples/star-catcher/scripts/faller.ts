/** A star: falls at a steady speed; one that reaches the ground is a miss. When the game is over the stars stay where they are. */
import { audio, Behavior, vars } from 'retro32';

function over(): boolean {
  return vars.get('won') === true || vars.get('lost') === true;
}

const GROUND = 186;

export default class Faller extends Behavior<{
  /** How fast a star falls, in pixels per second. @min 0 @max 400 */
  speed?: number;
}> {
  onUpdate(dt: number): void {
    const at = this.entity.transform2D;
    if (!at || over()) return;
    at.y += (this.props.speed ?? 70) * dt;
    if (at.y >= GROUND) {
      const misses = vars.get('misses');
      vars.set('misses', (typeof misses === 'number' ? misses : 0) + 1);
      this.entity.destroy();
      audio.play('lose', { volume: 0.6 });
    }
  }
}
