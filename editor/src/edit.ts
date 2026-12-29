/**
 * What the person's actions mean as commands. Every method here is one gesture (a field edited, a button pressed) and
 * makes one change to undo, through the editor host's `call`: nothing here touches the project another way. A command
 * that fails (the project would not be valid) is told to the person in a message; the project stays as it was, and the
 * method says so by returning false or undefined.
 */
import { type CellEdit, idOf, type Json, type JsonObject, lookOfMesh, storyOf } from '@retro32/commands';
import type { ProgressKind } from '@retro32/protocol/progress';
import type { Keep, VariableKind, VariableValue } from '@retro32/protocol/variables';
import { base64OfBytes } from '@retro32/runtime';
import { ASSET_ID, assetIdFor, assetUses, lostPalette, planNewEntity, planUseOn, whoUses } from './asset-model.ts';
import { grownCollider } from './collider-model.ts';
import { CallError, type EditorHost } from './host.ts';
import { patched } from './json-patch.ts';
import type { CutChoice } from './picture-tools.ts';
import {
  type AddPlan,
  type EntityPreset,
  groundSteps,
  hasFreeCamera,
  hero2dPlan,
  isHero2d,
  type Problem,
  planAddComponent,
  playerSteps,
  type Step,
} from './presets.ts';
import { assetsOf, type EntityView, entityOf, freeName, nameList, prefabsOf, sceneOf, scenesOf, subtreeIds, topOf } from './project-view.ts';
import type { ScriptBuffer } from './script-buffer.ts';
import { newScriptPlan, scriptEntries, scriptName, sharedTemplate, slugFor } from './script-model.ts';
import { EVENT_NAME, freeSheetName, type HandCut } from './sheet-model.ts';
import { Store } from './store.ts';
import type { StoryBuffer } from './story-buffer.ts';
import { newDialogue } from './story-model.ts';
import type { TextBuffer } from './text-buffer.ts';
import { type LayerPlace, MOST_FILLED, mapEntities, newLayerStep, newMapSteps } from './tile-model.ts';
import { messageOf, toast } from './toasts.ts';
import { type EditorUi, filmsIn } from './ui-state.ts';

/** Runs something that calls commands; a failure becomes a message, and a refusal by the person is not a failure. */
/** What a figure that is brought in is for: the player moves it, it stands in the scene, or it is only in the project. */
export type FigureUse = 'player' | 'somebody' | 'assets';

export async function attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof CallError && e.data?.declined === true)) toast('error', messageOf(e));
    return undefined;
  }
}

/**
 * Who had the name of a clip that was renamed or deleted in the settings of a script, and the other scripts that have it in quotes. A script that was told
 * the name in its settings does not have to be looked into.
 */
export function namesLeft(result: JsonObject): { owners: string[]; scripts: string[] } {
  const settings = (result.settings ?? []) as unknown as readonly { who: string; script?: string }[];
  const told = new Set(settings.map((s) => s.script));
  return {
    owners: [...new Set(settings.map(({ who }) => who.match(/"(.*?)"/)?.[1] ?? who))],
    scripts: ((result.scripts ?? []) as unknown as readonly string[]).filter((s) => !told.has(s)),
  };
}

const SCENE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** A scene id for a name: lower-case letters, digits, "-" and "_", not one that is taken. */
export function sceneIdFor(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 56) || 'scene';
  let id = base;
  for (let n = 2; taken.has(id) || !SCENE_ID.test(id); n++) id = `${base}-${n}`;
  return id;
}

/** What a thing is made of, as a prefab can have it: a camera in a prefab follows nobody. */
function partsForPrefab(e: EntityView): JsonObject {
  const components = JSON.parse(JSON.stringify(e.components)) as JsonObject;
  for (const camera of ['Camera2D', 'Camera3D']) delete (components[camera] as JsonObject | undefined)?.follow;
  return components;
}

export class Edits {
  private readonly host: EditorHost;
  private readonly ui: EditorUi;
  private readonly scripts: ScriptBuffer | undefined;
  private readonly story: StoryBuffer | undefined;
  private readonly notes: TextBuffer | undefined;
  /** The things that were copied last, for this project as long as it is open. */
  readonly copied = new Store<readonly EntityView[]>([]);

  /** `scripts` and `story` are the buffers of the open script and dialogue: what is typed there is sent to the project before an undo, a redo or a save. */
  constructor(host: EditorHost, ui: EditorUi, scripts?: ScriptBuffer, story?: StoryBuffer, notes?: TextBuffer) {
    this.host = host;
    this.ui = ui;
    this.scripts = scripts;
    this.story = story;
    this.notes = notes;
  }

  private get scene(): string {
    return this.ui.scene;
  }

  private async call(method: string, params: JsonObject): Promise<JsonObject | undefined> {
    return attempt(() => this.host.call(method, params));
  }

  /** One command, for the parts of the page that load later: its result, or undefined when it was refused (the person has been told why). */
  async ask(method: string, params: JsonObject): Promise<JsonObject | undefined> {
    return this.call(method, params);
  }

  /** The same, when only whether it was done matters. */
  async does(method: string, params: JsonObject): Promise<boolean> {
    return (await this.call(method, params)) !== undefined;
  }

  /** Sends what is typed in the open texts. */
  private async flush(): Promise<void> {
    await this.scripts?.flush();
    await this.story?.flush();
    await this.notes?.flush();
  }

  async undo(): Promise<boolean> {
    await this.flush();
    return !this.isDraft() && (await this.call('history.undo', {})) !== undefined;
  }

  async redo(): Promise<boolean> {
    await this.flush();
    return !this.isDraft() && (await this.call('history.redo', {})) !== undefined;
  }

  /** The open dialogue has a mistake, so the project does not have its text yet: an undo would take back something else than what the person sees. */
  private isDraft(): boolean {
    const s = this.story?.state.get();
    if (!s?.refused) return false;
    const line = s.problems[0]?.line ?? 0;
    toast(
      'error',
      `${line > 0 ? `Line ${line} of ` : ''}${s.path} has a mistake, so the game does not have this text yet. To take back what you typed, use the undo of the text itself.`,
    );
    return true;
  }

  /** Saves now. The command layer may ask the person first; saying no is not a failure, and the project stays unsaved. */
  async save(): Promise<boolean> {
    await this.flush();
    const saved = await attempt(async () => {
      await this.host.save();
      return true;
    });
    return saved ?? false;
  }

  // -- entities ------------------------------------------------------------------------------------

  async createEntity(name: string, components: JsonObject, parent?: number): Promise<number | undefined> {
    const r = await this.call('entity.create', { scene: this.scene, name, components, ...(parent !== undefined ? { parent } : {}) });
    const id = typeof r?.id === 'number' ? r.id : undefined;
    if (id !== undefined) this.ui.select(id);
    return id;
  }

