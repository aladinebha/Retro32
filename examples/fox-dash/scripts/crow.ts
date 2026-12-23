import { Behavior, math, time, vars } from 'retro32';

/** Flies to the left, up and down a little. */
export default class Crow extends Behavior<{
  /** Pixels per second. The course counts on 45: a crow that is faster or slower meets the fox somewhere else. @min 0 @max 200 */
  speed?: number;
}> {
  height = 0;

  onStart(): void {
    this.height = this.entity.transform2D?.y ?? 0;
  }

  onUpdate(dt: number): void {
    const at = this.entity.transform2D;
    if (!at || vars.get('state') !== 'run') return;
    at.x -= (this.props.speed ?? 45) * dt;
    at.y = this.height + math.sin(time.seconds * 5) * 2;
  }
}
