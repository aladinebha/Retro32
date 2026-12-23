import { Behavior, math, rng, vars } from 'retro32';

/** Shakes the picture when something heavy happens: whoever sets the game variable `shake` to 1 does that, for a third of a second. Following the mouse is done by the camera itself. */
export default class IslandCamera extends Behavior<{
  /** How much it shakes, in pixels. @min 0 @max 20 */
  shake?: number;
}> {
  onUpdate(dt: number): void {
    const camera = this.entity.camera2D;
    if (!camera) return;
    const left = math.clamp(Number(vars.get('shake') ?? 0) - dt * 3, 0, 1);
    vars.set('shake', left);
    const wide = (this.props.shake ?? 4) * left;
    camera.offsetX = left > 0 ? Math.round(rng.range(-1, 1) * wide) : 0;
    camera.offsetY = left > 0 ? Math.round(rng.range(-1, 1) * wide) : 0;
  }
}
