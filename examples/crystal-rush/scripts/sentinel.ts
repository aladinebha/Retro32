/**
 * The sentinel walks back and forth along the x axis: `range` metres to each side of where it was placed,
 * one round trip every `period` steps. It turns as it goes so it is easy to see.
 */
import { Behavior, math, time } from 'retro32';

export default class Sentinel extends Behavior<{
  /** How far it walks to each side of where it was placed, in metres. @min 0 @max 20 */
  range?: number;
  /** Steps for one round trip; a second has 60. @min 30 @max 1200 */
  period?: number;
}> {
  private originX = 0;

  onStart(): void {
    this.originX = this.entity.transform3D?.x ?? 0;
  }

  onUpdate(): void {
    const t = this.entity.transform3D;
    if (!t) return;
    const phase = (math.TAU * time.tick) / (this.props.period ?? 240);
    t.x = this.originX + (this.props.range ?? 6) * math.sin(phase);
    t.yaw = phase * 2;
  }
}
