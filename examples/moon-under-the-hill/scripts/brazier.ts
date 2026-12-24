import { audio, Behavior, vars, world } from 'retro32';

/** A bowl for fire. When all of them burn, the game variable `light` is true, and that opens the way to the king. */
export default class Brazier extends Behavior {
  onUpdate(): void {
    const used = vars.get('used') === this.entity.id;
    if (used) vars.set('used', 0);
    // Whoever comes back finds them as they were left.
    if (used) audio.play('magic', { at: this.entity });
    if (used || vars.get('light') === true) this.burn();
  }

  /** A burning bowl is another prefab: nothing can be done with it any more, so there is no sign over it. */
  burn(): void {
    const at = this.entity.transform2D;
    if (!at) return;
    const fire = world.spawn('fire', { x: at.x, y: at.y, name: this.entity.name });
    if (fire?.sprite) fire.sprite.order = Math.round(at.y);
    vars.set('lit', Number(vars.get('lit')) + 1);
    if (vars.get('lit') === vars.get('fires')) vars.set('light', true);
    this.entity.destroy();
  }
}
