import { Behavior, math, vars, world } from 'retro32';

/** The great wind. She sleeps until the hero stands in front of her with enough of her little ones. */
export default class Wind extends Behavior<{
  /** How many of her little ones have to be there to wake her. @min 0 @max 40 */
  needs?: number;
  /** How near the hero has to come, in metres. @min 1 @max 30 */
  near?: number;
}> {
  /** Whether the hero was told already that somebody is missing. */
  told = false;

  onUpdate(): void {
    const [me, somebody] = [this.entity.transform3D, world.find('Hero')];
    const hero = somebody?.transform3D;
    if (!me || !hero || vars.get('state') !== 'play') return;
    const [dx, dy, dz] = [hero.x - me.x, hero.y - me.y, hero.z - me.z];
    if (math.sqrt(dx * dx + dy * dy + dz * dz) > (this.props.near ?? 6)) {
      this.told = false;
      return;
    }
    if (!somebody.controller3D?.grounded) return;
    if (Number(vars.get('found')) >= (this.props.needs ?? 5)) {
      vars.set('state', 'home');
      this.entity.animation?.play('wake');
    } else if (!this.told) {
      this.told = true;
      world.find('Talk')?.dialogue?.play('island', 'asleep');
    }
  }
}
