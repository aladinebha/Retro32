import { Behavior, math, vars, world } from 'retro32';

/**
 * A black picture over everything. It opens when a scene begins, and closes before the next one.
 *
 * To change the scene, set the variable "next" to its name: `vars.set('next', 'story')` in a script, or `[set next "ending"]` in a story.
 */
export default class Curtain extends Behavior<{
  /**
   * Seconds that it takes to open, and to close.
   * @min 0
   * @max 5
   */
  seconds?: number;
}> {
  /** 0 is open, 1 is closed. */
  dark = 1;

  onUpdate(dt: number): void {
    const next = vars.get('next');
    const closes = typeof next === 'string' && next !== '';
    const step = dt / Math.max(this.props.seconds ?? 0.6, dt);
    this.dark = math.clamp(this.dark + (closes ? step : -step), 0, 1);
    // The last two digits of a tint say how solid it is.
    if (this.entity.sprite) this.entity.sprite.tint = 0xffffff00 + Math.round(this.dark * 255);
    if (closes && this.dark === 1) {
      vars.set('next', '');
      world.loadScene(next);
    }
  }
}
