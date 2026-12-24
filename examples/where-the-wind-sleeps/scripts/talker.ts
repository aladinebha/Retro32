import { Behavior, math, vars, world } from 'retro32';

/** Somebody who has something to say to a hero who comes near. What it is stands in the Story tab, and may depend on what the hero has found. */
export default class Talker extends Behavior<{
  /** The passage of the story that begins. */
  says?: string;
  /** How near the hero has to come, in metres. @min 0.5 @max 20 */
  near?: number;
}> {
  /** Nothing is said again before the hero has gone away and come back. */
  ready = true;

  onUpdate(dt: number): void {
    const [me, somebody, talk] = [this.entity.transform3D, world.find('Hero'), world.find('Talk')?.dialogue];
    const hero = somebody?.transform3D;
    if (!me || !hero || !talk) return;
    const [dx, dz] = [hero.x - me.x, hero.z - me.z];
    const [far, near] = [math.sqrt(dx * dx + dz * dz), this.props.near ?? 1.8];
    if (far < near * 4) {
      // The short way round to the hero.
      const turn = math.atan2(-dx, -dz) - me.yaw;
      me.yaw += math.atan2(math.sin(turn), math.cos(turn)) * math.clamp(dt * 6, 0, 1);
    }
    if (far > near * 2) this.ready = true;
    // Whoever is in the air lands first.
    if (!this.ready || far > near || vars.get('state') !== 'play' || talk.playing || !somebody.controller3D?.grounded) return;
    this.ready = false;
    talk.play('island', this.props.says ?? 'ama');
  }
}
