import { Behavior, vars, world } from 'retro32';

/** For everybody who has something to say, and for everything that can be read. It needs the tag "thing", too. */
export default class Talk extends Behavior<{
  /** The passage of the story that is played when the button is pressed in front of it. */
  says?: string;
}> {
  onUpdate(): void {
    if (vars.get('used') !== this.entity.id) return;
    vars.set('used', 0);
    world.find('Talk')?.dialogue?.play('island', this.props.says ?? 'toad');
  }
}
