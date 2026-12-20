/** The spark that pops where a coin was collected: gone when its animation ends. */
import { Behavior } from 'retro32';

export default class Sparkle extends Behavior {
  onAnimationFinished(): void {
    this.entity.destroy();
  }
}
