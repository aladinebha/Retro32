import { audio, Behavior, type Entity, input, vars, world } from 'retro32';

/** The title: its button begins the story, and a small lantern is lit for every ending that was found. */
export default class Title extends Behavior<{
  /** The scene that the button opens. */
  opens?: string;
}> {
  button: Entity | undefined;

  onStart(): void {
    this.button = world.find('Begin');
    // The lanterns have the tag "found" and are in the order of the endings.
    const lanterns = world.withTag('found');
    let found = 0;
    lanterns.forEach((lantern, i) => {
      const lit = vars.get(`found_${i + 1}`) === true;
      if (lit) found++;
      if (lantern.sprite) lantern.sprite.frame = lit ? 1 : 0;
    });
    vars.set('found', found);
  }

  onUpdate(): void {
    const over = this.button !== undefined && input.pointer.over(this.button);
    if (this.button?.sprite) this.button.sprite.frame = over ? 1 : 0;
    if (input.pressed('confirm') || (input.pointer.pressed && over)) {
      if (vars.get('next') !== (this.props.opens ?? 'story')) audio.play('confirm');
      vars.set('next', this.props.opens ?? 'story');
    }
  }
}