  /** Adds an entity from a preset; says why when the preset cannot be used in this project. */
  async addPreset(preset: EntityPreset, parent?: number): Promise<number | undefined> {
    const scene = sceneOf(this.host.project, this.scene);
    if (!scene) return undefined;
    const plan = preset.plan(this.host.project, scene, this.host.files);
    if ('problem' in plan) {
      toast('error', plan.problem);
      return undefined;
    }
    if ('steps' in plan) return this.makeEntity(plan.steps);
    return this.createEntity(plan.name, plan.components, parent);
  }

  async rename(entity: number, name: string): Promise<boolean> {
    const clean = name.trim();
    if (clean === '' || clean.length > 128) {
      toast('error', 'A name has 1 to 128 characters.');
      return false;
    }
    return (await this.call('entity.update', { scene: this.scene, id: entity, name: clean })) !== undefined;
  }

  async reparent(entity: number, parent: number | null): Promise<boolean> {
    return (await this.call('entity.update', { scene: this.scene, id: entity, parent })) !== undefined;
  }

  /** Deletes an entity and what is below it. It is a change like any other, so it asks nothing, and the message offers to undo it. */
  deleteEntity(entity: number): Promise<boolean> {
    return this.deleteEntities([entity]);
  }

  async deleteEntities(ids: readonly number[]): Promise<boolean> {
    const scene = sceneOf(this.host.project, this.scene);
    const tops = scene ? topOf(scene, ids) : [];
    if (!scene || tops.length === 0) return false;
    const all = scene.entities;
    const gone = new Set(tops);
    for (let had = 0; had < gone.size; ) {
      had = gone.size;
      for (const e of all) if (e.parent !== undefined && gone.has(e.parent)) gone.add(e.id);
    }
    // A camera that follows what goes stays where it is, in the same change.
    const left = all.flatMap((e) =>
      ['Camera2D', 'Camera3D'].flatMap((camera): Step[] =>
        !gone.has(e.id) && gone.has((e.components[camera] as { follow?: number } | undefined)?.follow ?? Number.NaN)
          ? [{ method: 'component.set', params: { scene: this.scene, entity: e.id, name: camera, value: { follow: null } } }]
          : [],
      ),
    );
    if (!(await this.run([...left, ...tops.map((id) => ({ method: 'entity.delete', params: { scene: this.scene, id } }))]))) return false;
    const names = tops.map((id) => entityOf(scene, id)?.name ?? 'the entity');
    const below = gone.size > tops.length ? ` and ${gone.size - tops.length} below ${tops.length === 1 ? 'it' : 'them'}` : '';
    toast(
      'info',
      `Deleted ${names.length > 3 ? `${names.length} things` : nameList(names)}${below}.${left.length > 0 ? ' The camera followed it and stands still now.' : ''}`,
      { action: { label: 'Undo', run: () => void this.undo() } },
    );
    return true;
  }

  /** Copies the things in their places, and selects the copies. */
  async duplicateEntities(ids: readonly number[]): Promise<boolean> {
    const scene = sceneOf(this.host.project, this.scene);
    const tops = scene ? topOf(scene, ids) : [];
    if (tops.length <= 1) return tops[0] !== undefined && (await this.duplicateEntity(tops[0])) !== undefined;
    return this.chooseNew(() => this.run(tops.map((id) => ({ method: 'entity.duplicate', params: { scene: this.scene, id } }))));
  }

  /** Does something that makes entities, and selects those of them that are not below another new one. */
  private async chooseNew(work: () => Promise<boolean>): Promise<boolean> {
    const had = new Set(sceneOf(this.host.project, this.scene)?.entities.map((e) => e.id));
    if (!(await work())) return false;
    const made = (sceneOf(this.host.project, this.scene)?.entities ?? []).filter((e) => !had.has(e.id));
    const fresh = new Set(made.map((e) => e.id));
    this.ui.choose(made.filter((e) => e.parent === undefined || !fresh.has(e.parent)).map((e) => e.id));
    return true;
  }

  /** Remembers the things with all that is below them, for `paste`. Returns how many. */
  copyEntities(ids: readonly number[]): number {
    const scene = sceneOf(this.host.project, this.scene);
    if (!scene) return 0;
    const taken = new Set(topOf(scene, ids).flatMap((id) => subtreeIds(scene, id)));
    // The project is never written to, so what is held here stays as it was copied.
    this.copied.set(scene.entities.filter((e) => taken.has(e.id)));
    return taken.size;
  }

  /** Puts what was copied into the scene that is open, where it was in its own. */
  async pasteEntities(): Promise<boolean> {
    const entities = this.copied.get();
    if (entities.length === 0) return false;
    return this.chooseNew(() => this.run([{ method: 'entity.insert', params: { scene: this.scene, entities: entities as unknown as Json } }]));
  }

  async groupEntities(ids: readonly number[], name: string): Promise<boolean> {
    const scene = sceneOf(this.host.project, this.scene);
    if (!scene) return false;
    const r = await this.call('entity.group', { scene: this.scene, ids: topOf(scene, ids), name: name.trim() || 'Group' });
    if (typeof r?.id === 'number') this.ui.select(r.id);
    return r !== undefined;
  }

  /** Puts several things somewhere, as one change: what a drag of all of them comes to. */
  async setTransforms(scene: string, name: 'Transform2D' | 'Transform3D', all: readonly { entity: number; value: JsonObject }[]): Promise<boolean> {
    return this.run(all.map(({ entity, value }) => ({ method: 'component.set', params: { scene, entity, name, value } })));
  }

  /** Moves things by so many pixels or metres, as one change. What is below one of them goes along with it. */
  async moveBy(ids: readonly number[], by: readonly number[]): Promise<boolean> {
    const scene = sceneOf(this.host.project, this.scene);
    if (!scene) return false;
    const name = by.length === 2 ? 'Transform2D' : 'Transform3D';
    const steps = topOf(scene, ids).flatMap((id): Step[] => {
      const t = entityOf(scene, id)?.components[name] as { position?: number[] } | undefined;
      if (!t) return [];
      const position = by.map((n, i) => Math.round(((t.position?.[i] ?? 0) + n) * 1e6) / 1e6);
      return [{ method: 'component.set', params: { scene: this.scene, entity: id, name, value: { position } } }];
    });
    return steps.length > 0 && this.run(steps);
  }

  // -- prefabs -------------------------------------------------------------------------------------

