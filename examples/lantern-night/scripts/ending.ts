import { audio, Behavior, input, saves, vars, world } from 'retro32';

/**
 * The end of a story. The story says which one it is with `[set number 2]` and what it is called with `[set ending "Two more hands"]`.
 *
 * Every ending has a picture with a tag: "ending-1", "ending-2" and so on. For a fourth ending, add a picture with the tag "ending-4" here and
 * another small lantern on the title.
 */
export default class Ending extends Behavior<{
  /**
   * Seconds until a tap goes back to the title, so that nobody leaves by accident.
   * @min 0
   * @max 10
   */
  wait?: number;
  /** The scene that comes after it. */
  opens?: string;
}> {
  since = 0;

  onStart(): void {
    const number = Number(vars.get('number') ?? 1);
    for (const picture of world.withTag('picture')) if (picture.sprite) picture.sprite.visible = picture.hasTag(`ending-${number}`);
    // This variable stays when a new game begins, and the saved game has nothing more to tell.
    vars.set(`found_${number}`, true);
    saves.forget();
    audio.play('magic');
  }

  onUpdate(dt: number): void {
    this.since += dt;
    const ready = this.since > (this.props.wait ?? 1.5);
    const hint = world.find('Go on');
    if (hint?.text2D) hint.text2D.visible = ready && this.since % 1.4 < 1;
    if (ready && (input.pressed('confirm') || input.pointer.pressed)) vars.set('next', this.props.opens ?? 'main');
  }
}
