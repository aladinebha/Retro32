import { Behavior, math, rng, vars, world } from 'retro32';

/** Goes along with the robot: a little ahead of it, and not up and down with every jump. */
export default class GardenCamera extends Behavior<{
  /** How far it looks ahead, in pixels. @min 0 @max 120 */
  ahead?: number;
  /** How much the picture shakes when the robot is hurt, in pixels. @min 0 @max 20 */
  shake?: number;
}> {
  lead = 0;
  height: number | undefined;

  onUpdate(dt: number): void {
    const [me, camera, robot] = [this.entity.transform2D, this.entity.camera2D, world.find('Robot')];
    const [at, body] = [robot?.transform2D, robot?.controller2D];
    if (!me || !camera || !at || !body) return;
    const ahead = this.props.ahead ?? 28;
    this.lead = math.lerp(this.lead, body.facingLeft ? -ahead : ahead, math.clamp(dt * 3, 0, 1));
    me.x = at.x + this.lead;

    // It moves up and down when the robot stands on something, or when it is about to leave the picture.
    const wanted = at.y - 36;
    this.height ??= wanted;
    if (body.grounded) this.height = math.lerp(this.height, wanted, math.clamp(dt * 6, 0, 1));
    this.height = math.clamp(this.height, wanted - 40, wanted + 56);
    me.y = this.height;

    // `shake` is a game variable: whoever sets it to 1 shakes the picture, for a third of a second.
    const left = Math.max(Number(vars.get('shake') ?? 0) - dt * 3, 0);
    if (left > 0 || camera.offsetX !== 0 || camera.offsetY !== 0) {
      const wide = (this.props.shake ?? 4) * left;
      camera.offsetX = Math.round(rng.range(-1, 1) * wide);
      camera.offsetY = Math.round(rng.range(-1, 1) * wide);
    }
    vars.set('shake', left);
  }
}
