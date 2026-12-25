import { Behavior, input, math, saves, time, vars, world } from 'retro32';

/** The end: everything is in flower, the words come one after another, and the jump button begins a new game. */
export default class Ending extends Behavior {
  since = 0;

  onStart(): void {
    // There is nothing to go on with any more.
    saves.forget();
  }

  onUpdate(dt: number): void {
    this.since += dt;
    const curtain = world.find('Curtain')?.sprite;
    if (curtain) curtain.tint = 0x1b143000 + Math.round(math.clamp(1 - this.since * 2, 0, 1) * 255);
    world.withTag('words').forEach((words, i) => {
      if (words.text2D) words.text2D.visible = this.since > 0.6 + i * 0.7;
    });
    // The robot jumps for joy.
    const robot = world.find('Robot');
    if (robot?.controller2D?.grounded && time.tick % 90 === 0) robot.controller2D.velocityY = -200;
    robot?.playSprite(robot.controller2D?.grounded ? 'wait' : 'glad');
    if (this.since > 1.5 && input.pressed('jump')) {
      vars.set('started', false);
      world.loadScene('main');
    }
  }
}
