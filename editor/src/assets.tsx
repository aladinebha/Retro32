/**
 * The asset browser: the assets of the project with a picture of each, what uses them and what can be done with them (put in the
 * scene, put on the selected entity, cut into frames differently, renamed, removed), and the sheet that adds the engine's built-in
 * pictures and meshes. It reads the project and sends commands through `Edits`; it keeps nothing of its own but what is open.
 */
import { isPictureFile, type JsonObject } from '@retro32/commands';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  ASSET_KIND_LABEL,
  type AssetEntry,
  assetGroups,
  assetNote,
  type BuiltinEntry,
  builtinName,
  parseBuiltins,
  recordingsIn,
  sizeNote,
  soundOf,
  whoUses,
} from './asset-model.ts';
import { drawAtlas, drawCrop, drawMesh, drawThumb, thumbCrop } from './asset-preview.ts';
import { Prompt, useEscape, useModal } from './dialogs.tsx';
import type { Edits } from './edit.ts';
import type { EditorHost } from './host.ts';
import { IconPlus } from './icons.tsx';
import { meshOfSource } from './mesh-shapes.ts';
import { groupOf, ModelButton } from './model-bring.tsx';
import { PictureButton } from './picture-bring.tsx';
import { imageOfSource } from './pictures.ts';
import { AS_HERO } from './presets.ts';
import { type AssetView, assetsOf, entityOf, sceneOf } from './project-view.ts';
import { NumberInput, Switch } from './schema-form.tsx';
import { ListenButton } from './sound-listen.tsx';
import type { AddSoundDialog, SoundDetail } from './sound-panel.tsx';
import { messageOf, toast } from './toasts.ts';
import type { EditorUi } from './ui-state.ts';
import { useSelected, useStore } from './use-store.ts';

// -- what the engine offers ----------------------------------------------------------------------------

const offers = new WeakMap<EditorHost, Promise<BuiltinEntry[]>>();

/** The built-in sources, asked of the command layer once for each open project. */
function builtinsOf(host: EditorHost): Promise<BuiltinEntry[]> {
  let p = offers.get(host);
  if (!p) {
    p = host.call('asset.builtins', {}).then(parseBuiltins);
    offers.set(host, p);
    p.catch(() => offers.delete(host));
  }
  return p;
}

function useBuiltins(host: EditorHost): BuiltinEntry[] | undefined {
  const [list, setList] = useState<BuiltinEntry[] | undefined>(undefined);
  useEffect(() => {
    let live = true;
    builtinsOf(host).then(
      (b) => live && setList(b),
      (e) => toast('error', `Could not read the pictures and shapes that come with the engine: ${messageOf(e)}`),
    );
    return () => {
      live = false;
    };
  }, [host]);
  return list;
}

// -- pictures ------------------------------------------------------------------------------------------

/** Whether an asset of this kind is a picture. */
const isDrawn = (kind: AssetView['kind']): boolean => kind === 'atlas' || kind === 'texture';

/** Tells one cut of a sheet from another. */
const cutKey = (a: Pick<AssetView, 'grid' | 'rects' | 'shape'>): string => JSON.stringify(a.grid ?? a.rects ?? a.shape ?? '');

