/** The scene panel: which scene, the entities of the scene as a tree, and what can be done with the selected one. */
import { useState } from 'preact/hooks';
import { Prompt } from './dialogs.tsx';
import type { Edits } from './edit.ts';
import type { EditorHost } from './host.ts';
import { IconPlus, IconTrash } from './icons.tsx';
import { type Kind, presetsFor } from './presets.ts';
import { entityOf, orderForTree, sceneOf, scenesOf } from './project-view.ts';
import type { EditorUi } from './ui-state.ts';
import { useStore } from './use-store.ts';

interface Props {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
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
  if (components.Light) parts.push('light');
  if (components.CharacterController2D || components.CharacterController3D) parts.push('character');
  else if (components.Collider2D || components.Collider3D) parts.push('collider');
  if (components.Parallax2D) parts.push('parallax');
  if (components.Script) parts.push('script');
  return parts.join(', ');
}

export function Hierarchy({ host, ui, edits }: Props) {
  useStore(host.state);
  const sel = useStore(ui.selection);
  const folded = useStore(ui.folded);
  const scene = sceneOf(host.project, sel.scene);
  const rows = scene ? orderForTree(scene.entities, folded) : [];
  const kind = host.project.kind as Kind;
  const [adding, setAdding] = useState(false);
  const selected = entityOf(scene, sel.entity);

  const focusRow = (id: number): void => {
    ui.select(id);
    document.getElementById(`row-${id}`)?.focus();
  };
  const onKeys = (e: KeyboardEvent): void => {
    const at = rows.findIndex((r) => r.entity.id === sel.entity);
    const go = (i: number): void => {
      const row = rows[Math.max(0, Math.min(rows.length - 1, i))];
      if (row) focusRow(row.entity.id);
    };
    const row = rows[at];
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at <= 0 ? 0 : at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(rows.length - 1);
    else if (e.key === 'ArrowLeft' && row?.hasChildren && !folded.has(row.entity.id)) ui.toggleFolded(row.entity.id);
    else if (e.key === 'ArrowRight' && row?.hasChildren && folded.has(row.entity.id)) ui.toggleFolded(row.entity.id);
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) void edits.deleteEntity(selected.id);
    else return;
    e.preventDefault();
  };

  return (
    <div class="panel-body tree-panel">
      <SceneBar host={host} ui={ui} edits={edits} />
      <div class="toolbar">
        <button type="button" class="primary" aria-expanded={adding} onClick={() => setAdding(!adding)}>
          <IconPlus /> Add
        </button>
        <button type="button" disabled={!selected} onClick={() => selected && void edits.duplicateEntity(selected.id)}>
          Duplicate
        </button>
        <button
          type="button"
          class="icon"
          aria-label="Delete the selected entity"
          title="Delete"
          disabled={!selected}
          onClick={() => selected && void edits.deleteEntity(selected.id)}
        >
          <IconTrash />
        </button>
      </div>
      {adding ? (
        <ul class="menu" aria-label="Add an entity">
          {presetsFor(kind).map((preset) => (
            <li key={preset.id}>
              <button
                type="button"
                class="choice"
                onClick={async () => {
                  setAdding(false);
                  await edits.addPreset(preset);
                }}
              >
                <strong>{preset.title}</strong>
                <span class="muted">{preset.blurb}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {rows.length === 0 ? (
        <p class="muted">This scene has no entities yet. Press Add.</p>
      ) : (
        <div class="tree" role="tree" aria-label="Entities" tabIndex={-1} onKeyDown={onKeys}>
          {rows.map(({ entity, depth, hasChildren }) => {
            const open = !folded.has(entity.id);
            const note = describeEntity(entity.components);
            return (
              <div
                key={entity.id}
                role="treeitem"
                tabIndex={-1}
                aria-selected={entity.id === sel.entity}
                aria-level={depth + 1}
                aria-expanded={hasChildren ? open : undefined}
                class={entity.id === sel.entity ? 'selected' : ''}
                style={{ paddingInlineStart: `${depth * 18}px` }}
              >
                {hasChildren ? (
                  <button
                    type="button"
                    class="fold"
                    aria-label={`${open ? 'Fold' : 'Unfold'} ${entity.name}`}
                    tabIndex={-1}
                    onClick={() => ui.toggleFolded(entity.id)}
                  >
                    {open ? '▾' : '▸'}
                  </button>
                ) : (
                  <span class="fold-gap" />
                )}
                <button
                  type="button"
                  id={`row-${entity.id}`}
                  class="row-name"
                  tabIndex={entity.id === sel.entity || (sel.entity === undefined && entity.id === rows[0]?.entity.id) ? 0 : -1}
                  title="Double-click to see it in the scene"
                  onClick={() => ui.select(entity.id)}
                  onDblClick={() => ui.show(entity.id)}
                >
                  <span class="name">{entity.name}</span>
                  {note ? <span class="note">{note}</span> : null}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SceneBar({ host, ui, edits }: Props) {
  const sel = useStore(ui.selection);
  const scenes = scenesOf(host.project);
  const entry = typeof host.project.entryScene === 'string' ? host.project.entryScene : '';
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<'new' | 'rename' | undefined>(undefined);
  const current = scenes.find((s) => s.id === sel.scene);
  return (
    <div class="scene-bar">
      <select aria-label="Scene" value={sel.scene} onChange={(e) => ui.showScene(e.currentTarget.value)}>
        {scenes.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
            {s.id === entry ? ' (starts here)' : ''}
          </option>
        ))}
      </select>
      <button type="button" aria-label="Scene options" aria-expanded={menu} onClick={() => setMenu(!menu)}>
        ⋯
      </button>
      {menu ? (
        <ul class="menu" aria-label="Scene options">
          {[
            ['New scene…', () => setDialog('new'), false],
            ['Rename this scene…', () => setDialog('rename'), false],
            ['Start the game in this scene', () => void edits.updateProject({ entryScene: sel.scene }), sel.scene === entry],
            // The command layer asks the person to approve this, so there is no second question here.
            ['Delete this scene…', () => void edits.deleteScene(sel.scene), sel.scene === entry || scenes.length < 2],
          ].map(([label, run, disabled]) => (
            <li key={String(label)}>
              <button
                type="button"
                class="choice"
                disabled={Boolean(disabled)}
                onClick={() => {
                  setMenu(false);
                  (run as () => void)();
                }}
              >
                {String(label)}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {dialog === 'new' ? (
        <Prompt
          title="New scene"
          label="Name"
          initial="Level 2"
          action="Create"
          onCancel={() => setDialog(undefined)}
          onSubmit={(name) => {
            setDialog(undefined);
            void edits.createScene(name);
          }}
        />
      ) : null}
      {dialog === 'rename' && current ? (
        <Prompt
          title="Rename scene"
          label="Name"
          initial={current.name}
          action="Rename"
          onCancel={() => setDialog(undefined)}
          onSubmit={(name) => {
            setDialog(undefined);
            void edits.renameScene(current.id, name);
          }}
        />
      ) : null}
    </div>
  );
}
