/** The things of a scene as a tree: which scene, what is in it, and what is selected. Only the rows that can be seen are drawn (`ui/virtual.ts`). */
import type { TargetedMouseEvent } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { Action } from './actions.ts';
import type { Edits } from './edit.ts';
import { iconOfThing } from './found-icon.ts';
import type { EditorHost } from './host.ts';
import { IconChevron, IconMore, IconPlus } from './icons.tsx';
import { orderForTree, sceneOf, scenesOf } from './project-view.ts';
import { itemsOf, MenuButton } from './ui/menu.tsx';
import { useVirtual } from './ui/virtual.ts';
import type { EditorUi } from './ui-state.ts';
import { useSelected, useStore } from './use-store.ts';

interface Props {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  actions: readonly Action[];
}

/** One line for what an entity is, from its components: the picture or mesh it draws, a camera, a light, a collider. */
export function describeEntity(components: { [name: string]: unknown }): string {
  const parts: string[] = [];
  if (components.Tilemap2D) parts.push('tiles');
  if (components.SpriteRenderer) parts.push('sprite');
  if (components.Text2D) parts.push('text');
  if (components.DialoguePlayer) parts.push('dialogue');
  if (components.MeshRenderer) parts.push('mesh');
  if (components.Bone) parts.push('bone');
  if (components.Camera2D || components.Camera3D) parts.push('camera');
  if (components.Light) parts.push((components.Light as { kind?: string }).kind === 'lamp' ? 'lamp' : 'light');
  if (components.ParticleEmitter) parts.push('particles');
  if (components.Trail) parts.push('trail');
  if (components.Body3D) parts.push('loose');
  if (components.CharacterController2D || components.CharacterController3D) parts.push('character');
  else if (components.Collider2D || components.Collider3D) parts.push('collider');
  if (components.Parallax2D) parts.push('parallax');
  if (components.Script) parts.push('script');
  return parts.join(', ');
}

/** What can be done with the selected things, in the order of the menu. */
export const THING_ACTIONS = [
  'thing.duplicate',
  'thing.copy',
  'thing.cut',
  'thing.paste',
  '-',
  'thing.group',
  'thing.prefab',
  'thing.animate',
  '-',
  'view.selection',
  'thing.delete',
] as const;