  /** Makes a prefab of a thing, which stays in the scene. A prefab is one thing: what is below it is not taken along, and the message says so. */
  async makePrefab(entity: number, name: string): Promise<string | undefined> {
    const scene = sceneOf(this.host.project, this.scene);
    const e = entityOf(scene, entity);
    if (!scene || !e) return undefined;
    const label = name.trim() || e.name;
    const id = freeName(new Set(prefabsOf(this.host.project).map((p) => p.id)), idOf(label, 'prefab'), '-');
    if (!(await this.call('prefab.set', { id, name: label.slice(0, 128), components: partsForPrefab(e) }))) return undefined;
    const below = subtreeIds(scene, entity).length - 1;
    const alone = below > 0 ? ` A prefab is one thing, so the ${below === 1 ? 'one' : below} below it ${below === 1 ? 'is' : 'are'} not in it.` : '';
    toast('info', `${label} is a prefab now.${alone} Add a thing puts more of them into a scene, and a script makes one with world.spawn("${id}").`, {
      action: { label: 'Open it', run: () => this.ui.openPrefab(id) },
    });
    return id;
  }

  /** Makes a prefab of each of several things, as one change. */
  async makePrefabs(ids: readonly number[]): Promise<boolean> {
    const scene = sceneOf(this.host.project, this.scene);
    if (!scene) return false;
    const taken = new Set(prefabsOf(this.host.project).map((p) => p.id));
    const names: string[] = [];
    const steps = ids.flatMap((entity): Step[] => {
      const e = entityOf(scene, entity);
      if (!e) return [];
      const id = freeName(taken, idOf(e.name, 'prefab'), '-');
      taken.add(id);
      names.push(e.name);
      return [{ method: 'prefab.set', params: { id, name: e.name, components: partsForPrefab(e) } }];
    });
    if (steps.length === 0 || !(await this.run(steps))) return false;
    toast(
      'info',
      `${names.length > 3 ? `${names.length} things` : nameList(names)} are prefabs now, one for each. Add a thing puts more of them into a scene.`,
    );
    return true;
  }

  /** Puts a copy of a prefab into the scene. It is a thing like any other from then on. */
  async placePrefab(id: string): Promise<boolean> {
    const p = prefabsOf(this.host.project).find((x) => x.id === id);
    if (!p) return false;
    return (await this.createEntity(p.name, JSON.parse(JSON.stringify(p.components)) as JsonObject)) !== undefined;
  }

  /** Changes a prefab: another name, or other components. */
  async setPrefab(id: string, change: { name?: string; components?: { [name: string]: unknown } }): Promise<boolean> {
    const p = prefabsOf(this.host.project).find((x) => x.id === id);
    if (!p) return false;
    const next = { id, name: change.name ?? p.name, components: (change.components ?? p.components) as Json };
    return (await this.call('prefab.set', next)) !== undefined;
  }

  /** Changes one component of a prefab, by a merge patch as `component.set` takes it, or as a whole. */
  async setPrefabComponent(id: string, name: string, patch: Json, replace = false): Promise<boolean> {
    const p = prefabsOf(this.host.project).find((x) => x.id === id);
    return p !== undefined && this.setPrefab(id, { components: { ...p.components, [name]: replace ? patch : patched(p.components[name], patch) } });
  }

  async removePrefabComponent(id: string, name: string): Promise<boolean> {
    const p = prefabsOf(this.host.project).find((x) => x.id === id);
    if (!p) return false;
    const { [name]: _, ...components } = p.components;
    return this.setPrefab(id, { components });
  }

  /** Adds a component to a prefab with usable values, together with what it needs, as one change. */
  async addPrefabComponent(id: string, name: string): Promise<boolean> {
    const p = prefabsOf(this.host.project).find((x) => x.id === id);
    if (!p) return false;
    const plan = planAddComponent(this.host.project, this.scene, { id: 0, name: p.name, components: p.components }, name);
    if ('problem' in plan) {
      toast('error', plan.problem);
      return false;
    }
    // The plan is for a thing of a scene: what it sets there is set in the prefab, and what it brings into the project is brought.
    const components: { [name: string]: unknown } = { ...p.components };
    for (const s of plan.steps) if (s.method === 'component.set') components[s.params.name as string] = s.params.value;
    const others = plan.steps.filter((s) => s.method !== 'component.set');
    return this.run([...others, { method: 'prefab.set', params: { id, name: p.name, components: components as Json } }]);
  }

  async deletePrefab(id: string): Promise<boolean> {
    const name = prefabsOf(this.host.project).find((x) => x.id === id)?.name ?? id;
    if (!(await this.call('prefab.delete', { id }))) return false;
    toast('info', `Deleted the prefab ${name}. A script that spawns "${id}" fails from now on.`, { action: { label: 'Undo', run: () => void this.undo() } });
    return true;
  }

  async duplicateEntity(entity: number): Promise<number | undefined> {
    const r = await this.call('entity.duplicate', { scene: this.scene, id: entity });
    const id = typeof r?.id === 'number' ? r.id : undefined;
    if (id !== undefined) this.ui.select(id);
    return id;
  }

  // -- components ----------------------------------------------------------------------------------

  /**
   * Changes some of a component's values: `patch` is merged into it, a `null` value removes that value (it goes back to its default). What is made larger
   * or smaller takes its collision shape along, in the same change.
   */
  async setComponent(entity: number, name: string, patch: Json, replace = false, scene = this.scene): Promise<boolean> {
    const set = (component: string, value: Json, more: JsonObject = {}): Step => ({
      method: 'component.set',
      params: { scene, entity, name: component, value, ...more },
    });
    const wears = replace ? undefined : lostPalette(this.host.project, entityOf(sceneOf(this.host.project, scene), entity)?.components[name], patch);
    const grown = replace ? undefined : grownCollider(entityOf(sceneOf(this.host.project, scene), entity)?.components ?? {}, name, patch);
    return this.run([
      set(name, wears ? { ...(patch as JsonObject), ...wears } : patch, replace ? { replace: true } : {}),
      ...(grown ? [set(grown.name, grown.value)] : []),
    ]);
  }

  async removeComponent(entity: number, name: string): Promise<boolean> {
    const r = await this.call('component.remove', { scene: this.scene, entity, name });
    if (!r) return false;
    toast('info', `Removed ${name}.`, { action: { label: 'Undo', run: () => void this.undo() } });
    return true;
  }

  /** Adds a component with usable values, together with what it needs (a transform, a collider), as one change. */
  async addComponent(entity: number, name: string): Promise<boolean> {
    const e = entityOf(sceneOf(this.host.project, this.scene), entity);
    if (!e) return false;
    const plan: AddPlan | Problem = planAddComponent(this.host.project, this.scene, e, name);
    if ('problem' in plan) {
      toast('error', plan.problem);
      return false;
    }
    return this.run(plan.steps);
  }

