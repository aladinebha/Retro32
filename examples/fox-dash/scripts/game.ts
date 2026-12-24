import { audio, Behavior, input, rng, time, vars, world } from 'retro32';

type State = 'ready' | 'run' | 'over';

/**
 * The game itself: the title, the run, the end, and again.
 *
 * What is on the screen is decided by tags: an entity with the tag "when-ready", "when-run" or "when-over" is only seen then.
 */
export default class Game extends Behavior {
  shown: State | undefined;
  /** Seconds since the last change, so that a tap that was meant for a jump does not start the next run. */
  since = 0;
  /** The most hearts that the fox had. */
  most = 0;

  onStart(): void {
    if (vars.get('best') === undefined) vars.set('best', 0);
    vars.set('metres', 0);
    // After the first run there is no need for the title: the next one begins at once.
    vars.set('state', vars.get('again') === true ? 'run' : 'ready');
    this.show();
  }

  onUpdate(dt: number): void {
    this.since += dt;
    const state = vars.get('state') as State;
    if (state === 'ready' && input.pressed('jump')) {
      // The moment of the first tap decides which forest it is. Without this, the first run would be the same one every time.
      rng.stir(time.tick);
      vars.set('state', 'run');
    }
    if (state === 'over' && this.since > 0.6 && input.pressed('jump')) {
      vars.set('again', true);
      world.reloadScene();
    }
    this.show();
  }

  show(): void {
    const state = vars.get('state') as State;
    if (state !== this.shown) {
      this.shown = state;
      this.since = 0;
      if (state === 'over') {
        audio.music('defeat');
        const metres = Number(vars.get('metres'));
        vars.set('record', metres > Number(vars.get('best')) ? 'A new record!' : `Best: ${vars.get('best')} m`);
        vars.set('best', Math.max(metres, Number(vars.get('best'))));
      }
      for (const one of ['ready', 'run', 'over'])
        for (const thing of world.withTag(`when-${one}`)) {
          if (thing.text2D) thing.text2D.visible = one === state;
          if (thing.sprite) thing.sprite.visible = one === state;
        }
    }
    // The hearts: full ones for what is left, dark ones for what was lost, and none for what the fox never had.
    const left = Number(vars.get('hearts') ?? 0);
    this.most = Math.max(this.most, left);
    world.withTag('heart').forEach((heart, i) => {
      if (!heart.sprite) return;
      heart.sprite.visible = state !== 'ready' && i < this.most;
      heart.sprite.frame = i < left ? 8 : 9;
    });
  }
}
