/**
 * The inspector: what is selected, as fields. An entity shows its name, its parent and one card for each component it
 * has, with the fields the project's schema allows; with nothing selected it shows the project and the scene that is
 * open (their names, where the game starts, the environment and the game settings). Every field commits one command
 * when the person is done with it, through `Edits`; nothing here changes the project another way.
 */
import type { Json, JsonObject, TileChunk } from '@retro32/commands';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { type Action, keysText } from './actions.ts';
import type { CharacterPanel } from './character-panel.tsx';
import type { Edits } from './edit.ts';
import { KIND_LABEL } from './format.ts';
import type { EditorHost } from './host.ts';
import { IconChevron, IconClose, IconDownload, IconPlus, IconTiles, IconTrash } from './icons.tsx';
import { LookForm } from './look-form.tsx';
import { addableComponents, adjustPatch, COMPONENT_BLURB, COMPONENT_GROUP, type Kind, unusedFields } from './presets.ts';
import { type EntityView, entityOf, nameList, type PrefabView, prefabsOf, type SceneView, sceneOf, scenesOf, sheetOf, subtreeIds } from './project-view.ts';
import { commitKeys, Fields, type FormContext, isObject, type JSchema, setText, Whole } from './schema-form.tsx';
import type { SchemaSet } from './schemas.ts';
import { mapFacts, touchableOn } from './tile-model.ts';
import { messageOf, toast } from './toasts.ts';
import { itemsOf } from './ui/menu.tsx';
import type { EditorUi, Posing } from './ui-state.ts';
import { useSelected, useStore } from './use-store.ts';
import { VariableList } from './variables.tsx';

interface Props {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  /** The schemas the fields are made from; they are asked of the command layer when the project opens. */
  schemas: SchemaSet | undefined;
  /** Downloads the project as a ZIP file; the project's own page offers it when this is given. */
  onDownload?: (() => void) | undefined;
  actions: readonly Action[];
}

export function Inspector({ host, ui, edits, schemas, onDownload, actions }: Props) {
  useSelected(host.state, (s) => s.revision);
  const sel = useStore(ui.selection);
  const prefab = useStore(ui.prefab);
  const scene = sceneOf(host.project, sel.scene);
  const entity = entityOf(scene, sel.entity);
  if (!schemas) return <p class="muted panel-body">Reading what the project allows…</p>;
  const open = prefabsOf(host.project).find((p) => p.id === prefab);
  if (open) return <PrefabInspector key={`prefab/${open.id}`} host={host} ui={ui} edits={edits} schemas={schemas} prefab={open} />;
  if (scene && sel.others) return <SeveralInspector scene={scene} ids={ui.chosen} actions={actions} edits={edits} />;
  if (scene && entity)
    return <EntityInspector key={`${scene.id}/${entity.id}`} host={host} ui={ui} edits={edits} schemas={schemas} scene={scene} entity={entity} />;
  return <ProjectInspector key={scene?.id ?? ''} host={host} edits={edits} schemas={schemas} scene={scene} onDownload={onDownload} />;
}

// -- shared bits --------------------------------------------------------------------------------------

/** A text box for a name: it commits when the person leaves it or presses Enter, and shows the old name again if the command refuses. */
function NameField(p: { id: string; label: string; value: string; onCommit(name: string): Promise<boolean> }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current && document.activeElement !== ref.current) ref.current.value = p.value;
  }, [p.value]);
  return (
    <input
      id={p.id}
      ref={ref}
      type="text"
      aria-label={p.label}
      defaultValue={p.value}
      maxLength={128}
      autoComplete="off"
      spellcheck={false}
      onKeyDown={(e) => commitKeys(e, () => setText(ref.current, p.value))}
      onChange={async (e) => {
        const el = e.currentTarget;
        if (el.value.trim() === p.value) return setText(el, p.value);
        if (!(await p.onCommit(el.value))) setText(ref.current, p.value);
      }}
    />
  );
}

function Row(p: { label: string; for: string; extra?: ComponentChildren; children: ComponentChildren }) {
  return (
    <div class="field-row">
      <div class="field-head">
        <label for={p.for}>{p.label}</label>
        {p.extra}
      </div>
      {p.children}
    </div>
  );
}