  // -- tile maps -----------------------------------------------------------------------------------

  /** Puts tiles into the cells of a tile map (-1 takes one away): however many there are, one change. */
  async paintTiles(entity: number, cells: readonly CellEdit[]): Promise<boolean> {
    const steps: Step[] = [];
    for (let i = 0; i < cells.length; i += MOST_FILLED) {
      steps.push({ method: 'tilemap.setCells', params: { scene: this.scene, entity, cells: cells.slice(i, i + MOST_FILLED).map((c) => [...c]) } });
    }
    return steps.length > 0 && this.run(steps);
  }

  /** Starts painting: the map asked for, else the selected one, else the scene's front one; a scene without a map gets one. */
  async startPainting(entity: number | undefined = this.ui.entity): Promise<boolean> {
    const scene = sceneOf(this.host.project, this.scene);
    if (!scene) return false;
    const maps = mapEntities(scene);
    const found = maps.find((m) => m.id === entity) ?? maps[0];
    if (!found) return (await this.makeEntity(newMapSteps(this.host.project, scene))) !== undefined;
    this.ui.paint(found.id);
    return true;
  }

  /** Makes an entity in several steps (with the sheet that it needs, for one) and selects it; a tile map is painted at once. Returns its number. */
  async makeEntity(steps: readonly Step[]): Promise<number | undefined> {
    const entities = (): readonly EntityView[] => sceneOf(this.host.project, this.scene)?.entities ?? [];
    const had = new Set(entities().map((e) => e.id));
    if (!(await this.run(steps))) return undefined;
    const made = entities().find((e) => !had.has(e.id));
    if (made?.components.Tilemap2D) this.ui.paint(made.id);
    else if (made) this.ui.select(made.id);
    return made?.id;
  }

  /** Makes an empty tile map that lies with another one: what is painted on it is only looked at, until it is made solid. */
  async newLayer(entity: number, where: LayerPlace): Promise<boolean> {
    const scene = sceneOf(this.host.project, this.scene);
    const step = scene && newLayerStep(scene, entity, where);
    const r = step && (await this.call(step.method, step.params));
    if (typeof r?.id !== 'number') return false;
    this.ui.paint(r.id);
    return true;
  }

  /** Runs commands as one change: a single one as it is, several as a batch that is all done or not at all. */
  async run(steps: readonly { method: string; params: JsonObject }[]): Promise<boolean> {
    const only = steps[0];
    if (steps.length === 1 && only) return (await this.call(only.method, only.params)) !== undefined;
    return (await this.call('commands.batch', { commands: steps.map((s) => ({ method: s.method, params: s.params })) })) !== undefined;
  }

  // -- project and scenes --------------------------------------------------------------------------

  async updateProject(patch: { name?: string; entryScene?: string; settings?: JsonObject; publish?: JsonObject }): Promise<boolean> {
    return (await this.call('project.update', patch as JsonObject)) !== undefined;
  }

  async updateScene(id: string, patch: { name?: string; environment?: JsonObject; sound?: JsonObject }): Promise<boolean> {
    return (await this.call('scene.update', { id, ...patch } as JsonObject)) !== undefined;
  }

  /** Changes the look of a scene, or without one of the whole game, and how the game comes into it (`look.set`). */
  async setLook(scene: string | undefined, patch: JsonObject): Promise<boolean> {
    return (await this.call('look.set', { ...(scene === undefined ? {} : { scene }), ...patch })) !== undefined;
  }

  async createScene(name: string): Promise<string | undefined> {
    const clean = name.trim().slice(0, 128);
    if (clean === '') {
      toast('error', 'A scene needs a name.');
      return undefined;
    }
    const id = sceneIdFor(clean, new Set(scenesOf(this.host.project).map((s) => s.id)));
    const r = await this.call('scene.create', { id, name: clean });
    if (!r) return undefined;
    this.ui.showScene(id);
    return id;
  }

  async renameScene(id: string, name: string): Promise<boolean> {
    const clean = name.trim();
    if (clean === '' || clean.length > 128) {
      toast('error', 'A name has 1 to 128 characters.');
      return false;
    }
    return (await this.call('scene.update', { id, name: clean })) !== undefined;
  }

  async deleteScene(id: string): Promise<boolean> {
    const r = await this.call('scene.delete', { id });
    if (!r) return false;
    toast('info', 'Scene deleted.', { action: { label: 'Undo', run: () => void this.undo() } });
    return true;
  }

  // -- game variables ------------------------------------------------------------------------------

  /** Declares a variable, or changes the declaration of one; null takes something away. */
  async setVariable(
    v: ({ id: string } | { begins: string }) & { type?: VariableKind; start?: VariableValue | null; min?: null; max?: null; keep?: Keep },
  ): Promise<boolean> {
    return this.does('variable.set', v as JsonObject);
  }

  async renameVariable(id: string, to: string): Promise<boolean> {
    await this.flush();
    const r = await this.call('variable.rename', { id, to });
    const scripts = (r?.scripts ?? []) as string[];
    if (scripts.length > 0)
      toast(
        'info',
        `Renamed ${id} to ${to}. ${nameList(scripts.map(scriptName))} still ${scripts.length === 1 ? 'has' : 'have'} the old name in quotes: look there.`,
      );
    return r !== undefined;
  }

  async deleteVariable(which: { id: string } | { begins: string }): Promise<boolean> {
    if (!(await this.does('variable.delete', which))) return false;
    toast('info', `Deleted ${'id' in which ? which.id : 'the names that scripts make up'}.`, { action: { label: 'Undo', run: () => void this.undo() } });
    return true;
  }

  // -- scripts -------------------------------------------------------------------------------------

  /** Opens a script in the code editor, at a line and column if given. Says why when it cannot (what is open could not be saved, or there is no such script). */
  async openScript(path: string, at?: { line: number; column: number }): Promise<boolean> {
    if (!this.scripts) return false;
    if (await this.scripts.open(path, at)) {
      this.ui.go('code');
      return true;
    }
    const s = this.scripts.state.get();
    if (s.path !== undefined && s.dirty) toast('error', `${s.path} could not be saved${s.error ? `: ${s.error}` : ''}. It stays open until it can.`);
    else toast('error', `There is no script ${path}.`);
    return false;
  }

  /** Closes the code editor (after sending what was typed). */
  async closeScript(): Promise<boolean> {
    if (!this.scripts) return true;
    if (await this.scripts.close()) return true;
    const s = this.scripts.state.get();
    toast('error', `${s.path ?? 'The script'} could not be saved${s.error ? `: ${s.error}` : ''}. It stays open until it can.`);
    return false;
  }

