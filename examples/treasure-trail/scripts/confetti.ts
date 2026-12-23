import { Behavior, rng } from 'retro32';

/** A bit of paper: flies up, sails down, and is gone after a while. */
export default class Confetti extends Behavior<{
  /** How fast it flies up, in pixels per second. @min 0 @max 400 */
  up?: number;
}> {
  right = rng.range(-60, 60);
  down = -rng.range(0.4, 1) * (this.props.up ?? 170);
  left = rng.range(1.5, 3);

  onStart(): void {
    this.entity.playSprite(rng.pick(['red', 'gold', 'blue', 'green']));
  }

  onUpdate(dt: number): void {
    const at = this.entity.transform2D;
    if (!at) return;
    // It falls slowly: the air carries it.
    this.down = Math.min(this.down + 220 * dt, 45);
    at.x += this.right * dt;
    at.y += this.down * dt;
    this.left -= dt;
    if (this.left <= 0) this.entity.destroy();
  }
}
