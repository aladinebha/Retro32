import { Behavior, math, rng } from 'retro32';

/** A small light that flies around its place, and goes on and off. */
export default class Firefly extends Behavior<{
  /** How far it flies from its place, in pixels. @min 0 @max 200 */
  far?: number;
}> {
  x = 0;
  y = 0;
  /** Where it is on its way, which is another one for each. */
  way = 0;

  onStart(): void {
    this.x = this.entity.transform2D?.x ?? 0;
    this.y = this.entity.transform2D?.y ?? 0;
    this.way = rng.range(0, 100);
  }

  onUpdate(dt: number): void {
    const [at, sprite] = [this.entity.transform2D, this.entity.sprite];
    if (!at || !sprite) return;
    this.way += dt;
    const far = this.props.far ?? 18;
    at.x = this.x + math.sin(this.way * 0.7) * far + math.sin(this.way * 1.9) * far * 0.3;
    at.y = this.y - 8 + math.cos(this.way * 0.9) * far * 0.6 + math.sin(this.way * 2.3) * far * 0.2;
    sprite.visible = math.sin(this.way * 1.7) > -0.6;
  }
}