  /** Makes a script (the file, and the asset that lets entities use it) from a name, and opens it. A `shared` one is for other scripts, and no asset. */
  async newScript(name: string, shared = false): Promise<string | undefined> {
    const clean = name.trim();
    if (clean === '') {
      toast('error', 'A script needs a name.');
      return undefined;
    }
    const plan = newScriptPlan(clean, this.host.project, this.host.files);
    const r = await this.call(
      'script.write',
      shared ? { path: plan.path, source: sharedTemplate(scriptName(plan.path)) } : { path: plan.path, source: plan.source, asset: plan.asset },
    );
    if (!r) return undefined;
    await this.openScript(plan.path);
    return plan.path;
  }

  /** Deletes a script and its asset. A script that entities use is not deleted: it says who uses it. */
  async deleteScript(path: string): Promise<boolean> {
    const entry = scriptEntries(this.host.project, this.host.files).find((s) => s.path === path);
    if (!entry) return false;
    if (entry.users.length > 0) {
      toast(
        'error',
        `${nameList(entry.users)} ${entry.users.length === 1 ? 'uses' : 'use'} ${entry.name}. Remove the Script component first, then delete the script.`,
      );
      return false;
    }
    if (entry.importers.length > 0) {
      toast('error', `${nameList(entry.importers)} ${entry.importers.length === 1 ? 'uses' : 'use'} code of ${entry.name}. Change that first, then delete it.`);
      return false;
    }
    if (this.scripts?.path === path && !(await this.closeScript())) return false;
    const r = await this.call('script.delete', { path, removeAsset: true });
    if (!r) return false;
    toast('info', `Deleted ${entry.name}.`, { action: { label: 'Undo', run: () => void this.undo() } });
    return true;
  }

  // -- stories -------------------------------------------------------------------------------------

  /** Opens a dialogue as text. */
  async openDialogue(id: string, line?: number): Promise<boolean> {
    if (!this.story) return false;
    if (await this.story.open(id, line === undefined ? undefined : { line, column: 1 })) {
      this.ui.languages.set(false);
      this.ui.map.set(false);
      this.ui.noting.set(false);
      this.ui.go('story');
      return true;
    }
    if (this.story.path === undefined || !this.story.pending) toast('error', `There is no dialogue ${id}.`);
    else this.stays();
    return false;
  }

  /** Closes the open dialogue: what is typed is sent, and a text with mistakes is kept as a draft. */
  async closeDialogue(): Promise<boolean> {
    if (!this.story || (await this.story.close())) return true;
    this.stays();
    return false;
  }

  private stays(): void {
    const s = this.story?.state.get();
    toast('error', `${s?.path ?? 'The dialogue'} could not be saved${s?.error ? `: ${s.error}` : ''}. It stays open until it can.`);
  }

  /** Makes a dialogue that shows how one is written, and opens it. */
  async newDialogue(name: string): Promise<string | undefined> {
    const { id, text } = newDialogue(name, this.host.project);
    // A draft of a deleted dialogue with this name is not about the new one.
    this.story?.drafts.set(id, undefined);
    if (!(await this.call('dialogue.write', { id, text, fillIn: ['passages'] }))) return undefined;
    await this.openDialogue(id);
    return id;
  }

  // -- notes ---------------------------------------------------------------------------------------

  async openNote(name: string): Promise<boolean> {
    if (!(await this.notes?.open(name))) return false;
    this.ui.languages.set(false);
    this.ui.map.set(false);
    this.ui.noting.set(true);
    this.ui.go('story');
    return true;
  }

  /** Makes a cinematic in the scene that is shown, and opens it. */
  async newFilm(name: string): Promise<string | undefined> {
    const taken = new Set(filmsIn(this.host.project).map((c) => c.id));
    const base = idOf(name, 'cinematic').slice(0, 58);
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    if (!(await this.does('cinematic.create', { id, name: name.trim().slice(0, 128), scene: this.scene, seconds: 8 }))) return undefined;
    this.ui.openFilm(id);
    return id;
  }

  async newNote(name: string): Promise<string | undefined> {
    const taken = new Set([...this.host.files.keys()]);
    const base = idOf(name, 'note').slice(0, 58);
    let id = base;
    for (let n = 2; taken.has(`plan/${id}.md`); n++) id = `${base}-${n}`;
    if (!(await this.does('note.write', { name: id, text: `# ${name.trim()}\n\n` }))) return undefined;
    await this.openNote(id);
    return id;
  }

  async renameNote(name: string, text: string): Promise<boolean> {
    const to = idOf(text, 'note').slice(0, 64);
    if (to === name) return true;
    const wasOpen = this.notes?.path === name;
    if (wasOpen && !(await this.notes?.close())) return false;
    const done = await this.does('note.rename', { name, to });
    if (wasOpen) await this.openNote(done ? to : name);
    return done;
  }

  async deleteNote(name: string): Promise<boolean> {
    if (this.notes?.path === name && !(await this.notes.close())) return false;
    if (!(await this.does('note.delete', { name }))) return false;
    toast('info', `Deleted the note ${name}.`, { action: { label: 'Undo', run: () => void this.undo() } });
    return true;
  }

  /** Adds a chapter, a quest or an ending, and shows it on the map. */
  async newPart(kind: ProgressKind, name: string): Promise<string | undefined> {
    const { newPart } = await import('./places/story/part-edits.ts');
    return newPart({ host: this.host, ui: this.ui, edits: this }, kind, name);
  }

  /** Gives a dialogue another name; players and other dialogues follow, scripts do not, so it says which ones may name it. */
  async renameDialogue(id: string, name: string): Promise<string | undefined> {
    const to = idOf(name, 'dialogue');
    if (to === id) return id;
    const wasOpen = this.story?.path === id;
    if (wasOpen && !(await this.closeDialogue())) return undefined;
    const r = await this.call('dialogue.rename', { id, to });
    if (r) this.story?.drafts.rename(id, to);
    if (wasOpen) await this.openDialogue(r ? to : id);
    const scripts = Array.isArray(r?.scripts) ? r.scripts.map(String) : [];
    if (scripts.length > 0)
      toast('info', `Renamed. Look into ${scripts.join(', ')}: ${scripts.length === 1 ? 'it has' : 'they have'} the name "${id}" in quotes.`);
    return r ? to : undefined;
  }

  /** Deletes a dialogue. One that is used stays, and the message says by whom. */
  async deleteDialogue(id: string): Promise<boolean> {
    if (this.story?.path === id && !(await this.closeDialogue())) return false;
    if (!(await this.call('dialogue.delete', { id }))) return false;
    toast('info', `Deleted ${id}.`, { action: { label: 'Undo', run: () => void this.undo() } });
    return true;
  }