/** A titled block that folds. */
export function Block(p: {
  id: string;
  title: string;
  blurb?: string | undefined;
  open: boolean;
  onToggle(): void;
  onRemove?: (() => void) | undefined;
  children: ComponentChildren;
}) {
  return (
    <section class="comp" aria-labelledby={`${p.id}-title`}>
      <header class="comp-head">
        <button type="button" id={`${p.id}-title`} class="comp-title" aria-expanded={p.open} aria-controls={`${p.id}-body`} onClick={p.onToggle}>
          <span class={`turn${p.open ? ' open' : ''}`} aria-hidden="true">
            <IconChevron />
          </span>
          {p.title}
        </button>
        {p.onRemove ? (
          <button type="button" class="icon" aria-label={`Remove ${p.title}`} title={`Remove ${p.title}`} onClick={p.onRemove}>
            <IconClose />
          </button>
        ) : null}
      </header>
      {p.open ? (
        <div id={`${p.id}-body`} class="comp-body">
          {p.blurb ? <p class="muted">{p.blurb}</p> : null}
          {p.children}
        </div>
      ) : null}
    </section>
  );
}

/** Which blocks are folded: remembered while the inspector shows the same thing. */
export function useFolds(): [(id: string) => boolean, (id: string) => void] {
  const [folds, setFolds] = useState<ReadonlySet<string>>(new Set());
  return [
    (id) => !folds.has(id),
    (id) => {
      const next = new Set(folds);
      if (!next.delete(id)) next.add(id);
      setFolds(next);
    },
  ];
}

/** Components in the order a person reads them (transform first); one the editor does not know comes last. */
export function orderedComponents(components: { [name: string]: unknown }): string[] {
  const known = Object.keys(COMPONENT_GROUP).filter((n) => components[n] !== undefined);
  const other = Object.keys(components)
    .filter((n) => !(n in COMPONENT_GROUP))
    .sort();
  return [...known, ...other];
}

// -- an entity ----------------------------------------------------------------------------------------

interface EntityProps {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  schemas: SchemaSet;
  scene: SceneView;
  entity: EntityView;
}

/** What characters have besides their components: a part of the page that loads when something in 3D is first selected. */
function useCharacterPanel(wanted: boolean): { view: typeof CharacterPanel } | undefined {
  const [panel, setPanel] = useState<{ view: typeof CharacterPanel } | undefined>(loadedPanel);
  useEffect(() => {
    if (!wanted || panel) return;
    let live = true;
    import('./character-panel.tsx').then(
      (m) => {
        loadedPanel = { view: m.CharacterPanel };
        if (live) setPanel(loadedPanel);
      },
      (e) => toast('error', `Could not load the tools for characters: ${messageOf(e)}`),
    );
    return () => {
      live = false;
    };
  }, [wanted, panel]);
  return panel;
}
/** Another entity makes another inspector, which should not wait for what is there already. */
let loadedPanel: { view: typeof CharacterPanel } | undefined;

const isPosing = (p: Posing | undefined): boolean => p !== undefined;

