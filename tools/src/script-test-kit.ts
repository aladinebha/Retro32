/**
 * Helpers for tests that run small scripted games: a minimal project, scripts
 * written inline, and a running game with its cleanup.
 */
import { compileOrThrow, type ScriptedGame, startScriptedGame } from './script-runner.ts';

export interface MiniEntity {
  id: number;
  name: string;
  parent?: number;
  components?: Record<string, unknown>;
}

export interface MiniOptions {
  entities?: MiniEntity[];
  prefabs?: { id: string; name: string; components: Record<string, unknown> }[];
  /** Script assets by id; the source path is `scripts/<id>.ts`. */
  scripts?: string[];
  /** Other assets, for example a sheet of tiles. */
  assets?: Record<string, unknown>[];
  scenes?: { id: string; name: string; entities: MiniEntity[] }[];
  seed?: number;
  /** `settings.input`, for games that need other actions or the pointer. */
  input?: Record<string, unknown>;
  /** The characters and dialogues. */
  story?: Record<string, unknown>;
  /** The variables that the project declares. */
  variables?: Record<string, unknown>[];
  /** The texts that scripts show, by name. */
  texts?: Record<string, string>;
  /** The chapters, quests and endings. */
  progress?: Record<string, unknown>[];
  /** The scenes that play by themselves. */
  cinematics?: Record<string, unknown>[];
  /** A 3D game, with this sky and fog in its only scene. */
  in3d?: Record<string, unknown>;
}

const INPUT = {
  actions: {
    move: { axis: { left: ['ArrowLeft'], right: ['ArrowRight'], up: ['ArrowUp'], down: ['ArrowDown'] } },
    jump: { keys: ['Space'] },
    confirm: { keys: ['Enter'] },
    pause: { keys: ['Escape'] },
  },
};

/** A valid project (2D, if it does not say otherwise) with no art: entities, optional prefabs and scenes, and script assets. */
export function miniProject(o: MiniOptions = {}): string {
  const scenes = o.scenes ?? [
    { id: 'main', name: 'Main', entities: o.entities ?? [{ id: 1, name: 'Camera', components: { Transform2D: {}, Tags: ['camera'] } }] },
  ];
  return JSON.stringify({
    // Only the second version of the format has declared variables and texts.
    schemaVersion: o.variables || o.texts ? 2 : 1,
    engineVersion: '0.1.0',
    id: 'mini',
    name: 'Mini',
    kind: o.in3d ? '3d' : '2d',
    settings: {
      simulation: { fixedStepHz: 60, seed: o.seed ?? 7 },
      ...(o.in3d ? { render3d: 'authentic-3d-retro' } : { render2d: { virtualWidth: 320, virtualHeight: 224, displayAspect: [4, 3] } }),
      input: o.input ?? INPUT,
    },
    assets: [...(o.assets ?? []), ...(o.scripts ?? []).map((id) => ({ id, kind: 'script', source: `scripts/${id}.ts` }))],
    prefabs: o.prefabs,
    story: o.story,
    variables: o.variables,
    texts: o.texts,
    progress: o.progress,
    cinematics: o.cinematics,
    scenes: o.in3d ? scenes.map((scene) => ({ ...scene, environment: o.in3d })) : scenes,
    entryScene: scenes[0]?.id ?? 'main',
  });
}

/** An entity with a script attached. */
export function scripted(id: number, name: string, script: string, extra: Record<string, unknown> = {}, props?: Record<string, unknown>): MiniEntity {
  return { id, name, components: { Transform2D: {}, Script: props ? { script, props } : { script }, ...extra } };
}

/** The input of a step with nothing pressed. */
export const IDLE = { buttons: 0, move: [0, 0] as [number, number], look: [0, 0] as [number, number] };

/** Compiles the given scripts (by asset id) and starts a game with them. */
export async function startMini(
  scripts: Record<string, string>,
  project: MiniOptions = {},
  limits?: Parameters<typeof startScriptedGame>[0]['limits'],
  /** `{ unchecked: true }` skips the compiler's checks and bans, for tests of what the runtime does with a script that got past them. */
  compile?: Parameters<typeof compileOrThrow>[1],
  /** What the game kept when it ended last, and how it begins. */
  how: Pick<Parameters<typeof startScriptedGame>[0], 'record' | 'begin' | 'goesOver'> = {},
): Promise<ScriptedGame> {
  const compiled = await compileOrThrow(
    Object.entries(scripts).map(([id, text]) => ({ id, file: `scripts/${id}.ts`, text })),
    compile,
  );
  return startScriptedGame({ project: miniProject({ ...project, scripts: Object.keys(scripts) }), scripts: compiled, limits, ...how });
}

/** Runs `n` idle steps. */
export function idle(game: ScriptedGame, n = 1): void {
  for (let i = 0; i < n; i++) game.sim.frame([IDLE], undefined);
}
