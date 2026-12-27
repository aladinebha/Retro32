/**
 * Which assets each scene of a project needs, and which scenes can come next. A page uses it to have the pictures and sounds of a scene ready
 * before the player gets there, and to let go of what is far away.
 *
 * It is found by reading, not by understanding: a scene needs whatever is called by its name anywhere in it, in the prefabs, dialogues,
 * characters and cinematics that it names, and in the text of its scripts. That finds a little too much and hardly ever too little. What a
 * script puts together while it runs ("tree-" and a number) cannot be found; such a picture is loaded when it is first drawn (`SceneArt`).
 */
import type { ProjectFile } from './project.ts';

type Json = Record<string, unknown>;

/** Something with a name in the project. */
type Named =
  | { kind: 'asset'; id: string; data: Json }
  | { kind: 'script'; id: string; data: Json }
  /** A prefab, dialogue, character or cinematic. */
  | { kind: 'part'; data: Json }
  | { kind: 'scene'; id: string };

interface Found {
  /** Ids of assets, in the order in which they were found. */
  assets: Set<string>;
  /** Ids of scenes that are named in it. */
  scenes: Set<string>;
}

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const records = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);

export class SceneMap {
  /** The ids of all scenes, in the order of the project. */
  readonly scenes: readonly string[];
  private readonly project: Json;
  private readonly scripts: ReadonlyMap<string, string>;
  private readonly names = new Map<string, Named[]>();
  private readonly found = new Map<string, Found>();
  private readonly words = new Map<string, readonly string[]>();
  private readonly art: readonly string[];

  /** `scripts` has the text of the scripts by their asset ids: as it was written, or compiled. */
  constructor(project: ProjectFile, scripts: ReadonlyMap<string, string> = new Map()) {
    this.project = project as unknown as Json;
    this.scripts = scripts;
    const add = (id: unknown, named: Named): void => {
      if (typeof id === 'string') this.names.set(id, [...(this.names.get(id) ?? []), named]);
    };
    const assets = records(this.project.assets);
    for (const data of assets) {
      const id = String(data.id);
      add(id, { kind: data.kind === 'script' ? 'script' : 'asset', id, data });
    }
    const story = isObject(this.project.story) ? this.project.story : {};
    for (const list of [this.project.prefabs, story.characters, story.dialogues, this.project.cinematics])
      for (const data of records(list)) add(data.id, { kind: 'part', data });
    const scenes = records(this.project.scenes).map((s) => String(s.id));
    for (const id of scenes) add(id, { kind: 'scene', id });
    this.scenes = scenes;
    // A recorded line that nothing names belongs to another language.
    this.art = assets.filter((a) => a.kind !== 'script' && a.group !== 'voice').map((a) => String(a.id));
  }

  /** The assets that a scene names, without those that are only in the scenes after it. */
  needs(scene: string): ReadonlySet<string> {
    return this.read(scene).assets;
  }

  /** The scenes that a scene names: the player can go there from it. */
  next(scene: string): readonly string[] {
    return [...this.read(scene).scenes];
  }

  /**
   * All other assets, the ones that are needed soonest first: those of the scenes that come next, then those of the scenes after them, then those of
   * scenes that nothing leads to, and at the end those that nobody names.
   */
  after(scene: string): string[] {
    const own = this.needs(scene);
    const seen = new Set([scene]);
    const order = [scene];
    for (let i = 0; i < order.length; i++)
      for (const id of this.next(order[i] as string)) {
        if (seen.has(id)) continue;
        seen.add(id);
        order.push(id);
      }
    const out = new Set<string>();
    for (const id of [...order.slice(1), ...this.scenes.filter((s) => !seen.has(s))]) for (const asset of this.needs(id)) if (!own.has(asset)) out.add(asset);
    for (const asset of this.art) if (!own.has(asset)) out.add(asset);
    return [...out];
  }

  private read(scene: string): Found {
    let found = this.found.get(scene);
    if (found) return found;
    found = { assets: new Set(), scenes: new Set() };
    this.found.set(scene, found);
    const visited = new Set<Named>();
    const walk = (v: unknown): void => {
      if (typeof v === 'string') name(v);
      else if (Array.isArray(v)) {
        // Tiles, places and keys: thousands of numbers, and no names in them.
        if (typeof v[0] === 'number' && typeof v[v.length - 1] === 'number') return;
        for (const item of v) walk(item);
      } else if (isObject(v)) for (const item of Object.values(v)) walk(item);
    };
    const name = (word: string): void => {
      for (const named of this.names.get(word) ?? []) {
        if (visited.has(named)) continue;
        visited.add(named);
        if (named.kind === 'scene') {
          if (named.id !== scene) found.scenes.add(named.id);
          continue;
        }
        if (named.kind === 'script') for (const w of this.wordsOf(named.id)) name(w);
        if (named.kind === 'asset') found.assets.add(named.id);
        walk(named.data);
      }
    };
    walk(records(this.project.scenes).find((s) => s.id === scene));
    for (const film of records(this.project.cinematics)) if (film.scene === scene) walk(film);
    return found;
  }

  /** The names of the project that are in the text of a script. What stands between two quotes is among the pieces, whatever else is. */
  private wordsOf(script: string): readonly string[] {
    let words = this.words.get(script);
    if (!words) {
      words = [...new Set((this.scripts.get(script) ?? '').split(/["'`]/))].filter((w) => this.names.has(w));
      this.words.set(script, words);
    }
    return words;
  }
}