/** A small picture of an asset; a script and a sound have none, and get a mark. */
export function Thumb({
  asset,
  side,
  host,
}: {
  asset: Pick<AssetView, 'kind' | 'source' | 'grid' | 'rects' | 'font' | 'shape'>;
  side: number;
  host: EditorHost;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = cutKey(asset);
  const image = !isDrawn(asset.kind) ? undefined : imageOfSource(asset.source, host.files);
  useEffect(() => {
    const canvas = ref.current;
    if (canvas) canvas.dataset.drawn = drawThumb(canvas, asset, image, side, host.files) ? 'yes' : 'no';
  }, [asset.kind, asset.source, key, side, image]);
  if (asset.kind === 'script' || asset.kind === 'sound') {
    return (
      <span class="thumb-box file" aria-hidden="true">
        {asset.kind === 'sound' ? '♪' : 'TS'}
      </span>
    );
  }
  return (
    <span class="thumb-box" aria-hidden="true">
      <canvas ref={ref} data-drawn="no" />
    </span>
  );
}

/** The large picture of the open asset: a sprite sheet with its frames outlined and numbered, a texture, a mesh. */
function Picture({ asset, host }: { asset: AssetView; host: EditorHost }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = cutKey(asset);
  const image = !isDrawn(asset.kind) ? undefined : imageOfSource(asset.source, host.files);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let drawn = false;
    if (asset.kind === 'mesh') {
      const mesh = meshOfSource(asset.source, asset.shape, host.files);
      drawn = mesh ? drawMesh(canvas, mesh, 168) : false;
    } else if (image) {
      drawn =
        asset.kind === 'atlas'
          ? drawAtlas(canvas, image, asset, { w: 300, h: 168 })
          : drawCrop(canvas, image, thumbCrop('texture', undefined, image), { w: 300, h: 168 });
    }
    canvas.dataset.drawn = drawn ? 'yes' : 'no';
  }, [asset.kind, asset.source, key, image]);
  if (asset.kind === 'script' || asset.kind === 'sound') return null;
  return (
    <div class="asset-picture">
      <canvas
        ref={ref}
        data-drawn="no"
        role="img"
        aria-label={`${asset.id}: ${ASSET_KIND_LABEL[asset.kind].one.toLowerCase()} from ${builtinName(asset.source)}`}
      />
    </div>
  );
}

// -- the list ------------------------------------------------------------------------------------------

/**
 * The assets of the project: look at one, put it to use, change it, remove it; add the engine's. The one that is open is shown under its name, or
 * `beside` the list, where there is room.
 */
export function AssetList({ host, ui, edits, beside }: { host: EditorHost; ui: EditorUi; edits: Edits; beside: boolean }) {
  useSelected(host.state, (s) => s.revision);
  const open = useStore(ui.asset);
  const builtins = useBuiltins(host);
  const said = recordingsIn(host.project);
  const groups = assetGroups(host.project, said);
  const shown = beside ? groups.flatMap((g) => g.entries).find((e) => e.asset.id === open) : undefined;
  const infoOf = (a: AssetView): BuiltinEntry | undefined => builtins?.find((b) => b.source === a.source);
  const list = (
    <div class="panel-body tree-panel">
      <div class="toolbar">
        <button type="button" onClick={() => ui.asking.set('asset')}>
          <IconPlus /> Add asset
        </button>
        <button type="button" onClick={() => ui.asking.set('sound')}>
          <IconPlus /> Add sound
        </button>
      </div>
      {groups.length === 0 ? (
        <p class="muted">
          This project has no assets yet. Assets are the pictures and 3D shapes a game draws, the sounds it plays and the scripts it runs. Press Add asset or
          Add sound to take some of the ones that come with the engine or to bring in your own. Files can also be dropped here.
        </p>
      ) : (
        groups.map((g) => (
          <section key={g.kind} aria-labelledby={`assets-${g.kind}`}>
            <h3 class="group-title" id={`assets-${g.kind}`}>
              {g.label}
            </h3>
            <ul class="asset-list">
              {g.entries.map((e) => (
                <AssetItem key={e.asset.id} entry={e} open={open === e.asset.id} beside={beside} builtins={builtins} host={host} ui={ui} edits={edits} />
              ))}
            </ul>
          </section>
        ))
      )}
      {said.size === 0 ? null : (
        <p class="muted">
          The {said.size === 1 ? 'recording of a line is' : `${said.size} recordings of lines are`} beside the lines:{' '}
          <button
            type="button"
            onClick={() => {
              ui.languages.set(true);
              ui.go('story');
            }}
          >
            Languages
          </button>
        </p>
      )}
    </div>
  );
  if (!beside) return list;
  return (
    <div class="assets-beside">
      {list}
      <div class="panel-body">
        {shown ? (
          <AssetDetail key={shown.asset.id} entry={shown} info={infoOf(shown.asset)} builtins={builtins} host={host} ui={ui} edits={edits} />
        ) : (
          <p class="muted">Pick an asset to see it, to put it into the scene, or to change it.</p>
        )}
      </div>
    </div>
  );
}

