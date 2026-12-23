import { Behavior, rng, vars, world } from 'retro32';

/** Goes along with the fox, but not up and down with it, and shakes when the fox stumbles. */
export default class FoxCamera extends Behavior<{
  /** How far the fox is left of the middle, in pixels: more shows more of what is coming. @min 0 @max 140 */
  ahead?: number;
  /** How much the picture shakes when the fox stumbles, in pixels. @min 0 @max 20 */
  shake?: number;
}> {
  onUpdate(dt: number): void {
    const [me, camera, fox] = [this.entity.transform2D, this.entity.camera2D, world.find('Fox')?.transform2D];
    if (!me || !camera || !fox) return;
    me.x = fox.x + (this.props.ahead ?? 96);

    // `shake` is a game variable: whoever sets it to 1 shakes the picture, for a third of a second.
    const left = Math.max(Number(vars.get('shake') ?? 0) - dt * 3, 0);
    if (left > 0 || camera.offsetX !== 0) {
      const wide = (this.props.shake ?? 5) * left;
      camera.offsetX = Math.round(rng.range(-1, 1) * wide);
      camera.offsetY = Math.round(rng.range(-1, 1) * wide);
    }
    vars.set('shake', left);
  }
}