export function Hierarchy({ host, ui, edits, actions }: Props) {
  useSelected(host.state, (s) => s.revision);
  const sel = useStore(ui.selection);
  const folded = useStore(ui.folded);
  const several = useStore(ui.several);
  const scene = sceneOf(host.project, sel.scene);
  const rows = useMemo(() => (scene ? orderForTree(scene.entities, folded) : []), [scene?.entities, folded]);
  const chosen = useMemo(() => new Set(ui.chosen), [sel]);
  const box = useRef<HTMLDivElement>(null);
  const view = useVirtual(box, rows.length);
  /** Where a range of rows begins. */
  const anchor = useRef<number | undefined>(undefined);
  /** The row that is to have the keyboard once it is drawn. */
  const wanted = useRef<number | undefined>(undefined);

  // What is selected somewhere else comes into sight here.
  const shown = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const now = sel.entity === undefined ? undefined : `${sel.entity} ${sel.scene}`;
    if (now === shown.current) return;
    const at = rows.findIndex((r) => r.entity.id === sel.entity);
    // A thing can be selected before it has a row, when it is new or was folded away: then it is shown as soon as it has one.
    if (now !== undefined && (at < 0 || !box.current)) return;
    shown.current = now;
    if (at >= 0) view.reveal(at);
  });
  useEffect(() => {
    if (wanted.current === undefined) return;
    const row = document.getElementById(`row-${wanted.current}`);
    if (!row) return;
    wanted.current = undefined;
    row.focus({ preventScroll: true });
  });

  const range = (from: number, to: number): number[] => {
    const [a, b] = [rows.findIndex((r) => r.entity.id === from), rows.findIndex((r) => r.entity.id === to)];
    if (a < 0 || b < 0) return [to];
    const ids = rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.entity.id);
    return [to, ...ids.filter((id) => id !== to)];
  };
  const pick = (e: TargetedMouseEvent<HTMLButtonElement>, id: number): void => {
    if (e.shiftKey && sel.entity !== undefined) {
      ui.choose(range(anchor.current ?? sel.entity, id));
      return;
    }
    anchor.current = id;
    if (e.ctrlKey || e.metaKey || several) ui.toggle(id);
    else ui.select(id);
  };
  const onKeys = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const at = rows.findIndex((r) => r.entity.id === sel.entity);
    const row = rows[at];
    const page = Math.max(1, Math.floor((box.current?.clientHeight ?? 0) / view.row) - 1);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1, PageDown: at + page, PageUp: at - page }[e.key];
    if (to !== undefined) {
      const next = Math.max(0, Math.min(rows.length - 1, to));
      const id = rows[next]?.entity.id;
      if (id === undefined) return;
      if (e.shiftKey && sel.entity !== undefined) {
        anchor.current ??= sel.entity;
        ui.choose(range(anchor.current, id));
      } else {
        anchor.current = id;
        ui.select(id);
      }
      wanted.current = id;
      view.reveal(next);
      // A row that is drawn already can have the focus now.
      const button = document.getElementById(`row-${id}`);
      if (button) {
        wanted.current = undefined;
        button.focus({ preventScroll: true });
      }
    } else if (e.key === 'ArrowLeft' && row?.hasChildren && !folded.has(row.entity.id)) ui.toggleFolded(row.entity.id);
    else if (e.key === 'ArrowRight' && row?.hasChildren && folded.has(row.entity.id)) ui.toggleFolded(row.entity.id);
    else if ((e.key === 'Delete' || e.key === 'Backspace') && chosen.size > 0) void edits.deleteEntities(ui.chosen);
    else return;
    e.preventDefault();
  };
  const tabStop =
    sel.entity !== undefined && rows.slice(view.first, view.last).some((r) => r.entity.id === sel.entity) ? sel.entity : rows[view.first]?.entity.id;
  return (
    <>
      <SceneBar host={host} ui={ui} edits={edits} actions={actions} />
      {rows.length === 0 ? (
        <p class="muted list-none">This scene is empty. Press + above to add the first thing.</p>
      ) : (
        <div class="tree" role="tree" aria-label="Entities" aria-multiselectable="true" tabIndex={-1} ref={box} onKeyDown={onKeys}>
          {/* The room of all the rows; the drawn ones are moved to where they belong. */}
          <div class="tree-room" role="none" style={{ height: `${rows.length * view.row}px` }}>
            <div role="none" style={{ transform: `translateY(${view.first * view.row}px)` }}>
              {rows.slice(view.first, view.last).map(({ entity, depth, hasChildren, at, of }) => {
                const open = !folded.has(entity.id);
                const note = describeEntity(entity.components);
                const Icon = iconOfThing(entity.components, hasChildren);
                const on = chosen.has(entity.id);
                return (
                  <div
                    key={entity.id}
                    role="treeitem"
                    tabIndex={-1}
                    aria-selected={on}
                    aria-level={depth + 1}
                    aria-posinset={at}
                    aria-setsize={of}
                    aria-expanded={hasChildren ? open : undefined}
                    class={on ? 'selected' : ''}
                    style={{ paddingInlineStart: `${Math.min(depth, 9) * 14}px` }}
                  >
                    {hasChildren ? (
                      <button
                        type="button"
                        class={`fold${open ? ' open' : ''}`}
                        aria-label={`${open ? 'Fold' : 'Unfold'} ${entity.name}`}
                        tabIndex={-1}
                        onClick={() => ui.toggleFolded(entity.id)}
                      >
                        <IconChevron />
                      </button>
                    ) : (
                      <span class="fold-gap" />
                    )}
                    <button
                      type="button"
                      id={`row-${entity.id}`}
                      class="row-name"
                      tabIndex={entity.id === tabStop ? 0 : -1}
                      title={note || undefined}
                      onClick={(e) => pick(e, entity.id)}
                      onDblClick={() => ui.show(entity.id)}
                    >
                      <Icon />
                      <span class="name">{entity.name}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function SceneBar({ host, ui, edits, actions }: Props) {
  const sel = useStore(ui.selection);
  const several = useStore(ui.several);
  const scenes = scenesOf(host.project);
  const entry = typeof host.project.entryScene === 'string' ? host.project.entryScene : '';
  return (
    <div class="scene-bar">
      <select aria-label="Scene" value={sel.scene} onChange={(e) => ui.showScene(e.currentTarget.value)}>
        {scenes.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
            {s.id === entry && scenes.length > 1 ? ' (starts here)' : ''}
          </option>
        ))}
      </select>
      <MenuButton
        label="Scene options"
        class="icon"
        items={() => [
          { title: 'New scene…', run: () => ui.asking.set('scene') },
          { title: 'Rename this scene…', run: () => ui.asking.set('scene name') },
          { title: 'Start the game in this scene', disabled: sel.scene === entry, run: () => void edits.updateProject({ entryScene: sel.scene }) },
          // The command layer asks the person to approve this, so there is no second question here.
          { title: 'Delete this scene…', disabled: sel.scene === entry || scenes.length < 2, run: () => void edits.deleteScene(sel.scene) },
          { title: 'Tap to select several', apart: true, pressed: several, run: () => ui.several.set(!several) },
          ...itemsOf(actions, ['thing.all', 'thing.paste']),
        ]}
      >
        <IconMore />
      </MenuButton>
      <button type="button" class="icon" aria-label="Add a thing" title="Add a thing" onClick={() => ui.asking.set('thing')}>
        <IconPlus />
      </button>
    </div>
  );
}