function AssetItem(p: {
  entry: AssetEntry;
  open: boolean;
  beside: boolean;
  builtins: BuiltinEntry[] | undefined;
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
}) {
  const { asset, uses } = p.entry;
  const row = useRef<HTMLLIElement>(null);
  const info = p.builtins?.find((b) => b.source === asset.source);
  useEffect(() => {
    if (p.open) row.current?.scrollIntoView?.({ block: 'nearest' });
  }, [p.open]);
  const used = uses.length === 0 ? 'not used yet' : `used by ${whoUses(uses, 2)}`;
  return (
    <li ref={row} class={[p.open ? 'selected' : '', asset.kind === 'sound' ? 'sound' : ''].join(' ').trim()} data-asset={asset.id}>
      {asset.kind === 'sound' ? <ListenButton place={`row/${asset.id}`} asset={soundOf(asset)} host={p.host} /> : null}
      <button type="button" class="asset-open" aria-expanded={p.open} onClick={() => p.ui.selectAsset(p.open ? undefined : asset.id)}>
        <Thumb asset={asset} side={44} host={p.host} />
        <span class="text">
          <span class="name">{asset.id}</span>
          <span class="note">{`${assetNote(asset, info)} · ${used}`}</span>
        </span>
      </button>
      {p.open && !p.beside ? <AssetDetail entry={p.entry} info={info} builtins={p.builtins} host={p.host} ui={p.ui} edits={p.edits} /> : null}
    </li>
  );
}

// -- one asset -----------------------------------------------------------------------------------------

const MAX_USES_SHOWN = 5;

