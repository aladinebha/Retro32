/**
 * What the person's actions mean as commands. Every method here is one gesture (a field edited, a button pressed) and
 * makes one change to undo, through the editor host's `call`: nothing here touches the project another way. A command
 * that fails (the project would not be valid) is told to the person in a message; the project stays as it was, and the
 * method says so by returning false or undefined.
 */
import { type CellEdit, idOf, type Json, type JsonObject, storyOf } from '@retro32/commands';
import type { VariableKind, VariableValue } from '@retro32/protocol/variables';
import { base64OfBytes } from '@retro32/runtime';
import { ASSET_ID, assetIdFor, assetUses, planNewEntity, planUseOn, whoUses } from './asset-model.ts';
import { grownCollider } from './collider-model.ts';
import { CallError, type EditorHost } from './host.ts';
import type { CutChoice } from './picture-tools.ts';
import { type AddPlan, type EntityPreset, hero2dPlan, isHero2d, type Problem, planAddComponent, playerSteps, type Step } from './presets.ts';
import { assetsOf, type EntityView, entityOf, nameList, sceneOf, scenesOf } from './project-view.ts';
import type { ScriptBuffer } from './script-buffer.ts';
import { newScriptPlan, scriptEntries, scriptName, slugFor } from './script-model.ts';
import { EVENT_NAME, freeClipName, type HandCut } from './sheet-model.ts';
import type { StoryBuffer } from './story-buffer.ts';
import { newDialogue } from './story-model.ts';
import { type LayerPlace, MOST_FILLED, mapEntities, newLayerStep, newMapSteps } from './tile-model.ts';
import { messageOf, toast } from './toasts.ts';
import type { EditorUi } from './ui-state.ts';

/** Runs something that calls commands; a failure becomes a message, and a refusal by the person is not a failure. */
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

export class Edits {
  private readonly host: EditorHost;
  private readonly ui: EditorUi;
  private readonly scripts: ScriptBuffer | undefined;
  private readonly story: StoryBuffer | undefined;

  /** `scripts` and `story` are the buffers of the open script and dialogue: what is typed there is sent to the project before an undo, a redo or a save. */
  constructor(host: EditorHost, ui: EditorUi, scripts?: ScriptBuffer, story?: StoryBuffer) {
    this.host = host;
    this.ui = ui;
    this.scripts = scripts;
    this.story = story;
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
    const plan = preset.plan(this.host.project, scene);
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
  async deleteEntity(entity: number): Promise<boolean> {
    const scene = sceneOf(this.host.project, this.scene);
    const name = entityOf(scene, entity)?.name ?? 'the entity';
    const all = scene?.entities ?? [];
    const gone = new Set([entity]);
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
    if (!(await this.run([...left, { method: 'entity.delete', params: { scene: this.scene, id: entity } }]))) return false;
    const below = gone.size > 1 ? ` and ${gone.size - 1} below it` : '';
    toast('info', `Deleted ${name}${below}.${left.length > 0 ? ' The camera followed it and stands still now.' : ''}`, {
      action: { label: 'Undo', run: () => void this.undo() },
    });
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
  async setComponent(entity: number, name: string, patch: Json, replace = false): Promise<boolean> {
    const set = (component: string, value: Json, more: JsonObject = {}): Step => ({
      method: 'component.set',
      params: { scene: this.scene, entity, name: component, value, ...more },
    });
    const grown = replace ? undefined : grownCollider(entityOf(sceneOf(this.host.project, this.scene), entity)?.components ?? {}, name, patch);
    return this.run([set(name, patch, replace ? { replace: true } : {}), ...(grown ? [set(grown.name, grown.value)] : [])]);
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

  async updateProject(patch: { name?: string; entryScene?: string; settings?: JsonObject }): Promise<boolean> {
    return (await this.call('project.update', patch as JsonObject)) !== undefined;
  }

  async updateScene(id: string, patch: { name?: string; environment?: JsonObject; sound?: JsonObject }): Promise<boolean> {
    return (await this.call('scene.update', { id, ...patch } as JsonObject)) !== undefined;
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
  async setVariable(v: { id: string; type?: VariableKind; start?: VariableValue | null; min?: null; max?: null }): Promise<boolean> {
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
    if (!this.scripts || !(await this.closeDialogue())) return false;
    if (await this.scripts.open(path, at)) return true;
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

  /** Makes a script (the file, and the asset that lets entities use it) from a name, and opens it. */
  async newScript(name: string): Promise<string | undefined> {
    const clean = name.trim();
    if (clean === '') {
      toast('error', 'A script needs a name.');
      return undefined;
    }
    const plan = newScriptPlan(clean, this.host.project, this.host.files);
    const r = await this.call('script.write', { path: plan.path, source: plan.source, asset: plan.asset });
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
    if (this.scripts?.path === path && !(await this.closeScript())) return false;
    const r = await this.call('script.delete', { path, removeAsset: true });
    if (!r) return false;
    toast('info', `Deleted ${entry.name}.`, { action: { label: 'Undo', run: () => void this.undo() } });
    return true;
  }

  // -- stories -------------------------------------------------------------------------------------

  /** Opens a dialogue as text. It takes the place of a script that is open. */
  async openDialogue(id: string): Promise<boolean> {
    if (!this.story || !(await this.closeScript())) return false;
    if (await this.story.open(id)) return true;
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

  /** Changes what an asset is made of: its source, the grid that cuts a sprite sheet into frames, whether a texture repeats. */
  async updateAsset(id: string, patch: { source?: string; grid?: JsonObject; repeat?: boolean }): Promise<boolean> {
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
    if (mode === 'new') {
      const plan = planNewEntity(project, asset, clip);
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
    const plan = planUseOn(project, this.scene, entity, asset, clip);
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
  async frameData(id: string, value: { frames?: number[]; pivot?: readonly number[] | null; bounds?: readonly number[] | null }): Promise<boolean> {
    return (await this.call('sprite.setFrameMetadata', { id, ...(value as JsonObject) })) !== undefined;
  }

  /** Which characters the frames of a sheet show, so that texts can be written with it; `chars: null` makes it an ordinary sheet again. */
  async setFont(id: string, value: { chars: string | null; widths?: number[]; spacing?: number; lineHeight?: number }): Promise<boolean> {
    return (await this.call('sprite.setFont', { id, ...value } as JsonObject)) !== undefined;
  }

  /** Several commands about a sheet as one change. */
  async sheetSteps(steps: readonly Step[]): Promise<boolean> {
    return steps.length > 0 && this.run(steps);
  }

  /** Makes a clip of some frames, under a name that is free. Returns the name. */
  async makeClip(id: string, wish: string, frames: readonly number[]): Promise<string | undefined> {
    const sheet = assetsOf(this.host.project, 'atlas').find((a) => a.id === id);
    if (!sheet) return undefined;
    const name = freeClipName(sheet, wish);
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
