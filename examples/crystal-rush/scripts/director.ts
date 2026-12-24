/**
 * The rules of Crystal Rush: collect every crystal before the time runs out (25 seconds, shown at the top).
 * When the game is won or lost the player stops; Enter starts again.
 */
import { audio, Behavior, type Entity, input, vars, world } from 'retro32';

const STEPS_PER_SECOND = 60;

function count(name: string): number {
  const v = vars.get(name);
  return typeof v === 'number' ? v : 0;
}

function digit(e: Entity | undefined, value: number): void {
  const sprite = e?.sprite;
  if (sprite) sprite.frame = Math.max(0, Math.min(value, 9));
}

function visible(e: Entity | undefined, on: boolean): void {
  const sprite = e?.sprite;
  if (sprite) sprite.visible = on;
}

export default class Director extends Behavior<{
  /** Seconds to collect every crystal in. @min 1 @max 99 */
  seconds?: number;
}> {
  private collected: Entity | undefined;
  private total: Entity | undefined;
  private tens: Entity | undefined;
  private ones: Entity | undefined;
  private clear: Entity | undefined;
  private press: Entity | undefined;
  private lose: Entity[] = [];

  onStart(): void {
    this.collected = world.find('HUD collected');
    this.total = world.find('HUD total');
    this.tens = world.find('HUD tens');
    this.ones = world.find('HUD ones');
    this.clear = world.find('HUD clear');
    this.press = world.find('HUD press');
    this.lose = world.withTag('lose-letter');
    vars.set('total', world.withTag('crystal').length);
    vars.set('collected', 0);
    vars.set('hits', 0);
    vars.set('stepsLeft', Math.round((this.props.seconds ?? 25) * STEPS_PER_SECOND));
    vars.set('won', false);
    vars.set('lost', false);
  }

  onUpdate(): void {
    if (vars.get('won') !== true && vars.get('lost') !== true) {
      if (count('collected') >= count('total')) vars.set('won', true);
      else {
        const left = Math.max(0, count('stepsLeft') - 1);
        vars.set('stepsLeft', left);
        if (left === 0) vars.set('lost', true);
      }
      if (vars.get('won') === true || vars.get('lost') === true) {
        const controller = world.find('Player')?.controller3D;
        if (controller) controller.enabled = false;
        audio.music(vars.get('won') === true ? 'victory' : 'defeat');
      }
    }
    const seconds = Math.min(99, Math.ceil(count('stepsLeft') / STEPS_PER_SECOND));
    digit(this.collected, count('collected'));
    digit(this.total, count('total'));
    digit(this.tens, Math.floor(seconds / 10));
    digit(this.ones, seconds % 10);
    const won = vars.get('won') === true;
    const lost = vars.get('lost') === true;
    visible(this.clear, won);
    visible(this.press, won || lost);
    for (const letter of this.lose) visible(letter, lost);
    if ((won || lost) && input.pressed('confirm')) world.reloadScene();
  }
}
