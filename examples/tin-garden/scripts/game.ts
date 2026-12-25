import { Behavior, input, math, saves, time, vars, world } from 'retro32';

/**
 * What is around the robot: the title, the hearts, the clock, and the curtain that closes and opens when the robot goes somewhere else.
 *
 * The variable `state` is "play"; "back" while the robot is brought back to the last fountain; and "leave" when it goes through a gate.
 */
export default class Game extends Behavior<{
  /** Whether a new game begins with this scene. The flowers and the time are counted from here. */
  first?: boolean;
}> {
  /** How far the curtain is closed: 0 is open, 1 is shut. */
  curtain = 1;
  /** Seconds since the robot stopped playing. */
  since = 0;

  onStart(): void {
    if (this.props.first ?? false) {
      vars.set('seconds', 0);
      vars.set('allFlowers', 0);
      vars.set('allOf', 0);
      vars.set('falls', 0);
      vars.set('started', false);
    } else saves.save(); // Whoever goes on later begins with this garden.
    vars.set('flowers', 0);
    vars.set('state', 'play');
  }

  onUpdate(dt: number): void {
    const state = vars.get('state');
    if (state === 'play') this.play(dt);
    else {
      this.since += dt;
      if (state === 'leave') this.leave();
      else this.back();
    }
    const wanted = state === 'play' || this.since < (state === 'leave' ? 0.9 : 0.3) ? 0 : 1;
    this.curtain = math.clamp(this.curtain + (wanted === 1 ? dt : -dt) * 3, 0, 1);
    this.show();
  }

  play(dt: number): void {
    this.since = 0;
    const move = input.axis('move');
    if (move.x !== 0 || input.pressed('jump')) vars.set('started', true);
    if (vars.get('started') === true) vars.set('seconds', Number(vars.get('seconds')) + dt);
  }

  /** Behind the shut curtain, the robot is put next to the last fountain. */
  back(): void {
    if (this.since < 0.8) return;
    const robot = world.find('Robot');
    robot?.teleport(Number(vars.get('backX')), Number(vars.get('backY')));
    if (robot?.controller2D) robot.controller2D.velocityY = 0;
    if (Number(vars.get('hearts')) <= 0) vars.set('hearts', vars.get('most') ?? 3);
    vars.set('falls', Number(vars.get('falls')) + 1);
    vars.set('state', 'play');
  }

  leave(): void {
    if (this.since < 1.4) return;
    vars.set('allFlowers', Number(vars.get('allFlowers')) + Number(vars.get('flowers')));
    vars.set('allOf', Number(vars.get('allOf')) + Number(vars.get('of')));
    const all = Math.floor(Number(vars.get('seconds')));
    vars.set('clock', `${Math.floor(all / 60)}:${String(all % 60).padStart(2, '0')}`);
    world.loadScene(String(vars.get('next')));
  }

  show(): void {
    const curtain = world.find('Curtain')?.sprite;
    if (curtain) curtain.tint = 0x1b143000 + Math.round(this.curtain * 255);
    for (const words of world.withTag('title')) if (words.text2D) words.text2D.visible = vars.get('started') !== true;
    const [hearts, most] = [Number(vars.get('hearts')), Number(vars.get('most'))];
    world.withTag('heart').forEach((heart, i) => {
      if (!heart.sprite) return;
      heart.sprite.visible = i < most;
      heart.sprite.frame = i < hearts ? 0 : 1;
      // The last heart beats.
      const size = i === 0 && hearts === 1 && time.tick % 40 < 8 ? 1.25 : 1;
      if (heart.transform2D) [heart.transform2D.scaleX, heart.transform2D.scaleY] = [size, size];
    });
  }
}
