/** What a person does to the chapters, quests and endings, as commands. Loaded when the first of them is wanted. */
import { idOf, type JsonObject, printDialogue, progressOf, storyOf } from '@retro32/commands';
import type { ProgressKind, ProgressNode } from '@retro32/protocol/progress';
import type { Edits } from '../../edit.ts';
import type { EditorHost } from '../../host.ts';
import { freeName } from '../../project-view.ts';
import { passagesIn } from '../../story-model.ts';
import { toast } from '../../toasts.ts';
import type { EditorUi } from '../../ui-state.ts';
import { KIND_WORD, placeForNew, type Spot, titleOf } from './map-model.ts';

export interface Tools {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
}

/** Shows the map with this part of the story, or with none selected. */
export function showPart(ui: EditorUi, id: string | undefined): void {
  ui.part.set(id);
  ui.languages.set(false);
  ui.map.set(true);
  ui.go('story');
}

/**
 * Adds a chapter, a quest or an ending where the person is on the map. A chapter comes after the last one, and so does an ending: that is what most
 * stories want, and it is one press to change.
 */
export async function newPart({ host, ui, edits }: Tools, kind: ProgressKind, name: string): Promise<string | undefined> {
  const nodes = progressOf(host.project);
  const id = freeName(new Set(nodes.map((n) => n.id)), idOf(name, kind), '-').slice(0, 64);
  const parent = placeForNew(kind, nodes, ui.part.get());
  const last = kind === 'chapter' || kind === 'ending' ? nodes.filter((n) => n.kind === 'chapter').at(-1) : undefined;
  const made = await edits.does('progress.set', {
    id,
    kind,
    label: name.trim().slice(0, 128),
    ...(parent === undefined ? {} : { in: parent }),
    ...(last ? { [kind === 'ending' ? 'done' : 'needs']: `${last.id} is done` } : {}),
    ...(kind === 'chapter' ? { start: { scene: ui.scene } } : {}),
  });
  if (!made) return undefined;
  showPart(ui, id);
  return id;
}

export async function deletePart({ ui, edits }: Tools, node: ProgressNode, parts: number): Promise<boolean> {
  if (!(await edits.does('progress.delete', { id: node.id, ...(parts > 0 ? { parts: true } : {}) }))) return false;
  ui.part.set(node.in);
  const more = parts === 0 ? '' : ` and ${parts === 1 ? 'the part' : `the ${parts} parts`} in it`;
  toast('info', `Deleted ${titleOf(node)}${more}.`, { action: { label: 'Undo', run: () => void edits.undo() } });
  return true;
}

/** Puts it in front of the one before it, or behind the one after it, among the parts of the same. */
export async function movePart({ edits }: Tools, nodes: readonly ProgressNode[], node: ProgressNode, by: -1 | 1): Promise<boolean> {
  const beside = nodes.filter((n) => n.in === node.in);
  const at = beside.indexOf(node);
  if (at + by < 0 || at + by >= beside.length) return false;
  return edits.does('progress.set', { id: node.id, before: (by < 0 ? beside[at - 1] : beside[at + 2])?.id ?? null });
}

export async function renamePart({ host, ui, edits }: Tools, node: ProgressNode, name: string): Promise<boolean> {
  const id = idOf(name, node.kind).slice(0, 64);
  if (id === node.id) return true;
  // What is typed in an open dialogue may name it.
  await edits.closeDialogue();
  if (!(await edits.does('progress.rename', { id: node.id, to: id }))) return false;
  if (progressOf(host.project).some((n) => n.id === id)) ui.part.set(id);
  return true;
}

export const changePart = ({ edits }: Tools, id: string, change: JsonObject): Promise<boolean> => edits.does('progress.set', { id, ...change });

/** Goes to where something is set or asked for. */
export async function goToSpot({ host, ui, edits }: Tools, spot: Exclude<Spot, undefined>): Promise<void> {
  if ('node' in spot) return showPart(ui, spot.node);
  if ('script' in spot) return void (await edits.openScript(spot.script));
  if ('prefab' in spot) return ui.openPrefab(spot.prefab);
  if ('entity' in spot) {
    ui.go('scene');
    ui.showScene(spot.scene);
    return ui.show(spot.entity);
  }
  const { dialogues = [], characters = [] } = storyOf(host.project);
  const passages = dialogues.find((d) => d.id === spot.dialogue)?.passages ?? [];
  const line = spot.passage === undefined ? undefined : passagesIn(printDialogue(passages, characters)).find((p) => p.id === spot.passage)?.line;
  await edits.openDialogue(spot.dialogue, line);
}

export const newPartTitle = (kind: ProgressKind): string => `New ${KIND_WORD[kind].toLowerCase()}`;
