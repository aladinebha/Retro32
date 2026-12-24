import { audio, Behavior, type Entity, vars, world } from 'retro32';

const COLOURS = ['rose', 'sun', 'sky'] as const;

/** A flower without water. When the robot comes by, it opens, and the garden around it gets its colours back. */
export default class Flower extends Behavior {
  open = false;

  onTriggerEnter(other: Entity): void {
    const at = this.entity.transform2D;
    if (!at || this.open || !other.hasTag('robot')) return;
    this.open = true;
    audio.play('magic', { at: this.entity, pitch: 1 + (Number(vars.get('flowers')) % 6) * 0.08 });
    vars.set('flowers', Number(vars.get('flowers')) + 1);
    // Its place says which colour it has, so flowers next to each other are different ones.
    this.entity.playSprite(`opens-${COLOURS[Math.floor(at.x / 16) % COLOURS.length]}`);
    world.spawn('drops', { x: at.x, y: at.y - 16 });
    world.spawn('ripple', { x: at.x, y: at.y });
  }
}
