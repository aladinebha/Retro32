import { Behavior } from 'retro32';

/** For dust, drops of water and what is left of a beetle: plays its animation once and is gone. */
export default class Once extends Behavior {
  onSpriteFinished(): void {
    this.entity.destroy();
  }
}
