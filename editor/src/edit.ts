/**
 * What the person's actions mean as commands. Every method here is one gesture (a field edited, a button pressed) and
 * makes one change to undo, through the editor host's `call`: nothing here touches the project another way. A command
 * that fails (the project would not be valid) is told to the person in a message; the project stays as it was, and the
 * method says so by returning false or undefined.
 */
import type { Json, JsonObject } from '@retro32/commands';
import { CallError, type EditorHost } from './host.ts';
import { type AddPlan, type EntityPreset, type Problem, planAddComponent } from './presets.ts';
import { entityOf, sceneOf, scenesOf } from './project-view.ts';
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

  constructor(host: EditorHost, ui: EditorUi) {
    this.host = host;
    this.ui = ui;
  }

  private get scene(): string {
    return this.ui.scene;
  }

  private async call(method: string, params: JsonObject): Promise<JsonObject | undefined> {
    return attempt(() => this.host.call(method, params));
  }

  undo(): Promise<boolean> {
    return this.call('history.undo', {}).then((r) => r !== undefined);
  }

  redo(): Promise<boolean> {
    return this.call('history.redo', {}).then((r) => r !== undefined);
  }

  /** Saves now. The command layer may ask the person first; saying no is not a failure, and the project stays unsaved. */
  async save(): Promise<boolean> {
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
    const plan = preset.plan(this.host.project);
    if ('problem' in plan) {
      toast('error', plan.problem);
      return undefined;
    }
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
    const e = entityOf(sceneOf(this.host.project, this.scene), entity);
    const r = await this.call('entity.delete', { scene: this.scene, id: entity });
    if (!r) return false;
    const n = Array.isArray(r.removed) ? r.removed.length : 1;
    toast('info', n > 1 ? `Deleted ${e?.name ?? 'the entity'} and ${n - 1} below it.` : `Deleted ${e?.name ?? 'the entity'}.`, {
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

  /** Changes some of a component's values: `patch` is merged into it, a `null` value removes that value (it goes back to its default). */
  async setComponent(entity: number, name: string, patch: Json, replace = false): Promise<boolean> {
    return (await this.call('component.set', { scene: this.scene, entity, name, value: patch, ...(replace ? { replace: true } : {}) })) !== undefined;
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
    const only = plan.steps[0];
    if (plan.steps.length === 1 && only) return (await this.call(only.method, only.params)) !== undefined;
    return (await this.call('commands.batch', { commands: plan.steps.map((s) => ({ method: s.method, params: s.params })) })) !== undefined;
  }

  // -- project and scenes --------------------------------------------------------------------------

  async updateProject(patch: { name?: string; entryScene?: string; settings?: JsonObject }): Promise<boolean> {
    return (await this.call('project.update', patch as JsonObject)) !== undefined;
  }

  async updateScene(id: string, patch: { name?: string; environment?: JsonObject }): Promise<boolean> {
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
}
