/** A star: falls at a steady speed; one that reaches the ground is a miss. When the game is over the stars stay where they are. */
import { Behavior, vars } from 'retro32';

function over(): boolean {
  return vars.get('won') === true || vars.get('lost') === true;
}

const GROUND = 186;

export default class Faller extends Behavior {
  onUpdate(dt: number): void {
    const at = this.entity.transform2D;
    if (!at || over()) return;
    const speed = typeof this.props.speed === 'number' ? this.props.speed : 70;
    at.y += speed * dt;
    if (at.y >= GROUND) {
      const misses = vars.get('misses');
      vars.set('misses', (typeof misses === 'number' ? misses : 0) + 1);
      this.entity.destroy();
    }
  }
}
