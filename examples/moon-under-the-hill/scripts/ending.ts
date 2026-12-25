import { audio, Behavior, input, math, progress, saves, vars, world } from 'retro32';

/** The song of the toad: seconds from the beginning, and how high each note is. */
const SONG: readonly (readonly [at: number, pitch: number])[] = [
  [5.6, 1],
  [6, 1.12],
  [6.4, 1.33],
  [7, 1.12],
  [7.4, 1.5],
  [8.2, 1.33],
  [8.6, 1.12],
  [9, 1],
];

/**
 * The end: the moon comes up behind the sea, the words come one after another, and the button begins a new game.
 *
 * There are two endings. Which one it is follows from the quest "quiet-nights", see the map in Story. Words that have the id of an ending as a tag
 * are shown only in that one.
 */
export default class Ending extends Behavior<{
  /** Seconds that the moon takes to come up. @min 1 @max 60 */
  rises?: number;
  /** How high it gets, in pixels from the upper edge. @min 0 @max 200 */
  height?: number;
}> {
  since = 0;
  from: number | undefined;
  /** How many notes of the song were sung. */
  sung = 0;

  onStart(): void {
    // The mouse is home again: that is what both endings wait for.
    vars.set('home', true);
    // There is nothing to go on with any more.
    saves.forget();
    if (!progress.isDone('quiet-nights')) return;
    // The fireflies come to listen.
    for (const [x, y] of [
      [40, 150],
      [84, 176],
      [212, 132],
      [238, 172],
    ] as const)
      world.spawn('firefly', { x, y });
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
    for (const ending of ['the-moon-is-back', 'the-toad-sings'])
      for (const words of world.withTag(ending)) if (words.text2D) words.text2D.visible = this.since > 5.2 && progress.isDone(ending);
    this.sing();
    if (this.since > 4.5 && input.pressed('interact')) world.newGame();
  }

  sing(): void {
    const [at = 0, pitch = 1] = SONG[this.sung] ?? [];
    if (at === 0 || this.since < at || !progress.isDone('the-toad-sings')) return;
    this.sung++;
    audio.play('talk-low', { pitch, volume: 0.8 });
  }
}