  async newCharacter(name: string): Promise<string | undefined> {
    const taken = new Set((storyOf(this.host.project).characters ?? []).map((c) => c.id));
    const base = idOf(name, 'somebody').slice(0, 58);
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    return (await this.setCharacter(id, { name: name.trim().slice(0, 64) })) ? id : undefined;
  }

  /** Changes a character of the story; null takes the colour or the sheet away. */
  async setCharacter(id: string, patch: { name?: string; color?: string | null; atlas?: string | null; voice?: string | null }): Promise<boolean> {
    return (await this.call('dialogue.setCharacter', { id, ...patch })) !== undefined;
  }

  async deleteCharacter(id: string): Promise<boolean> {
    if (!(await this.call('dialogue.deleteCharacter', { id }))) return false;
    toast('info', `Deleted ${id}.`, { action: { label: 'Undo', run: () => void this.undo() } });
    return true;
  }

  /** Makes what shows dialogues in the scene: the whole screen, or a box over the game. A player that has nothing to play yet gets this dialogue instead. */
  async showDialogue(layout: 'stage' | 'box', dialogue?: string): Promise<boolean> {
    const scene = sceneOf(this.host.project, this.scene);
    const idle = scene?.entities.find((e) => {
      const player = e.components.DialoguePlayer as { dialogue?: string } | undefined;
      return player !== undefined && player.dialogue === undefined;
    });
    if (!idle || dialogue === undefined) return (await this.makeEntity(playerSteps(this.scene, layout, dialogue))) !== undefined;
    this.ui.select(idle.id);
    return this.setComponent(idle.id, 'DialoguePlayer', { dialogue });
  }

  /** Has plain pictures drawn for the people and places of the open dialogue that have none. */
  async drawPictures(): Promise<void> {
    const drawn = (await this.story?.drawPictures()) ?? [];
    const s = this.story?.state.get();
    if (drawn.length > 0) toast('info', `Drew ${nameList(drawn)}. Replace ${drawn.length === 1 ? 'it' : 'them'} in Assets when you have better pictures.`);
    else if (s?.error) toast('error', s.error);
    else if (s?.refused) toast('error', 'The text has a mistake. When it is right, the pictures can be drawn.');
    else toast('info', 'Nothing was drawn: these sheets are your own. Add the missing clips to them in the sprite editor.');
  }

  /** Brings in the sounds of the engine that the open dialogue names and the project does not have. */
  async bringSounds(): Promise<void> {
    const made = (await this.story?.bringSounds()) ?? [];
    const s = this.story?.state.get();
    if (made.length > 0) toast('info', `Added ${nameList(made)}. Listen to ${made.length === 1 ? 'it' : 'them'} in Assets.`);
    else if (s?.error) toast('error', s.error);
    else if (s?.refused) toast('error', 'The text has another mistake. When it is right, the sounds can be added.');
  }

  // -- assets --------------------------------------------------------------------------------------

  /** Adds a built-in picture or mesh to the project as an asset of this kind, with an id made from its name, and shows it in the browser. */
  async addAsset(source: string, kind: 'atlas' | 'texture' | 'mesh'): Promise<string | undefined> {
    const taken = new Set(assetsOf(this.host.project).map((a) => a.id));
    const id = assetIdFor(source, kind, taken);
    const r = await this.call('asset.add', { id, kind, source });
    if (!r) return undefined;
    this.ui.selectAsset(id);
    return id;
  }

