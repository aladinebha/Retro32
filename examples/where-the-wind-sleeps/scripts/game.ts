import { audio, Behavior, input, math, saves, vars, world } from 'retro32';

/**
 * What is around the hero: the title, the clock, the curtain that closes when the hero falls into the water, and the words at the end.
 *
 * The variable `state` is "title", "play", "wet" while the hero is brought back to the land, and "home" when the wind is awake. In `row` are the
 * breezes that were found, in their order. The game is saved with every breeze (see "breeze"), so a game that goes on has some in it.
 */
export default class Game extends Behavior<{
  /** How low the hero may get before the sea takes it, in metres. @min -100 @max 100 */
  deep?: number;
}> {
  /** Seconds since `state` changed. */
  since = 0;
  state = '';
  curtain = 1;
  /** Where the hero stood a moment ago, and a moment before that. */
  dry = [
    [0, 0, 0],
    [0, 0, 0],
  ];
  next = 0;

  onStart(): void {
    const row = (vars.get('row') as number[] | undefined) ?? [];
    vars.set('row', row);
    vars.set('found', row.length);
    vars.set('all', world.withTag('breeze').length);
    vars.set('state', row.length > 0 ? 'play' : 'title');
    if (row.length === 0) vars.set('seconds', 0);
  }

  onUpdate(dt: number): void {
    // For the story: Ama says something else when nobody is missing.
    vars.set('missing', Number(vars.get('all')) - Number(vars.get('found')));
    const state = String(vars.get('state'));
    this.since = state === this.state ? this.since + dt : 0;
    this.state = state;
    if (state === 'title' && this.since > 0.3 && input.pressed('jump')) vars.set('state', 'play');
    if (state === 'play') this.play(dt);
    if (state === 'wet') this.wet();
    if (state === 'home') this.home();

    this.curtain = math.clamp(this.curtain + (state === 'wet' ? dt : -dt) * 2.5, 0, 1);
    const curtain = world.find('Curtain')?.sprite;
    if (curtain) curtain.tint = 0x93a7b400 + Math.round(this.curtain * 255);
    for (const words of world.withTag('title')) if (words.text2D) words.text2D.visible = state === 'title';
    for (const one of world.withTag('count')) {
      const seen = state === 'play' && Number(vars.get('found')) > 0;
      if (one.text2D) one.text2D.visible = seen;
      if (one.sprite) one.sprite.visible = seen;
    }
  }

  play(dt: number): void {
    vars.set('seconds', Number(vars.get('seconds')) + dt);
    const hero = world.find('Hero');
    const [at, body] = [hero?.transform3D, hero?.controller3D];
    if (!at || !body) return;
    if (at.y < (this.props.deep ?? -1.2)) {
      vars.set('state', 'wet');
      audio.play('splash');
      return;
    }
    // Twice a second it is noted where the hero stands. The last place but one is not at the very edge.
    this.next -= dt;
    if (!body.grounded || at.y < 0 || this.next > 0) return;
    this.next = 0.5;
    this.dry = [this.dry[1] ?? [0, 0, 0], [at.x, at.y, at.z]];
  }

  wet(): void {
    if (this.since < 0.6) return;
    const [x = 0, y = 0, z = 0] = this.dry[0] ?? [];
    const hero = world.find('Hero');
    hero?.teleport(x, y, z);
    if (hero?.controller3D) [hero.controller3D.velocityX, hero.controller3D.velocityY, hero.controller3D.velocityZ] = [0, 0, 0];
    this.dry = [
      [x, y, z],
      [x, y, z],
    ];
    vars.set('state', 'play');
  }

  home(): void {
    if (this.since === 0) {
      audio.music('victory');
      // There is nothing to go on with any more.
      saves.forget();
      const all = Math.floor(Number(vars.get('seconds')));
      vars.set('clock', `${Math.floor(all / 60)}:${String(all % 60).padStart(2, '0')}`);
    }
    world.withTag('end').forEach((words, i) => {
      if (words.text2D) words.text2D.visible = this.since > 3.5 + i;
    });
    if (this.since > 6 && input.pressed('jump')) {
      vars.set('row', []);
      world.reloadScene();
    }
  }
}
