/**
 * Plays a template from outside, step by step, as a person does: with taps, the stick and the buttons. What was done is written down as a replay.
 *
 * A bot can be a script of its own (`bots/<id>.ts`). It then plays in a copy of the game, where it can see everything that a script can see, and
 * says in the variable `bot` what to do next. The replay that comes out of it is played with the real game, which knows nothing of the bot.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { ProjectFile, ReplayFile, StepInput } from '@retro32/runtime';
import { buttonActions, HASH_EVERY, POINTER } from '@retro32/runtime';
import type { ReplaySegment } from '../../../runtime/src/replay.ts';
import { root } from '../runtime-build.ts';
import { compileOrThrow, compileProject, type ScriptedGame, startScriptedGame } from '../script-runner.ts';

/** What is done in a step: nothing, or what a replay can say. */
export type Move = Omit<ReplaySegment, 'steps'>;

type Components = Record<string, Record<string, unknown>>;

export class Player {
  readonly game: ScriptedGame;
  readonly project: ProjectFile;
  readonly path: string;
  readonly inputs: ReplaySegment[] = [];
  readonly hashes: { step: number; hash: string }[] = [];
  /** What the game kept on the way, the newest last. */
  readonly records: string[] = [];
  /** What is so on the way, and after how many steps. */
  readonly checks: { step: number; name: string; assert: Record<string, unknown>[] }[] = [];
  steps = 0;
  readonly #buttons: string[];

  private constructor(game: ScriptedGame, project: ProjectFile, path: string) {
    this.game = game;
    this.project = project;
    this.path = path;
    this.#buttons = buttonActions(project.settings.input);
  }

  /**
   * Starts a game of `examples/`; with its bot, when there is one and it is wanted (maybe with settings), and with something changed in it. With what the
   * game kept when it was played before, it goes on where it was saved, or begins anew when nothing was.
   */
  static async open(
    id: string,
    withBot: boolean | Record<string, unknown> = false,
    { change, record }: { change?: (project: ProjectFile) => void; record?: string | undefined } = {},
  ): Promise<Player> {
    const path = `examples/${id}/project.json`;
    const project = JSON.parse(readFileSync(root + path, 'utf8')) as ProjectFile;
    change?.(project);
    const scripts = await compileProject(root + path);
    const bot = `${root}tools/src/templates/bots/${id}.ts`;
    if (withBot && existsSync(bot)) {
      scripts.push(...(await compileOrThrow([{ id: 'bot', file: 'scripts/bot.ts', text: readFileSync(bot, 'utf8') }])));
      project.variables?.push({ id: 'bot', type: 'any' });
      project.assets?.push({ id: 'bot', kind: 'script', source: 'scripts/bot.ts' });
      for (const scene of project.scenes as { entities: { id: number; name: string; components: object }[] }[]) {
        const id = Math.max(...scene.entities.map((e) => e.id)) + 1;
        scene.entities.push({
          id,
          name: 'Bot',
          components: { Transform2D: {}, Script: { script: 'bot', ...(typeof withBot === 'object' ? { props: withBot } : {}) } },
        });
      }
    }
    return new Player(await startScriptedGame({ project: JSON.stringify(project), scripts, record, begin: 'saved' }), project, path);
  }

  /** Does the same for some steps. */
  play(move: Move = {}, steps = 1): void {
    const input: StepInput = { buttons: 0, move: move.move ?? [0, 0], look: move.look ?? [0, 0] };
    for (const name of move.buttons ?? []) input.buttons |= 1 << this.#buttons.indexOf(name);
    const at = move.press ?? move.pointer;
    if (at) input.pointer = [at[0], at[1], move.press ? POINTER.pressed : POINTER.there];
    for (let i = 0; i < steps; i++) {
      const { record } = this.game.sim.frame([input], undefined);
      if (record !== undefined) this.records.push(record);
      this.steps++;
      if (this.steps % HASH_EVERY === 0) this.hashes.push({ step: this.steps, hash: this.game.sim.hash() });
      const last = this.inputs.at(-1);
      if (last && JSON.stringify({ ...last, steps: 0 }) === JSON.stringify({ steps: 0, ...move })) last.steps++;
      else this.inputs.push({ steps: 1, ...move });
    }
  }

  /** Something that has to be so now, as conditions of a test. The test that is made of this game stops here and looks. */
  check(name: string, assert: Record<string, unknown>[]): void {
    this.checks.push({ step: this.steps, name, assert });
  }

  /** The game variables, the scene and the tick. */
  vars(): Record<string, unknown> {
    return JSON.parse(this.game.sim.status()) as Record<string, unknown>;
  }

  /** The components of the first entity with this name, as they are now. */
  look(name: string): Components | undefined {
    for (let after = 0; ; ) {
      const page = JSON.parse(this.game.sim.inspect({ limit: 500, ...(after ? { after } : {}) })) as {
        entities: { name: string; components: Components }[];
        next?: number;
      };
      const found = page.entities.find((e) => e.name === name);
      if (found || page.next === undefined) return found?.components;
      after = page.next;
    }
  }

  replay(description: string): Omit<ReplayFile, 'project'> {
    const { fixedStepHz, seed } = this.project.settings.simulation;
    const hashes = this.steps % HASH_EVERY === 0 ? this.hashes : [...this.hashes, { step: this.steps, hash: this.game.sim.hash() }];
    return { description, simulation: { fixedStepHz, seed }, inputs: this.inputs, hashes };
  }

  close(): void {
    this.game.cleanup();
  }
}
