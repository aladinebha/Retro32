/**
 * The rules of Star Catcher: a star falls every `interval` steps from a random place at the top;
 * catch 5 to win, miss 3 and the game is lost. After the end, Jump starts again.
 */
import { audio, Behavior, type Entity, input, rng, time, vars, world } from 'retro32';

const WIN_AT = 5;
const LOSE_AT = 3;

function count(name: string): number {
  const v = vars.get(name);
  return typeof v === 'number' ? v : 0;
}

function digit(e: Entity | undefined, value: number): void {
  const sprite = e?.sprite;
  if (sprite) sprite.frame = Math.min(value, 9);
}

export default class Director extends Behavior<{
  /** Steps from one star to the next; a second has 60. @min 5 @max 300 */
  interval?: number;
}> {
  private caughtHud: Entity | undefined;
  private missesHud: Entity | undefined;
  private banner: Entity | undefined;
  private spawned = 0;

  onStart(): void {
    this.caughtHud = world.find('HUD caught');
    this.missesHud = world.find('HUD misses');
    this.banner = world.find('Clear banner');
    vars.set('caught', 0);
    vars.set('misses', 0);
    vars.set('won', false);
    vars.set('lost', false);
  }

  onUpdate(): void {
    const caught = count('caught');
    const misses = count('misses');
    if (vars.get('won') !== true && vars.get('lost') !== true) {
      if (caught >= WIN_AT) {
        vars.set('won', true);
        audio.music('victory');
      } else if (misses >= LOSE_AT) {
        vars.set('lost', true);
        audio.music('defeat');
      } else if (time.tick % (this.props.interval ?? 45) === 0) {
        world.spawn('star', { x: Math.floor(rng.range(24, 296)), y: -8 });
        this.spawned += 1;
      }
    }
    digit(this.caughtHud, caught);
    digit(this.missesHud, misses);
    const banner = this.banner?.sprite;
    if (banner) banner.visible = vars.get('won') === true;
    if ((vars.get('won') === true || vars.get('lost') === true) && input.pressed('jump')) world.reloadScene();
  }
}
