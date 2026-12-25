import { audio, Behavior, saves, vars, world } from 'retro32';

/** A door that is shut. When it opens, it is taken away: what one sees behind it is a picture of its own, "Way in". */
export default class Door extends Behavior<{
  /** The game variable that opens it when it is true: "key" when somebody has the key, "light" when all the fires burn. */
  needs?: string;
  /** The game variable that remembers that it is open. Each door needs one of its own. */
  keeps?: string;
  /** The passage of the story that is played as long as it stays shut. */
  says?: string;
  /** The prefab that shows how it opens. */
  opening?: string;
  /** Whether it opens by itself as soon as it can. */
  alone?: boolean;
}> {
  onStart(): void {
    if (vars.get(this.props.keeps ?? 'open') === true) this.entity.destroy();
  }

  onUpdate(): void {
    const used = vars.get('used') === this.entity.id;
    if (used) vars.set('used', 0);
    const can = vars.get(this.props.needs ?? 'key') === true;
    if (can && (used || (this.props.alone ?? false))) this.open();
    else if (used) world.find('Talk')?.dialogue?.play('island', this.props.says ?? 'locked');
  }

  open(): void {
    const at = this.entity.transform2D;
    vars.set(this.props.keeps ?? 'open', true);
    saves.save();
    vars.set('shake', 0.6);
    audio.play('door-sound');
    if (at) world.spawn(this.props.opening ?? 'door-opens', { x: at.x, y: at.y });
    this.entity.destroy();
  }
}