  /** Makes a script file that no asset names into an asset, so that entities can run it. */
  async addScriptAsset(path: string): Promise<string | undefined> {
    const taken = new Set(assetsOf(this.host.project).map((a) => a.id));
    const base = slugFor(scriptName(path).replaceAll('/', '-'), 'script').slice(0, 50);
    let id = `${base}-script`;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}-script`;
    const r = await this.call('asset.add', { id, kind: 'script', source: path });
    if (!r) return undefined;
    this.ui.selectAsset(id);
    return id;
  }

  /** Changes what an asset is made of: its source, the grid that cuts a sprite sheet into frames, whether a texture repeats and what is laid over it. */
  async updateAsset(id: string, patch: { source?: string; grid?: JsonObject; repeat?: boolean; detail?: JsonObject | false }): Promise<boolean> {
    return (await this.call('asset.update', { id, ...patch })) !== undefined;
  }

  /** Removes an asset nothing uses; one that is used is not, and the message names who uses it. */
  async removeAsset(id: string): Promise<boolean> {
    const asset = assetsOf(this.host.project).find((a) => a.id === id);
    if (!asset) return false;
    const uses = assetUses(this.host.project).get(id) ?? [];
    if (uses.length > 0) {
      const many = new Set(uses.map((u) => u.who)).size > 1;
      toast(
        'error',
        `${whoUses(uses)} ${many ? 'use' : 'uses'} ${id}. Point ${many ? 'them' : 'it'} at another asset, or remove ${many ? 'them' : 'it'}, first.`,
      );
      return false;
    }
    const r = await this.call('asset.remove', { id });
    if (!r) return false;
    const text = asset.kind === 'script' ? `Removed ${id} from the assets. The file ${asset.source} is still in the project.` : `Removed ${id}.`;
    toast('info', text, { action: { label: 'Undo', run: () => void this.undo() } });
    return true;
  }

  /**
   * Gives an asset another id, everywhere it is named, as one change. The text is made into an id (lower-case letters, digits, "-" and "_").
   * Returns the new id.
   */
  async renameAsset(id: string, text: string): Promise<string | undefined> {
    const next = slugFor(text, 'asset').slice(0, 64);
    if (next === id) return id;
    if (!ASSET_ID.test(next)) {
      toast('error', 'An asset name is lower-case letters, digits, "-" and "_", up to 64 characters.');
      return undefined;
    }
    if (assetsOf(this.host.project).some((a) => a.id === next)) {
      toast('error', `There is already an asset called ${next}.`);
      return undefined;
    }
    const sheetOpen = this.ui.sheet.get() === id;
    if (!(await this.call('asset.rename', { id, to: next }))) return undefined;
    this.ui.selectAsset(next);
    if (sheetOpen) this.ui.openSheet(next);
    return next;
  }

  /**
   * Puts an asset into the scene: as a new entity (`new`), or on the selected entity (`selected`), playing `clip` when it is a sprite
   * sheet. Says why when it cannot.
   */
  async useAsset(id: string, mode: 'new' | 'selected', clip?: string): Promise<boolean> {
    const project = this.host.project;
    const asset = assetsOf(project).find((a) => a.id === id);
    if (!asset) return false;
    const look = asset.kind === 'mesh' ? lookOfMesh(project, this.host.files, id) : {};
    if (mode === 'new') {
      const plan = planNewEntity(project, asset, clip, look);
      if ('problem' in plan) {
        toast('error', plan.problem);
        return false;
      }
      return (await this.createEntity(plan.name, plan.components)) !== undefined;
    }
    const entity = entityOf(sceneOf(project, this.scene), this.ui.entity);
    if (!entity) {
      toast('error', 'Select an entity first, or use Add to scene.');
      return false;
    }
    const plan = planUseOn(project, this.scene, entity, asset, clip, look);
    if ('problem' in plan) {
      toast('error', plan.problem);
      return false;
    }
    return this.run(plan.steps);
  }

  /** Makes a character that the player moves of a sprite sheet. Returns what to say about it, or undefined when it could not be done. */
  async useAsHero(id: string): Promise<string | undefined> {
    const project = this.host.project;
    const scene = sceneOf(project, this.scene);
    if (!scene) return undefined;
    if (project.kind === '3d') {
      toast('error', 'This is a 3D game, and a drawn hero walks in 2D. Start a 2D or a 2D + 3D game to use one.');
      return undefined;
    }
    const others = scene.entities.filter(isHero2d);
    const made = await this.makeEntity(hero2dPlan(project, scene, { atlas: id }).steps);
    const hero = entityOf(sceneOf(this.host.project, this.scene), made);
    if (!hero) return undefined;
    const props = (hero.components.Script as { props?: Record<string, unknown> } | undefined)?.props ?? {};
    return [
      others.length > 0
        ? `${hero.name} stands beside ${nameList(others.map((e) => e.name))}: all of them obey the same keys. Delete the one that you do not want.`
        : `${id} is the hero now. Press Play to try it.`,
      props.walk === undefined ? `No clip of ${id} is called walk or run, so its picture does not change when it goes. Rename the clip that is meant.` : '',
    ]
      .join(' ')
      .trim();
  }

  // -- pictures ------------------------------------------------------------------------------------------

  /**
   * Puts a picture into the project: as a new asset with a name that is free, or in the place of the picture an asset has. A new sheet of several frames
   * opens in the sprite editor. Returns the asset's id.
   */
  async bringPicture(p: {
    bytes: Uint8Array;
    kind: 'atlas' | 'texture';
    name?: string;
    replace?: string;
    cut: CutChoice | undefined;
  }): Promise<string | undefined> {
    const taken = new Set(assetsOf(this.host.project).map((a) => a.id));
    const id = p.replace ?? assetIdFor(p.name ?? '', p.kind, taken);
    const r = await this.call('sprite.import', {
      id,
      data: base64OfBytes(p.bytes),
      ...(p.replace !== undefined ? { replace: true } : { kind: p.kind }),
      ...((p.cut?.params ?? {}) as JsonObject),
    });
    if (!r) return undefined;
    this.ui.selectAsset(id);
    if (p.replace === undefined && (p.cut?.frames ?? 1) > 1) this.ui.openSheet(id);
    return id;
  }

  // -- figures out of files -----------------------------------------------------------------------------

  /** Puts a figure out of a model file into the project, and into the open scene when it is for that. `params`: the file, as `model.import` takes it. */
  async bringFigure(name: string, use: FigureUse, params: JsonObject): Promise<boolean> {
    const taken = new Set([...assetsOf(this.host.project).map((a) => a.id), ...[...this.host.files.keys()].map((f) => f.split('/')[1] ?? '')]);
    const id = assetIdFor(name, 'mesh', taken);
    const scene = sceneOf(this.host.project, this.scene);
    const undo = { action: { label: 'Undo', run: () => void this.undo() } };
    if (use === 'assets' || !scene) {
      const r = await this.call('model.import', { ...params, id });
      if (!r) return false;
      this.ui.selectAsset((r.meshes as string[])[0]);
      toast('info', `${name} is in Assets now.`, undo);
      return true;
    }
    const plays = use === 'player';
    const place: JsonObject = { scene: scene.id, name, ...(plays ? { player: true, ...(hasFreeCamera(scene) ? { camera: true } : {}) } : { facing: 180 }) };
    const made = await this.makeEntity([
      { method: 'model.import', params: { ...params, ...place, id } },
      ...(plays ? groundSteps(this.host.project, scene) : []),
    ]);
    if (made === undefined) return false;
    this.ui.sought.set(made);
    const others = plays ? scene.entities.filter((e) => e.components.CharacterController3D) : [];
    toast(
      'info',
      others.length > 0
        ? `${name} stands beside ${nameList(others.map((e) => e.name))}: all of them obey the same keys. Delete the one that you do not want.`
        : plays
          ? `${name} is the hero now. Press Play to try it.`
          : `${name} is in the scene now.`,
      undo,
    );
    return true;
  }

  /** Brings a changed file in again, in the place of the figure that came from it. */
  async bringFigureAgain(id: string, params: JsonObject): Promise<boolean> {
    const r = await this.call('model.import', { ...params, id, replace: true });
    if (!r) return false;
    toast('info', r.changed === false ? `${id} was the same already.` : `${id} is as in the file now.`, {
      ...(r.changed === false ? {} : { action: { label: 'Undo', run: () => void this.undo() } }),
    });
    return true;
  }

  // -- sounds --------------------------------------------------------------------------------------------

  private freeSoundId(name: string): string {
    return assetIdFor(name, 'sound', new Set(assetsOf(this.host.project).map((a) => a.id)));
  }

  /** Puts a sound that comes with the engine into the project, higher or lower and longer or shorter when that is asked for. Returns its id. */
  async addSound(preset: string, shape: { pitch?: number; length?: number } = {}): Promise<string | undefined> {
    const id = this.freeSoundId(preset);
    if (!(await this.call('sound.make', { id, preset, ...shape }))) return undefined;
    this.ui.selectAsset(id);
    return id;
  }

  /** Puts a sound file into the project: as a new sound, or in the place of the one that an asset has. Returns the asset's id. */
  async bringSound(bytes: Uint8Array, name: string, replace?: string): Promise<string | undefined> {
    const id = replace ?? this.freeSoundId(name);
    const r = await this.call('sound.import', { id, data: base64OfBytes(bytes), ...(replace === undefined ? {} : { replace: true }) });
    if (!r) return undefined;
    if (typeof r.note === 'string') toast('info', r.note);
    this.ui.selectAsset(id);
    return id;
  }

  /** Puts another recipe in the place of the one that a sound has. */
  async setTone(id: string, tone: JsonObject): Promise<boolean> {
    return (await this.call('sound.make', { id, tone, replace: true })) !== undefined;
  }

  /** How a sound is played; null goes back to what is usual. */
  async setSound(
    id: string,
    patch: { group?: string | null; volume?: number | null; loop?: boolean | null; loopFrom?: number | null; vary?: number | null },
  ): Promise<boolean> {
    return (await this.call('sound.set', { id, ...patch })) !== undefined;
  }

  /** Makes a sound the music or the ambience of the open scene. */
  async soundOfScene(id: string, as: 'music' | 'ambience'): Promise<boolean> {
    const scene = sceneOf(this.host.project, this.scene);
    if (!scene || !(await this.updateScene(scene.id, { sound: { [as]: id } }))) return false;
    toast('info', `${id} is the ${as} of ${scene.name} now. Press Play to hear it.`, { action: { label: 'Undo', run: () => void this.undo() } });
    return true;
  }

  // -- sprite sheets ---------------------------------------------------------------------------------

  /** Cuts a sheet into equal frames, as many as fit. */
  async sliceSheet(id: string, cut: { cell: [number, number]; origin?: [number, number]; spacing?: [number, number]; frames?: number }): Promise<boolean> {
    return (await this.call('sprite.slice', { id, ...cut })) !== undefined;
  }

  /** Cuts a sheet where its pictures are: whatever has transparent pixels all around it becomes a frame. Returns how many frames there are now. */
  async findSheetFrames(id: string, gap: number): Promise<number | undefined> {
    const r = await this.call('sprite.slice', { id, find: { gap } });
    return typeof r?.frameCount === 'number' ? r.frameCount : undefined;
  }

  /** Cuts a sheet by hand: `was` says which frame each rectangle used to be, so clips and entities go on showing the same pictures. */
  async cutSheet(id: string, cut: HandCut): Promise<boolean> {
    return (await this.call('sprite.slice', { id, rects: cut.rects as unknown as Json, was: cut.was })) !== undefined;
  }

  /** Sets (null: takes away) the pivot or the solid part of frames, or of the whole sheet when `frames` is left out. */
  async frameData(
    id: string,
    value: { frames?: number[]; pivot?: readonly number[] | null; bounds?: readonly number[] | null; clip?: string | null },
  ): Promise<boolean> {
    return (await this.call('sprite.setFrameMetadata', { id, ...(value as JsonObject) })) !== undefined;
  }

  /** Which characters the frames of a sheet show, so that texts can be written with it; `chars: null` makes it an ordinary sheet again. */
  async setFont(id: string, value: { chars: string | null; widths?: number[]; spacing?: number; lineHeight?: number; shadow?: number }): Promise<boolean> {
    return (await this.call('sprite.setFont', { id, ...value } as JsonObject)) !== undefined;
  }

  /** Makes a palette under a name that is free. Returns the name. */
  async makePalette(id: string, wish: string, colors: Record<string, string>): Promise<string | undefined> {
    const sheet = assetsOf(this.host.project, 'atlas').find((a) => a.id === id);
    if (!sheet) return undefined;
    const name = freeSheetName(sheet.palettes, wish, 'palette');
    return (await this.call('sprite.setPalette', { id, name, colors: { ...colors } })) ? name : undefined;
  }

  /** What the colours of a sheet are shown as in a palette; null deletes it, which the message can undo. */
  async setPalette(id: string, name: string, colors: Record<string, string> | null): Promise<boolean> {
    const r = await this.call('sprite.setPalette', { id, name, colors });
    if (r && colors === null) toast('info', `Deleted the palette ${name}.`, { action: { label: 'Undo', run: () => void this.undo() } });
    return r !== undefined;
  }

  async renamePalette(id: string, name: string, text: string): Promise<string | undefined> {
    const to = text.trim();
    if (to === name) return name;
    if (!EVENT_NAME.test(to)) {
      toast('error', 'The name of a palette is lower-case letters, digits, "-" and "_", up to 64 characters.');
      return undefined;
    }
    const r = await this.call('sprite.renamePalette', { id, name, to });
    if (!r) return undefined;
    const { scripts } = namesLeft(r);
    if (scripts.length > 0)
      toast('info', `Renamed. Look into ${scripts.join(', ')}: ${scripts.length === 1 ? 'it has' : 'they have'} the name "${name}" in quotes.`);
    return to;
  }

  /** Several commands about a sheet as one change. */
  async sheetSteps(steps: readonly Step[]): Promise<boolean> {
    return steps.length > 0 && this.run(steps);
  }

  /** Makes a clip of some frames, under a name that is free. Returns the name. */
  async makeClip(id: string, wish: string, frames: readonly number[]): Promise<string | undefined> {
    const sheet = assetsOf(this.host.project, 'atlas').find((a) => a.id === id);
    if (!sheet) return undefined;
    const name = freeSheetName(sheet.clips, wish, 'clip');
    return (await this.call('animation2D.create', { id, name, frames: [...frames] })) ? name : undefined;
  }

  async changeClip(
    id: string,
    name: string,
    patch: { frames?: number[]; fps?: number; loop?: boolean | 'pingpong'; next?: string | null; events?: { frame: number; name: string }[] },
  ): Promise<boolean> {
    return (await this.call('animation2D.setFrames', { id, name, ...(patch as JsonObject) })) !== undefined;
  }

  /** Renames a clip and what names it in the project; says which scripts may name it, because they are not changed. */
  async renameClip(id: string, name: string, text: string): Promise<string | undefined> {
    const to = text.trim();
    if (to === name) return name;
    if (!EVENT_NAME.test(to)) {
      toast('error', 'A clip name is lower-case letters, digits, "-" and "_", up to 64 characters.');
      return undefined;
    }
    const r = await this.call('animation2D.rename', { id, name, to });
    if (!r) return undefined;
    const { owners, scripts } = namesLeft(r);
    const also = owners.length > 0 ? `, also in the settings of ${nameList(owners)}` : '';
    const look = scripts.length > 0 ? ` Look into ${scripts.join(', ')}: ${scripts.length === 1 ? 'it has' : 'they have'} the name "${name}" in quotes.` : '';
    if (also !== '' || look !== '') toast('info', `Renamed${also}.${look}`);
    return to;
  }

  /** Deletes a clip nothing starts with; the message has an Undo, and says whose settings still name the clip. */
  async deleteClip(id: string, name: string): Promise<boolean> {
    const r = await this.call('animation2D.delete', { id, name });
    if (!r) return false;
    const { owners } = namesLeft(r);
    const still = owners.length > 0 ? ` ${nameList(owners)} played it: choose another clip in the settings of the script.` : '';
    toast('info', `Deleted the clip ${name}.${still}`, { action: { label: 'Undo', run: () => void this.undo() } });
    return true;
  }
}
