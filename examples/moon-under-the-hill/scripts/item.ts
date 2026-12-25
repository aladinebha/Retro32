import { audio, Behavior, type Entity, math, saves, vars, world } from 'retro32';

/** Something that the mouse finds. It is taken by walking onto it. */
export default class Item extends Behavior<{
  /** What it does. "heart" gives a heart back, "more" gives one heart more than before, and every other word is a game variable that becomes true. */
  gives?: string;
  /** The passage of the story that is played when it is taken. */
  says?: string;
  /** Seconds after which it is gone if nobody takes it; 0 for never. @min 0 @max 60 */
  stays?: number;
}> {
  age = 0;
  /** Where it lies: it goes a little up and down there. */
  y = 0;
  taken = false;

  onStart(): void {
    this.y = this.entity.transform2D?.y ?? 0;
    // What was taken before is not there again. Only hearts come back every time.
    const gives = this.props.gives ?? 'heart';
    if (gives !== 'heart' && gives !== 'more' && vars.get(gives) === true) this.entity.destroy();
  }

  onUpdate(dt: number): void {
    const [at, sprite] = [this.entity.transform2D, this.entity.sprite];
    if (!at || !sprite) return;
    this.age += dt;
    if (this.taken) {
      // The mouse holds it up, and then it says what it is.
      const mouse = world.find('Mouse')?.transform2D;
      if (mouse) [at.x, at.y] = [mouse.x, mouse.y - 24];
      sprite.order = 10_000;
      if (this.age < 0.9) return;
      if (this.props.says) world.find('Talk')?.dialogue?.play('island', this.props.says);
      this.entity.destroy();
      return;
    }
    at.y = this.y + math.sin(this.age * 5) * 2;
    sprite.order = Math.round(this.y);
    const left = (this.props.stays ?? 0) - this.age;
    if ((this.props.stays ?? 0) === 0) return;
    // It blinks before it is gone.
    sprite.visible = left > 2 || Math.floor(this.age * 10) % 2 === 0;
    if (left <= 0) this.entity.destroy();
  }

  onTriggerEnter(other: Entity): void {
    if (this.taken || !other.hasTag('mouse')) return;
    const gives = this.props.gives ?? 'heart';
    if (gives === 'heart') {
      audio.play('coin');
      vars.set('hearts', Math.min(Number(vars.get('hearts')) + 1, Number(vars.get('most'))));
      this.entity.destroy();
      return;
    }
    if (gives === 'more') {
      vars.set('most', Number(vars.get('most')) + 1);
      vars.set('hearts', vars.get('most') ?? 3);
    } else vars.set(gives, true);
    vars.set('proud', true);
    saves.save();
    audio.play('power-up');
    this.taken = true;
    this.age = 0;
  }
}
