import { Behavior } from 'retro32';

/** For dust and sparkles: plays its animation once and is gone. */
export default class Once extends Behavior {
  onSpriteFinished(): void {
    this.entity.destroy();
  }
}
