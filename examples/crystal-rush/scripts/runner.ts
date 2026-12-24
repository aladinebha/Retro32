/**
 * The player of Crystal Rush. Touching a crystal collects it; touching the sentinel sends the player back to the
 * start and costs two seconds of the time.
 */
import { audio, Behavior, type Entity, vars } from 'retro32';

const PENALTY_STEPS = 120;

function count(name: string): number {
  const v = vars.get(name);
  return typeof v === 'number' ? v : 0;
}

export default class Runner extends Behavior {
  onStart(): void {
    const at = this.entity.transform3D;
    if (at) vars.set('spawn', [at.x, at.y, at.z]);
  }

  onTriggerEnter(other: Entity): void {
    if (!other.alive || vars.get('won') === true || vars.get('lost') === true) return;
    if (other.hasTag('crystal')) {
      vars.set('collected', count('collected') + 1);
      other.destroy();
      audio.play('coin');
    } else if (other.hasTag('sentinel')) {
      vars.set('hits', count('hits') + 1);
      vars.set('stepsLeft', Math.max(0, count('stepsLeft') - PENALTY_STEPS));
      audio.play('hit');
      this.sendHome();
    }
  }

  private sendHome(): void {
    const spawn = vars.get('spawn');
    const [x = 0, y = 0, z = 0] = Array.isArray(spawn) ? spawn : [];
    this.entity.teleport(x, y, z);
    const c = this.entity.controller3D;
    if (c) {
      c.velocityX = 0;
      c.velocityY = 0;
      c.velocityZ = 0;
    }
  }
}
