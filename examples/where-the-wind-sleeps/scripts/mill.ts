import { Behavior, math, vars } from 'retro32';

/** The sails of the mill. Each breeze that was found pushes them a little, and the great wind makes them fly. */
export default class Mill extends Behavior<{
  /** How fast one breeze turns them; 1 is as the movement "turn" was made. @min 0 @max 2 */
  push?: number;
}> {
  onUpdate(dt: number): void {
    const { animation } = this.entity;
    if (!animation) return;
    const wanted = vars.get('state') === 'home' ? 2.5 : (this.props.push ?? 0.12) * Number(vars.get('found') ?? 0);
    animation.speed = math.lerp(animation.speed, wanted, math.clamp(dt * 0.8, 0, 1));
  }
}
