import { Behavior, input, world } from 'retro32';

/** The button with two arrows: hold it (or the key S) to hurry through lines that you know. It stops where there is something to choose. */
export default class Hurry extends Behavior<{
  /**
   * Presses in a second. A line takes two: one that shows all of it, and one that goes on.
   * @min 1
   * @max 60
   */
  speed?: number;
}> {
  wait = 0;

  onUpdate(dt: number): void {
    const held = input.down('hurry') || (input.pointer.down && input.pointer.over(this.entity));
    if (this.entity.sprite) this.entity.sprite.frame = held ? 1 : 0;
    this.wait -= dt;
    const story = world.find('Story')?.dialogue;
    if (!held || !story || this.wait > 0 || story.moment !== 'line') return;
    story.next();
    this.wait = 1 / (this.props.speed ?? 20);
  }
}
