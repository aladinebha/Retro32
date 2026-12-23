import { Behavior } from 'retro32';

/** For what is there only for a moment, such as leaves, drops and the needle: plays its animation once and is gone. */
export default class Once extends Behavior {
  onSpriteFinished(): void {
    this.entity.destroy();
  }
}