function EntityInspector({ host, ui, edits, schemas, scene, entity }: EntityProps) {
  const kind = host.project.kind as Kind;
  const ctx: FormContext = { project: host.project, files: host.files, scene, entity };
  const sheet = sheetOf(host.project, entity)?.id;
  const below = new Set(subtreeIds(scene, entity.id));
  const parents = scene.entities.filter((e) => !below.has(e.id));
  const posing = useSelected(ui.posing, isPosing);
  const Characters = useCharacterPanel(entity.components.Transform3D !== undefined);
  const special = Characters ? <Characters.view host={host} ui={ui} edits={edits} scene={scene} entity={entity} /> : null;
  if (posing && special)
    return (
      <div class="panel-body inspector-body">
        {special}
        <p class="muted">Press Done over the scene to see its components again.</p>
      </div>
    );
  return (
    <div class="panel-body inspector-body">
      <Row label="Name" for="entity-name" extra={<span class="badge">#{entity.id}</span>}>
        <NameField id="entity-name" label="Entity name" value={entity.name} onCommit={(name) => edits.rename(entity.id, name)} />
      </Row>
      <Row label="Parent" for="entity-parent">
        <select
          id="entity-parent"
          value={entity.parent === undefined ? '' : String(entity.parent)}
          onChange={(e) => void edits.reparent(entity.id, e.currentTarget.value === '' ? null : Number(e.currentTarget.value))}
        >
          <option value="">(none, at the top)</option>
          {parents.map((p) => (
            <option key={p.id} value={String(p.id)}>
              {p.name} (#{p.id})
            </option>
          ))}
        </select>
      </Row>
      {special}
      <Components
        components={entity.components}
        ctx={ctx}
        schemas={schemas}
        kind={kind}
        // The tiles are painted, not typed, and the movements of a character have a timeline.
        skip={(name) => (name === 'AnimationPlayer' && special ? ['clips'] : unusedFields(name, entity.components, kind))}
        commit={(name, value, whole) => void edits.setComponent(entity.id, name, value, whole)}
        remove={(name) => void edits.removeComponent(entity.id, name)}
        add={(name) => void edits.addComponent(entity.id, name)}
        more={(name, value) =>
          name === 'SpriteRenderer' && sheet !== undefined ? (
            <button type="button" onClick={() => ui.openSheet(sheet)}>
              Edit frames and clips
            </button>
          ) : name === 'Tilemap2D' ? (
            <TilemapFacts value={value} onPaint={() => void edits.startPainting(entity.id)} />
          ) : name === 'Parallax2D' ? (
            <ParallaxNote names={touchableOn(host.project, scene, entity.id)} />
          ) : null
        }
      />
    </div>
  );
}

interface ComponentsProps {
  components: { [name: string]: unknown };
  ctx: FormContext;
  schemas: SchemaSet;
  kind: Kind;
  skip(name: string): string[];
  /** A merge patch, or the whole value. */
  commit(name: string, value: Json, whole: boolean): void;
  remove(name: string): void;
  add(name: string): void;
  /** What goes under the fields of a component. */
  more?(name: string, value: unknown): ComponentChildren;
}

/** One card for each component, with its fields, and the button that adds another one: for a thing of a scene and for a prefab. */
function Components({ components, ctx, schemas, kind, skip, commit, remove, add, more }: ComponentsProps) {
  const [isOpen, toggle] = useFolds();
  const [adding, setAdding] = useState(false);
  const addable = addableComponents(kind, { id: 0, name: '', components });
  return (
    <>
      {orderedComponents(components).map((name) => {
        const schema = schemas.components.get(name) ?? {};
        const value = components[name];
        const id = `c-${name}`;
        return (
          <Block key={name} id={id} title={name} blurb={COMPONENT_BLURB[name]} open={isOpen(id)} onToggle={() => toggle(id)} onRemove={() => remove(name)}>
            {schema.type === 'object' && schema.properties ? (
              <Fields
                schema={schema}
                value={isObject(value) ? value : undefined}
                scope={name}
                ctx={ctx}
                skip={skip(name)}
                commit={(patch) => commit(name, adjustPatch(name, value, patch as JsonObject), false)}
              />
            ) : (
              <Whole schema={schema} value={value} scope={name} ctx={ctx} set={(next) => commit(name, next ?? (Array.isArray(value) ? [] : {}), true)} />
            )}
            {more?.(name, value)}
          </Block>
        );
      })}
      <div class="add-component">
        <button type="button" aria-expanded={adding} disabled={addable.length === 0} onClick={() => setAdding(!adding)}>
          <IconPlus /> Add component
        </button>
        {adding ? (
          <ul class="menu" aria-label="Components you can add">
            {addable.map((name) => (
              <li key={name}>
                <button
                  type="button"
                  class="choice"
                  onClick={() => {
                    setAdding(false);
                    add(name);
                  }}
                >
                  <strong>{name}</strong>
                  <span class="muted">{COMPONENT_BLURB[name]}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </>
  );
}

// -- several things, and prefabs -----------------------------------------------------------------------

/** What can be done with several things at once; the fields of each are there when it is selected alone. */
function SeveralInspector({ scene, ids, actions, edits }: { scene: SceneView; ids: readonly number[]; actions: readonly Action[]; edits: Edits }) {
  const [x, y] = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)];
  const names = ids.map((id) => entityOf(scene, id)?.name ?? '');
  const flat = ids.some((id) => entityOf(scene, id)?.components.Transform2D !== undefined);
  return (
    <div class="panel-body inspector-body">
      <h3 class="thing-title">{`${ids.length} things`}</h3>
      <p class="muted">{nameList(names.length > 8 ? [...names.slice(0, 7), `${names.length - 7} more`] : names)}</p>
      <ul class="do-list" aria-label="What can be done with them">
        {itemsOf(actions, ['thing.duplicate', 'thing.copy', 'thing.cut', 'thing.group', 'thing.prefab', 'thing.delete']).map((a) => (
          <li key={a.title}>
            <button type="button" disabled={a.disabled} onClick={a.run}>
              {a.icon ? <a.icon /> : null}
              <span class="name">{a.title}</span>
              {a.keys ? <kbd>{keysText(a.keys)}</kbd> : null}
            </button>
          </li>
        ))}
      </ul>
      <form
        class="move-by"
        onSubmit={(e) => {
          e.preventDefault();
          const by = [x, y].map((f) => Number(f.current?.value ?? 0));
          if (by.every(Number.isFinite) && by.some((n) => n !== 0)) void edits.moveBy(ids, flat ? [by[0] ?? 0, by[1] ?? 0] : [by[0] ?? 0, 0, by[1] ?? 0]);
        }}
      >
        <fieldset>
          <legend>Move them by</legend>
          <label>
            Across
            <input ref={x} type="number" step="any" defaultValue="0" />
          </label>
          <label>
            {flat ? 'Down' : 'Deep'}
            <input ref={y} type="number" step="any" defaultValue="0" />
          </label>
          <button type="submit">Move</button>
        </fieldset>
      </form>
    </div>
  );
}

function PrefabInspector({ host, ui, edits, schemas, prefab }: { host: EditorHost; ui: EditorUi; edits: Edits; schemas: SchemaSet; prefab: PrefabView }) {
  const { id } = prefab;
  const ctx: FormContext = { project: host.project, files: host.files, scene: undefined, entity: { id: 0, name: prefab.name, components: prefab.components } };
  return (
    <div class="panel-body inspector-body">
      <Row label="Name" for="prefab-name" extra={<span class="badge">prefab</span>}>
        <NameField id="prefab-name" label="Prefab name" value={prefab.name} onCommit={(name) => edits.setPrefab(id, { name: name.trim() || prefab.name })} />
      </Row>
      <p class="muted">
        A thing to make more of. Scripts make one with <code>{`world.spawn("${id}")`}</code>. Changing it here changes the ones that are made from now on.
      </p>
      <div class="actions">
        <button type="button" onClick={() => void edits.placePrefab(id)}>
          <IconPlus /> Put one in the scene
        </button>
        <button type="button" onClick={() => void edits.deletePrefab(id)}>
          <IconTrash /> Delete
        </button>
        <button type="button" onClick={() => ui.openPrefab(undefined)}>
          Close
        </button>
      </div>
      <Components
        components={prefab.components}
        ctx={ctx}
        schemas={schemas}
        kind={host.project.kind as Kind}
        skip={(name) => unusedFields(name, prefab.components, host.project.kind as Kind)}
        commit={(name, value, whole) => void edits.setPrefabComponent(id, name, value, whole)}
        remove={(name) => void edits.removePrefabComponent(id, name)}
        add={(name) => void edits.addPrefabComponent(id, name)}
      />
    </div>
  );
}

function TilemapFacts({ value, onPaint }: { value: unknown; onPaint(): void }) {
  const chunks = (isObject(value) ? (value.chunks as readonly TileChunk[] | undefined) : undefined) ?? [];
  return (
    <>
      <p class="muted">{mapFacts(chunks)}</p>
      <button type="button" onClick={onPaint}>
        <IconTiles /> Paint tiles
      </button>
    </>
  );
}

/** Only the picture of such a layer moves with the camera, so what a player can touch does not belong on it. */
function ParallaxNote({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <p class="caution">
      Only the picture of this layer moves. What a player can touch stays where it is, so it will not match what is seen: {nameList(names)}. Take{' '}
      {names.length === 1 ? 'it' : 'them'} off the layer, or make {names.length === 1 ? 'it' : 'them'} not solid.
    </p>
  );
}

// -- the project and the scene -----------------------------------------------------------------------

function ProjectInspector({
  host,
  edits,
  schemas,
  scene,
  onDownload,
}: {
  host: EditorHost;
  edits: Edits;
  schemas: SchemaSet;
  scene: SceneView | undefined;
  onDownload: (() => void) | undefined;
}) {
  const project = host.project;
  const kind = host.project.kind as Kind;
  const scenes = scenesOf(project);
  const entry = typeof project.entryScene === 'string' ? project.entryScene : '';
  const [isOpen, toggle] = useFolds();
  const ctx: FormContext = { project, files: host.files, scene, entity: undefined };
  const settings = isObject(project.settings) ? project.settings : {};
  const entities = scenes.reduce((n, s) => n + s.entities.length, 0);
  return (
    <div class="panel-body inspector-body">
      <p class="muted">Nothing is selected. Pick an entity in the scene to edit it.</p>
      <Block id="p-project" title="Project" open={isOpen('p-project')} onToggle={() => toggle('p-project')}>
        <Row label="Name" for="project-name-field">
          <NameField id="project-name-field" label="Project name" value={String(project.name ?? '')} onCommit={(name) => edits.updateProject({ name })} />
        </Row>
        <Row label="Starts in" for="project-entry">
          <select id="project-entry" value={entry} onChange={(e) => void edits.updateProject({ entryScene: e.currentTarget.value })}>
            {scenes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Row>
        <dl class="facts">
          <dt>Kind</dt>
          <dd>{KIND_LABEL[kind]}</dd>
          <dt>Scenes</dt>
          <dd>{scenes.length}</dd>
          <dt>Entities</dt>
          <dd>{entities}</dd>
          <dt>Files</dt>
          <dd>{host.files.size}</dd>
        </dl>
        {onDownload ? (
          <div class="actions">
            <button type="button" onClick={onDownload}>
              <IconDownload /> Download ZIP
            </button>
            <p class="muted">A ZIP file of this project's files, saved by your browser. Nothing is sent anywhere.</p>
          </div>
        ) : null}
      </Block>
      {scene ? (
        <Block id="p-scene" title={`Scene: ${scene.name}`} open={isOpen('p-scene')} onToggle={() => toggle('p-scene')}>
          <Row label="Name" for="scene-name-field">
            <NameField id="scene-name-field" label="Scene name" value={scene.name} onCommit={(name) => edits.renameScene(scene.id, name)} />
          </Row>
          <LookForm ctx={ctx} schemas={schemas} edits={edits} scene={scene} />
          <Fields
            schema={schemas.environment}
            value={isObject(scene.environment) ? scene.environment : undefined}
            scope="environment"
            ctx={ctx}
            skip={kind === '2d' ? ['fogColor', 'fogNear', 'fogFar', 'wet'] : kind === '3d' ? ['light'] : []}
            commit={(patch) => void edits.updateScene(scene.id, { environment: patch as JsonObject })}
          />
          <Fields
            schema={schemas.sound}
            value={isObject(scene.sound) ? scene.sound : undefined}
            scope="scene"
            ctx={ctx}
            commit={(patch) => void edits.updateScene(scene.id, { sound: patch as JsonObject })}
          />
        </Block>
      ) : null}
      <Block id="p-look" title="Look of the game" open={isOpen('p-look')} onToggle={() => toggle('p-look')}>
        <LookForm ctx={ctx} schemas={schemas} edits={edits} />
      </Block>
      <Block id="p-variables" title="Variables" open={isOpen('p-variables')} onToggle={() => toggle('p-variables')}>
        <VariableList project={project} edits={edits} />
      </Block>
      <Block id="p-settings" title="Game settings" open={isOpen('p-settings')} onToggle={() => toggle('p-settings')}>
        <Fields
          schema={schemas.settings as JSchema}
          value={settings}
          scope="settings"
          ctx={ctx}
          skip={['look', 'fade', ...(kind === '2d' ? ['render3d'] : kind === '3d' ? ['render2d'] : [])]}
          commit={(patch: Json) => void edits.updateProject({ settings: patch as JsonObject })}
        />
      </Block>
    </div>
  );
}