function AssetDetail(p: {
  entry: AssetEntry;
  info: BuiltinEntry | undefined;
  builtins: BuiltinEntry[] | undefined;
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
}) {
  const { asset, uses } = p.entry;
  const { host, ui, edits } = p;
  const sel = useStore(ui.selection);
  const [renaming, setRenaming] = useState(false);
  const entity = entityOf(sceneOf(host.project, sel.scene), sel.entity);
  const kind = asset.kind === 'sound' ? soundOf(asset).group : undefined;
  const group = kind === 'music' || kind === 'ambience' ? kind : undefined;
  const group3d = groupOf(asset);
  const makes: Record<AssetView['kind'], string> = {
    atlas: 'A sprite of this picture at the middle of the screen',
    texture: 'A mesh painted with this texture',
    mesh: 'This mesh at the origin',
    sound: 'An entity that can be heard from where it is',
    script: 'An entity that runs this script',
  };
  const hasFile = asset.kind === 'script' && host.files.has(asset.source);
  const sources = (p.builtins ?? []).filter((b) => (asset.kind === 'mesh' ? b.type === 'mesh' : b.type === 'image'));
  const panel = useSoundPanel(asset.kind === 'sound');
  const own = asset.kind === 'mesh' ? [] : [...host.files.keys()].filter(isPictureFile).sort();
  return (
    <section class="asset-detail" aria-label={`${asset.id}`}>
      <Picture asset={asset} host={host} />
      {p.info?.description ? <p class="muted">{p.info.description}</p> : null}
      {asset.kind === 'sound' ? (
        panel ? (
          <panel.SoundDetail asset={soundOf(asset)} host={host} edits={edits} />
        ) : null
      ) : asset.kind === 'script' ? (
        <p class="muted">
          The file <code>{asset.source}</code>
          {hasFile ? '' : ' is missing from the project'}.
        </p>
      ) : (
        <div class="field-row">
          <div class="field-head">
            <label for={`asset-source-${asset.id}`}>Made from</label>
          </div>
          <select
            id={`asset-source-${asset.id}`}
            value={asset.source}
            onChange={(e) => {
              const select = e.currentTarget;
              const next = sources.find((b) => b.source === select.value);
              void edits
                .updateAsset(asset.id, { source: select.value, ...(asset.kind === 'atlas' && next?.grid ? { grid: next.grid as unknown as JsonObject } : {}) })
                .then((ok) => {
                  if (!ok) select.value = asset.source;
                });
            }}
          >
            {sources.some((b) => b.source === asset.source) || own.includes(asset.source) ? null : (
              <option value={asset.source}>{builtinName(asset.source)}</option>
            )}
            {own.map((path) => (
              <option key={path} value={path}>
                {`${path.replace(/^assets\//, '')} (your picture)`}
              </option>
            ))}
            {sources.map((b) => (
              <option key={b.source} value={b.source}>
                {`${builtinName(b.source)} (${sizeNote(b)})`}
              </option>
            ))}
          </select>
        </div>
      )}
      {asset.kind === 'atlas' || asset.kind === 'texture' ? (
        <div class="actions">
          {asset.kind === 'atlas' ? (
            <button type="button" class="primary" onClick={() => ui.openSheet(asset.id)}>
              Edit frames and clips
            </button>
          ) : null}
          <PictureButton ui={ui} label="Another picture…" replace={asset.id} />
        </div>
      ) : null}
      {group3d !== undefined && asset.kind === 'mesh' ? (
        <div class="actions">
          <p class="muted">{`From ${asset.imported?.file}.`}</p>
          <ModelButton ui={ui} label="Bring in again…" replace={group3d} />
        </div>
      ) : null}
      {asset.kind === 'atlas' ? <GridFields asset={asset} edits={edits} /> : null}
      {asset.kind === 'texture' ? (
        <div class="field-row">
          <div class="field-head">
            <label for={`asset-repeat-${asset.id}`}>Repeat past the edge</label>
          </div>
          <Switch
            id={`asset-repeat-${asset.id}`}
            value={asset.repeat}
            fallback={true}
            onCommit={(next) => void edits.updateAsset(asset.id, { repeat: next === true })}
          />
        </div>
      ) : null}
      {asset.kind === 'texture' ? (
        <DetailFields asset={asset} others={assetsOf(host.project, 'texture').filter((a) => a.id !== asset.id)} edits={edits} />
      ) : null}
      <div class="uses">
        <h4>{uses.length === 0 ? 'Not used yet' : `Used by ${new Set(uses.map((u) => u.who)).size}`}</h4>
        {uses.length > 0 ? (
          <ul>
            {uses.slice(0, MAX_USES_SHOWN).map((u) => (
              <li key={`${u.who}/${u.scene ?? u.prefab}/${u.entity ?? ''}/${u.component}.${u.field}`}>
                <span class="text">
                  <span class="name">{u.who}</span>
                  <span class="note">{`${u.component}.${u.field}`}</span>
                </span>
                {u.scene !== undefined && u.entity !== undefined ? (
                  <button
                    type="button"
                    aria-label={`Select ${u.who}`}
                    onClick={() => {
                      ui.showScene(u.scene as string);
                      ui.select(u.entity);
                    }}
                  >
                    Select
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {uses.length > MAX_USES_SHOWN ? <p class="muted">{`and ${uses.length - MAX_USES_SHOWN} more`}</p> : null}
      </div>
      <div class="actions">
        {group ? (
          <button type="button" class="primary" onClick={() => void edits.soundOfScene(asset.id, group)}>
            {`Use as ${group} of the scene`}
          </button>
        ) : null}
        <button type="button" class={group === undefined ? 'primary' : ''} title={makes[asset.kind]} onClick={() => void edits.useAsset(asset.id, 'new')}>
          Add to scene
        </button>
        <button type="button" onClick={() => void edits.useAsset(asset.id, 'selected')}>
          {entity ? `Use on ${entity.name}` : 'Use on selected'}
        </button>
        {asset.kind === 'atlas' && !asset.font ? (
          <button type="button" title={AS_HERO} onClick={() => void edits.useAsHero(asset.id).then((text) => text !== undefined && toast('info', text))}>
            Use as hero
          </button>
        ) : null}
        {hasFile ? (
          <button type="button" onClick={() => void edits.openScript(asset.source)}>
            Open
          </button>
        ) : null}
        <button type="button" onClick={() => setRenaming(true)}>
          Rename
        </button>
        <button type="button" class="danger" onClick={() => void edits.removeAsset(asset.id)}>
          Remove
        </button>
      </div>
      {renaming ? (
        <Prompt
          title={`Rename ${asset.id}`}
          label="Name"
          initial={asset.id}
          action="Rename"
          max={64}
          onCancel={() => setRenaming(false)}
          onSubmit={(name) => {
            setRenaming(false);
            void edits.renameAsset(asset.id, name);
          }}
        />
      ) : null}
    </section>
  );
}

/** The fine texture that is laid over this one for whoever comes close: which one, how many metres it covers, and how much of it is seen. */
function DetailFields({ asset, others, edits }: { asset: AssetView; others: readonly AssetView[]; edits: Edits }) {
  const now = asset.detail;
  // A field the person emptied is shown again as the project has it.
  const [again, setAgain] = useState(0);
  if (!now && others.length === 0) return null;
  const commit = (next: { texture: string; size: number; strength?: number } | false): void => {
    void edits.updateAsset(asset.id, { detail: next }).then((ok) => {
      if (!ok) setAgain((n) => n + 1);
    });
  };
  const id = `asset-detail-${asset.id}`;
  return (
    <fieldset class="grid-fields" key={again}>
      <legend>Close up</legend>
      <div class="field-row">
        <div class="field-head">
          <label for={id}>Laid over it</label>
        </div>
        <select
          id={id}
          value={now?.texture ?? ''}
          title="A fine texture that is seen when somebody comes close, so that this one is not blurred there"
          onChange={(e) => {
            const texture = e.currentTarget.value;
            commit(texture !== '' && { size: 1, strength: 0.6, ...now, texture });
          }}
        >
          <option value="">Nothing</option>
          {others.map((a) => (
            <option key={a.id} value={a.id}>
              {a.id}
            </option>
          ))}
        </select>
      </div>
      {now ? (
        <>
          <div class="field-row">
            <div class="field-head">
              <label for={`${id}-size`}>Metres it covers</label>
            </div>
            <NumberInput
              id={`${id}-size`}
              value={now.size}
              min={0.01}
              max={1000}
              onCommit={(n) => (n === null ? setAgain(again + 1) : commit({ ...now, size: n }))}
            />
          </div>
          <div class="field-row">
            <div class="field-head">
              <label for={`${id}-strength`}>How much of it</label>
            </div>
            <NumberInput
              id={`${id}-strength`}
              value={now.strength ?? 1}
              min={0}
              max={1}
              onCommit={(n) => (n === null ? setAgain(again + 1) : commit({ ...now, strength: n }))}
            />
          </div>
        </>
      ) : null}
    </fieldset>
  );
}

/** How a sprite sheet is cut into frames: the size of a frame, how many to a row, how many in all, and where the first starts. */
function GridFields({ asset, edits }: { asset: AssetView; edits: Edits }) {
  const g = asset.grid;
  // A field the person emptied is shown again as the project has it.
  const [again, setAgain] = useState(0);
  if (!g) return <p class="muted">The frames of this sheet are cut by hand.</p>;
  const [ox, oy] = g.origin ?? [0, 0];
  const fields: { key: string; label: string; value: number; min: number; max: number }[] = [
    { key: 'w', label: 'Frame width', value: g.cell[0], min: 1, max: 1024 },
    { key: 'h', label: 'Frame height', value: g.cell[1], min: 1, max: 1024 },
    { key: 'columns', label: 'Frames per row', value: g.columns, min: 1, max: 256 },
    { key: 'frames', label: 'Frames', value: g.frames, min: 1, max: 4096 },
    { key: 'ox', label: 'Starts at x', value: ox, min: 0, max: 4096 },
    { key: 'oy', label: 'Starts at y', value: oy, min: 0, max: 4096 },
  ];
  const commit = (key: string, n: number): void => {
    const v = { w: g.cell[0], h: g.cell[1], columns: g.columns, frames: g.frames, ox, oy, [key]: n };
    const grid: JsonObject = {
      cell: [v.w, v.h],
      columns: v.columns,
      frames: v.frames,
      ...(v.ox !== 0 || v.oy !== 0 || g.origin ? { origin: [v.ox, v.oy] } : {}),
    };
    void edits.updateAsset(asset.id, { grid }).then((ok) => {
      if (!ok) setAgain((n) => n + 1);
    });
  };
  return (
    <fieldset class="grid-fields" key={again}>
      <legend>Frames</legend>
      {fields.map((f) => (
        <div class="field-row" key={f.key}>
          <div class="field-head">
            <label for={`asset-grid-${asset.id}-${f.key}`}>{f.label}</label>
          </div>
          <NumberInput
            id={`asset-grid-${asset.id}-${f.key}`}
            value={f.value}
            integer
            min={f.min}
            max={f.max}
            onCommit={(n) => {
              if (n === null) {
                toast('error', `${f.label} needs a number.`);
                setAgain((x) => x + 1);
              } else commit(f.key, n);
            }}
          />
        </div>
      ))}
    </fieldset>
  );
}

/** What belongs to sounds is a part of the page that loads when it is first needed. */
export function useSoundPanel(wanted: boolean): SoundPanel | undefined {
  const [panel, setPanel] = useState<SoundPanel | undefined>(loadedPanel);
  useEffect(() => {
    if (!wanted || panel) return;
    let live = true;
    import('./sound-panel.tsx').then(
      (m) => {
        loadedPanel = m;
        if (live) setPanel(m);
      },
      (e) => toast('error', `Could not load the tools for sounds: ${messageOf(e)}`),
    );
    return () => {
      live = false;
    };
  }, [wanted, panel]);
  return panel;
}
type SoundPanel = { AddSoundDialog: typeof AddSoundDialog; SoundDetail: typeof SoundDetail };
let loadedPanel: SoundPanel | undefined;

// -- adding --------------------------------------------------------------------------------------------

/** The sheet that adds the engine's built-in pictures and meshes. It stays open, so that several can be added; the rows say what has been. */
export function AddAssetDialog({ host, ui, edits, onClose }: { host: EditorHost; ui: EditorUi; edits: Edits; onClose(): void }) {
  useStore(host.state);
  const builtins = useBuiltins(host);
  const dialog = useRef<HTMLDivElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  useModal(dialog, done);
  useEscape(onClose);
  const existing = assetsOf(host.project);
  const row = (b: BuiltinEntry) => {
    const name = builtinName(b.source);
    const have = existing.filter((a) => a.source === b.source);
    const add = (kind: 'atlas' | 'texture' | 'mesh') => () => void edits.addAsset(b.source, kind);
    return (
      <li class="builtin" key={b.source} data-source={b.source}>
        <Thumb asset={{ kind: b.type === 'mesh' ? 'mesh' : 'texture', source: b.source }} side={56} host={host} />
        <div class="text">
          <span class="name">{name}</span>
          <span class="note">{sizeNote(b)}</span>
          <span class="desc">{b.description}</span>
          {have.length > 0 ? <span class="added">{`In this project as ${have.map((a) => a.id).join(', ')}`}</span> : null}
        </div>
        <div class="actions">
          {b.kinds.includes('atlas') && b.grid ? (
            <button type="button" aria-label={`Add ${name} as a sprite sheet`} onClick={add('atlas')}>
              Sprite sheet
            </button>
          ) : null}
          {b.kinds.includes('texture') ? (
            <button type="button" aria-label={`Add ${name} as a texture`} onClick={add('texture')}>
              Texture
            </button>
          ) : null}
          {b.kinds.includes('mesh') ? (
            <button type="button" aria-label={`Add ${name} as a mesh`} onClick={add('mesh')}>
              Add
            </button>
          ) : null}
        </div>
      </li>
    );
  };
  return (
    <div class="scrim">
      <div class="dialog wide" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="add-asset-title">
        <h2 id="add-asset-title">Add an asset</h2>
        <h3 class="group-title">Your own picture</h3>
        <div class="own-picture">
          <PictureButton ui={ui} label="Choose a picture…" primary onChosen={onClose} />
          <p class="muted">
            PNG, JPEG, WebP or GIF. You can also drop a picture anywhere on the editor, or paste one. It stays on this device, in your project.
          </p>
        </div>
        <h3 class="group-title">Your own figure or thing in 3D</h3>
        <div class="own-picture">
          <ModelButton ui={ui} label="Choose a 3D file…" onChosen={onClose} />
          <p class="muted">
            A .glb file, as Blender saves it with File, Export, glTF 2.0: with its bones, its movements and its pictures. Drop the file again after a change,
            and what you have done here stays.
          </p>
        </div>
        {builtins === undefined ? (
          <output class="muted">Loading…</output>
        ) : (
          <>
            <h3 class="group-title">Pictures from the engine</h3>
            <ul class="builtin-list" aria-label="Pictures">
              {builtins.filter((b) => b.type === 'image').map(row)}
            </ul>
            <h3 class="group-title">3D shapes from the engine</h3>
            <ul class="builtin-list" aria-label="3D shapes">
              {builtins.filter((b) => b.type === 'mesh').map(row)}
            </ul>
          </>
        )}
        <div class="row end">
          <button type="button" class="primary" ref={done} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
