import { Behavior, input, math, saves, vars, world } from 'retro32';

/** The end: the moon comes up behind the sea, the words come one after another, and the button begins a new game. */
export default class Ending extends Behavior<{
  /** Seconds that the moon takes to come up. @min 1 @max 60 */
  rises?: number;
  /** How high it gets, in pixels from the upper edge. @min 0 @max 200 */
  height?: number;
}> {
  since = 0;
  from: number | undefined;

  onStart(): void {
    // There is nothing to go on with any more.
    saves.forget();
  }

  onUpdate(dt: number): void {
    this.since += dt;
    const curtain = world.find('Curtain')?.sprite;
    if (curtain) curtain.tint = 0x0b0e2000 + Math.round(math.clamp(1 - this.since * 1.5, 0, 1) * 255);

    // It is fast at first and slow in the end.
    const part = math.clamp((this.since - 0.5) / (this.props.rises ?? 6), 0, 1);
    const up = 1 - (1 - part) * (1 - part);
    const [moon, light, shine] = [world.find('Moon')?.transform2D, world.find('Moonlight'), world.find('Shine')?.sprite];
    if (moon) {
      this.from ??= moon.y;
      moon.y = math.lerp(this.from, this.props.height ?? 58, up);
      if (light?.transform2D) light.transform2D.y = moon.y;
    }
    if (shine) shine.tint = 0xffffff00 + Math.round(math.clamp(up * 1.6 - 0.5, 0, 1) * 255);

    world.withTag('words').forEach((words, i) => {
      if (words.text2D) words.text2D.visible = this.since > 4 + i * 0.8;
    });
    if (this.since > 4.5 && input.pressed('interact')) {
      vars.set('begun', false);
      world.loadScene('main');
    }
  }
}
