import { Behavior, input, math, saves, time, vars, world } from 'retro32';

/** The colour of the curtain, without how solid it is. */
const NIGHT = 0x0b0e2000;

/**
 * What is around the mouse: the title, the hearts, the clock, and the curtain that closes and opens when the mouse goes somewhere else.
 *
 * The variable `state` is "play"; "way" while the mouse goes to another place; and "back" when it has no hearts left.
 *
 * The game is saved when the mouse comes to another place, and when it has found or opened something (see "item" and "door"). What is saved are the
 * variables and the way that it came by last.
 */
export default class Game extends Behavior {
  /** How far the curtain is closed: 0 is open, 1 is shut. */
  curtain = 1;
  /** Seconds since the mouse stopped playing. */
  since = 0;

  onStart(): void {
    if (vars.get('begun') !== true) this.begin();
    vars.set('state', 'play');
    vars.set('used', 0);
    vars.set('front', 0);
    vars.set('hurtBy', 0);
    // Not at the very beginning: a new game takes the place of a saved one only when the mouse has got somewhere.
    if (world.entered !== '') saves.save();
  }

  /** A new game: nothing is found yet, and nothing is open. */
  begin(): void {
    vars.set('begun', true);
    vars.set('started', false);
    vars.set('place', '');
    vars.set('seconds', 0);
    vars.set('slimes', 0);
    vars.set('falls', 0);
    for (const one of ['needle', 'key', 'light', 'free', 'met', 'asked', 'hill_open', 'stone_open', 'chest_open']) vars.set(one, false);
    vars.delete('hearts');
  }

  onUpdate(dt: number): void {
    const state = vars.get('state');
    if (state === 'play') this.play(dt);
    else {
      this.since += dt;
      if (this.since > (state === 'way' ? 0.4 : 1.2)) this.leave(state === 'back');
    }
    const shut = state === 'way' || (state === 'back' && this.since > 0.7);
    this.curtain = math.clamp(this.curtain + (shut ? dt : -dt) * 3, 0, 1);
    this.show();
  }

  play(dt: number): void {
    this.since = 0;
    const move = input.axis('move');
    if (move.x !== 0 || move.y !== 0 || input.pressed('interact')) vars.set('started', true);
    if (vars.get('started') === true) vars.set('seconds', Number(vars.get('seconds')) + dt);
  }

  /** To the next scene; or, without hearts, to the beginning of this one. What the mouse has found stays with it. */
  leave(back: boolean): void {
    if (this.curtain < 1) return;
    if (back) {
      vars.set('hearts', vars.get('most') ?? 3);
      vars.set('falls', Number(vars.get('falls')) + 1);
    }
    const all = Math.floor(Number(vars.get('seconds')));
    vars.set('clock', `${Math.floor(all / 60)}:${String(all % 60).padStart(2, '0')}`);
    // It comes out where the way leads to, or where it came into this scene.
    if (back) world.reloadScene();
    else world.loadScene(String(vars.get('next')), String(vars.get('place') || '') || undefined);
  }

  show(): void {
    const curtain = world.find('Curtain')?.sprite;
    if (curtain) curtain.tint = NIGHT + Math.round(this.curtain * 255);
    for (const words of world.withTag('title')) if (words.text2D) words.text2D.visible = vars.get('started') !== true;
    const [hearts, most] = [Number(vars.get('hearts')), Number(vars.get('most'))];
    world.withTag('heart-sign').forEach((heart, i) => {
      if (!heart.sprite) return;
      heart.sprite.visible = i < most && vars.get('started') === true;
      heart.sprite.frame = i < hearts ? 0 : 1;
      // The last heart beats.
      const size = i === 0 && hearts === 1 && time.tick % 40 < 8 ? 1.25 : 1;
      if (heart.transform2D) [heart.transform2D.scaleX, heart.transform2D.scaleY] = [size, size];
    });
    // What the mouse has with it: the signs are called like the variables.
    for (const sign of world.withTag('has')) if (sign.sprite) sign.sprite.visible = vars.get(sign.name) === true;
  }
}
