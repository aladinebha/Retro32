import { Behavior, math, vars, world } from 'retro32';

/** Darkness with a hole in it, which goes along with the mouse. With each fire that burns, it gets a little lighter. */
export default class Dark extends Behavior<{
  /** How dark it is before a fire burns: 0 is bright, 1 is black. @min 0 @max 1 */
  most?: number;
  /** How dark it is when all of them burn. @min 0 @max 1 */
  least?: number;
}> {
  now = -1;

  onUpdate(dt: number): void {
    const [at, sprite, mouse] = [this.entity.transform2D, this.entity.sprite, world.find('Mouse')?.transform2D];
    if (!at || !sprite || !mouse) return;
    at.x = mouse.x;
    at.y = mouse.y - 10;
    const lit = Number(vars.get('lit') ?? 0) / Math.max(Number(vars.get('fires') ?? 0), 1);
    const [most, least] = [this.props.most ?? 1, this.props.least ?? 0.3];
    const wanted = vars.get('free') === true ? 0 : most + (least - most) * lit;
    this.now = this.now < 0 ? wanted : math.lerp(this.now, wanted, math.clamp(dt * 2, 0, 1));
    sprite.tint = 0xffffff00 + Math.round(this.now * 255);
  }
}
