import { Behavior, math, vars } from 'retro32';

/** A picture of the garden with water, in front of the same one without. The more flowers are open, the more is seen of it. */
export default class Fresh extends Behavior<{
  /** Seconds that it takes to change. @min 0.1 @max 20 */
  slow?: number;
}> {
  share = 0;

  onUpdate(dt: number): void {
    const sprite = this.entity.sprite;
    if (!sprite) return;
    const wanted = Number(vars.get('flowers')) / Math.max(Number(vars.get('of')), 1);
    this.share = math.lerp(this.share, wanted, math.clamp(dt / (this.props.slow ?? 1), 0, 1));
    // White, so the picture keeps its colours; the last two digits of a tint say how solid it is.
    sprite.tint = 0xffffff00 + Math.round(this.share * 255);
  }
}
