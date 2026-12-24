import { audio, Behavior, type Entity, vars, world } from 'retro32';

/** A fountain. It begins to run when the robot comes by. It fills the robot's hearts, and the robot comes back here after a fall. */
export default class Fountain extends Behavior {
  runs = false;

  onTriggerEnter(other: Entity): void {
    const at = this.entity.transform2D;
    if (!at || !other.hasTag('robot')) return;
    vars.set('backX', at.x);
    vars.set('backY', at.y);
    vars.set('hearts', vars.get('most') ?? 3);
    if (this.runs) return;
    this.runs = true;
    audio.play('splash');
    this.entity.playSprite('runs');
    world.spawn('ripple', { x: at.x, y: at.y });
  }
}
