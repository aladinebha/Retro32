import { Behavior, world } from 'retro32';

/** Something that shines: it puts light around itself. */
export default class Lamp extends Behavior<{
  /** The prefab of the light. A larger or a red light is another prefab like it. */
  glow?: string;
  /** How far above the ground the light is, in pixels. @min 0 @max 100 */
  above?: number;
}> {
  onStart(): void {
    const at = this.entity.transform2D;
    if (at) world.spawn(this.props.glow ?? 'glow', { x: at.x, y: at.y - (this.props.above ?? 20) });
  }
}
