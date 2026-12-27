/** Beside a script: who runs it, with the settings that it has for each of them. The fields are the ones of the inspector and send the same commands. */

import type { JsonObject } from '@retro32/commands';
import { useState } from 'preact/hooks';
import type { Edits } from '../edit.ts';
import type { EditorHost } from '../host.ts';
import { IconChevron, IconCode, IconPrefab, IconThing } from '../icons.tsx';
import { type EntityView, prefabsOf, type SceneView, scenesOf } from '../project-view.ts';
import { Fields, type FormContext, isObject } from '../schema-form.tsx';
import type { SchemaSet } from '../schemas.ts';
import type { ScriptBuffer } from '../script-buffer.ts';
import { scriptEntries } from '../script-model.ts';
import type { EditorUi } from '../ui-state.ts';
import { useSelected } from '../use-store.ts';

interface Props {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  scripts: ScriptBuffer;
  schemas: SchemaSet | undefined;
}

type User = { scene: SceneView; entity: EntityView };
/** Fields are drawn for the user that is open; more names than this would only be a long list. */
const MOST = 60;

export function CodeSide({ host, ui, edits, scripts, schemas }: Props) {
  useSelected(host.state, (s) => s.revision);
  const path = useSelected(scripts.state, (s) => s.path);
  const [opened, setOpened] = useState<string | undefined>(undefined);
  const entry = scriptEntries(host.project, host.files).find((s) => s.path === path);
  if (!entry) return <p class="muted panel-body">Open a script to see who runs it.</p>;
  const users: User[] =
    entry.asset === undefined
      ? []
      : scenesOf(host.project).flatMap((scene) =>
          scene.entities
            .filter((e) => (e.components.Script as { script?: string } | undefined)?.script === entry.asset)
            .map((entity): User => ({ scene, entity })),
        );
  const keyOf = (u: User): string => `${u.scene.id}/${u.entity.id}`;
  const selected = users.find((u) => u.scene.id === ui.scene && u.entity.id === ui.entity);
  const shown = users.find((u) => keyOf(u) === opened) ?? selected ?? users[0];
  const prefabs = prefabsOf(host.project).filter(
    (p) => entry.asset !== undefined && (p.components.Script as { script?: string } | undefined)?.script === entry.asset,
  );
  return (
    <div class="panel-body inspector-body">
      {users.length === 0 && prefabs.length === 0 && entry.importers.length === 0 ? (
        <p class="muted">
          {entry.shared
            ? `This is code for other scripts, and none uses it yet. In another script, type the name of something that this one exports, or: import { … } from './${entry.name}';`
            : 'Nothing runs this script yet. Select a thing in the scene and add a Script component to it.'}
        </p>
      ) : null}
      {entry.importers.length > 0 ? (
        <section class="comp" aria-label="Scripts that use its code">
          <h3 class="group-title">Scripts</h3>
          <ul class="do-list">
            {entry.importers.map((name) => (
              <li key={name}>
                <button type="button" onClick={() => void edits.openScript(`scripts/${name}.ts`)}>
                  <IconCode />
                  <span class="name">{name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {users.slice(0, MOST).map((u) => {
        const open = u === shown;
        const id = `user-${u.scene.id}-${u.entity.id}`;
        return (
          <section class="comp" key={keyOf(u)} aria-labelledby={id}>
            <header class="comp-head">
              <button type="button" id={id} class="comp-title" aria-expanded={open} onClick={() => setOpened(keyOf(u))}>
                <span class={`turn${open ? ' open' : ''}`} aria-hidden="true">
                  <IconChevron />
                </span>
                {u.entity.name}
              </button>
              <button
                type="button"
                class="icon"
                aria-label={`Show ${u.entity.name} in the scene`}
                title="Show it in the scene"
                onClick={() => {
                  ui.showScene(u.scene.id);
                  ui.show(u.entity.id);
                }}
              >
                <IconThing />
              </button>
            </header>
            {open && schemas ? <Settings user={u} host={host} edits={edits} schemas={schemas} /> : null}
          </section>
        );
      })}
      {users.length > MOST ? <p class="muted">{`and ${users.length - MOST} more`}</p> : null}
      {prefabs.length > 0 ? (
        <section class="comp" aria-label="Prefabs that run it">
          <h3 class="group-title">Prefabs</h3>
          <ul class="do-list">
            {prefabs.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => ui.openPrefab(p.id)}>
                  <IconPrefab />
                  <span class="name">{p.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Settings({ user: { scene, entity }, host, edits, schemas }: { user: User; host: EditorHost; edits: Edits; schemas: SchemaSet }) {
  const schema = schemas.components.get('Script');
  const value = entity.components.Script;
  const ctx: FormContext = { project: host.project, files: host.files, scene, entity };
  if (!schema?.properties) return null;
  return (
    <div class="comp-body">
      <Fields
        schema={schema}
        value={isObject(value) ? value : undefined}
        scope="Script"
        ctx={ctx}
        skip={['script']}
        commit={(patch) => void edits.setComponent(entity.id, 'Script', patch as JsonObject, false, scene.id)}
      />
    </div>
  );
}
