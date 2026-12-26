/**
 * Bringing a figure out of Blender into the project: it is shown as it will be, with its movements, and with the few choices that matter. A file that was
 * brought in before takes the place of the old one; the dialog says beforehand what comes, what stays as it was changed here, and lets the person choose.
 */
import { type JsonObject, pictureSizeOf } from '@retro32/commands';
import { type Figure, type FigureOptions, figureOf, type Gltf, GltfError, openGltf, posedCorners } from '@retro32/importers';
import { base64OfBytes, encodePng, type ImageData8, PICTURE_LIMITS } from '@retro32/runtime';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useEscape, useModal } from './dialogs.tsx';
import type { Edits, FigureUse } from './edit.ts';
import { drawFigure } from './figure-view.ts';
import type { EditorHost } from './host.ts';
import { groupsIn } from './model-bring.tsx';
import { type ReadPicture, readPictureFile } from './picture-file.ts';
import { nameOfFile, resized } from './picture-tools.ts';
import { assetsOf, sceneOf } from './project-view.ts';

export interface ReadModel {
  file: string;
  bytes: Uint8Array;
  beside: ReadonlyMap<string, Uint8Array>;
  figure: Figure;
  /** Its pictures as they were read, by their numbers. */
  pictures: ReadPicture[];
}

const SIZE = { width: 320, height: 240 } as const;
/** A photograph is made smaller than this: at the size of a game's picture nobody sees more of it. */
const PHOTO_SIDE = 1024;
const SIDES = [1024, 512, 256, 128, 64] as const;

const opened = (r: Pick<ReadModel, 'bytes' | 'beside'>): Gltf => openGltf(r.bytes, r.beside);

export async function readModel(file: File, others: readonly File[]): Promise<ReadModel> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const beside = new Map(await Promise.all(others.map(async (f) => [f.name, new Uint8Array(await f.arrayBuffer())] as const)));
  let figure: Figure;
  try {
    figure = figureOf(opened({ bytes, beside }), {}, beside);
  } catch (e) {
    if (e instanceof GltfError) throw new Error(`${file.name} cannot be brought in: ${e.message}.`);
    throw e;
  }
  const pictures = await Promise.all(figure.pictures.map((p) => readPictureFile(new File([p.bytes as BlobPart], p.name, { type: typeOf(p.bytes) }))));
  return { file: file.name, bytes, beside, figure, pictures };
}
const typeOf = (b: Uint8Array): string => (b[0] === 0xff ? 'image/jpeg' : 'image/png');

const largest = (pictures: readonly { picture: ImageData8 }[]): number => Math.max(0, ...pictures.map(({ picture: p }) => Math.max(p.width, p.height)));
const smaller = (p: ImageData8, side: number): ImageData8 => {
  const by = side / Math.max(p.width, p.height);
  return by >= 1 ? p : resized(p, Math.max(1, Math.round(p.width * by)), Math.max(1, Math.round(p.height * by)));
};

const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((n) => typeof n === 'string') : []);
const some = (list: readonly string[], most = 12): string => `${list.slice(0, most).join(', ')}${list.length > most ? ` and ${list.length - most} more` : ''}`;

export function ModelDialog(p: { read: ReadModel; replace: string | undefined; host: EditorHost; scene: string; edits: Edits; onClose(): void }) {
  const { read, host, edits } = p;
  const dialog = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const groups = useMemo(() => groupsIn(host.project), []);
  const [group, setGroup] = useState(() => p.replace ?? [...groups].find(([, file]) => file === read.file)?.[0]);
  useModal(dialog, group === undefined ? first : done);
  useEscape(p.onClose);

  const scene = sceneOf(host.project, p.scene);
  const flat = host.project.kind === '2d';
  const hasPlayer = scene?.entities.some((e) => e.components.CharacterController3D) ?? false;
  const alive = read.figure.clips.length > 0 || read.figure.things.some((t) => t.bone);
  const [name, setName] = useState(() => nameOfFile(read.file));
  const [use, setUse] = useState<FigureUse>(alive ? (hasPlayer ? 'somebody' : 'player') : 'somebody');
  const [height, setHeight] = useState<number | undefined>(undefined);
  const [typed, setTyped] = useState(() => String(Number(read.figure.height.is.toFixed(2))));
  const [turn, setTurn] = useState(read.figure.turned);
  const sizes = useMemo(() => SIDES.filter((s) => s < largest(read.pictures)), [read]);
  const [side, setSide] = useState(() => {
    // The same as the last time, so that a picture that has not changed is the same.
    const had = group === undefined ? [] : assetsOf(host.project, 'texture').filter((a) => a.source.startsWith(`assets/${group}/`));
    const was = Math.max(0, ...had.flatMap((a) => Object.values(pictureSizeOf(host.files, a.source) ?? {})));
    if (was > 0) return SIDES.find((s) => s === was && s < largest(read.pictures)) ?? 0;
    return largest(read.pictures.filter((r) => r.lossy)) > PHOTO_SIDE ? PHOTO_SIDE : 0;
  });
  const [busy, setBusy] = useState(false);

  const pictures = useMemo(() => read.pictures.map(({ picture }) => (side > 0 ? smaller(picture, side) : picture)), [read, side]);
  const figure = useMemo((): Figure => {
    const imported = group === undefined ? undefined : assetsOf(host.project, 'mesh').find((a) => a.source.startsWith(`assets/${group}/`))?.imported;
    const options: FigureOptions = imported
      ? { size: imported.size ?? 1, turn: imported.turn === true, travel: imported.travel === true }
      : { turn, ...(height !== undefined ? { height } : {}) };
    return figureOf(opened(read), options, read.beside);
  }, [read, group, turn, height]);

  /** The pictures that cannot go into the project as they are in the file: other kinds than PNG, and those that were made smaller. */
  const given = useMemo(
    () => (): Record<string, string> =>
      Object.fromEntries(
        read.pictures.flatMap(({ bytes, picture }, i) => {
          const now = pictures[i] as ImageData8;
          return bytes && now === picture && bytes.length <= PICTURE_LIMITS.bytes ? [] : [[String(i), base64OfBytes(encodePng(now))]];
        }),
      ),
    [read, pictures],
  );
  const params = useMemo(
    () => (): JsonObject => ({
      file: read.file,
      data: base64OfBytes(read.bytes),
      ...(read.beside.size > 0 ? { beside: Object.fromEntries([...read.beside].map(([n, b]) => [n, base64OfBytes(b)])) } : {}),
      pictures: given(),
    }),
    [read, given],
  );

  // What would happen, for a file that comes again.
  const [report, setReport] = useState<JsonObject | string | undefined>(undefined);
  const [take, setTake] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let live = true;
    setReport(undefined);
    setTake(new Set());
    if (group === undefined) return;
    const timer = setTimeout(() => {
      host.call('model.import', { ...params(), id: group, replace: true, dryRun: true }).then(
        (r) => live && setReport(r),
        (e) => live && setReport(e instanceof Error ? e.message : String(e)),
      );
    }, 30);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [group, params]);

  const bringIn = async (): Promise<void> => {
    setBusy(true);
    // The files are written on this thread; the button shows that it is working first.
    await new Promise((r) => setTimeout(r, 16));
    const ok =
      group !== undefined
        ? await edits.bringFigureAgain(group, { ...params(), take: [...take] })
        : await edits.bringFigure(name, flat ? 'assets' : use, { ...params(), turn, ...(height !== undefined ? { height } : {}) });
    setBusy(false);
    if (ok) p.onClose();
  };

  const bones = figure.things.filter((t) => t.bone).length;
  const facts = [
    `${figure.triangles.toLocaleString('en-US')} triangle${figure.triangles === 1 ? '' : 's'}`,
    ...(bones > 0 ? [`${bones} bones`] : []),
    ...(figure.clips.length > 0 ? [`${figure.clips.length} movement${figure.clips.length === 1 ? '' : 's'}`] : []),
    `${Number(figure.height.is.toFixed(2))} m high`,
  ];
  const refused = typeof report === 'string' ? report : undefined;
  return (
    <div class="scrim">
      <div class="dialog wide" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="model-title">
        <form
          class="picture-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void bringIn();
          }}
        >
          <h2 id="model-title">{group === undefined ? `Bring in ${read.file}` : `Bring in ${read.file} again`}</h2>
          <FigurePreview figure={figure} pictures={pictures} name={read.file} />
          <p class="muted">{facts.join(' · ')}</p>
          {groups.size > 0 && p.replace === undefined ? (
            <label class="field">
              <span>What it is</span>
              <select value={group ?? ''} onChange={(e) => setGroup(e.currentTarget.value === '' ? undefined : e.currentTarget.value)}>
                <option value="">A new one</option>
                {[...groups].map(([id, file]) => (
                  <option key={id} value={id}>
                    {`${id} again, which came from ${file}`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {group === undefined ? (
            <>
              <label class="field">
                <span>Name</span>
                <input ref={first} type="text" value={name} maxLength={40} autoComplete="off" onInput={(e) => setName(e.currentTarget.value)} />
              </label>
              {flat ? null : (
                <label class="field">
                  <span>Use it as</span>
                  <select value={use} onChange={(e) => setUse(e.currentTarget.value as FigureUse)}>
                    {alive ? <option value="player">The hero: the player moves it, and the camera follows</option> : null}
                    <option value="somebody">{alive ? 'Somebody who stands there' : 'A thing in this scene'}</option>
                    {read.figure.things.some((t) => t.bone) ? null : <option value="assets">Only in Assets, for later</option>}
                  </select>
                </label>
              )}
              <label class="field">
                <span>Height in metres</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={typed}
                  onInput={(e) => {
                    setTyped(e.currentTarget.value);
                    const n = Number(e.currentTarget.value.replace(',', '.'));
                    if (n >= 0.01 && n <= 1000) setHeight(n);
                  }}
                />
              </label>
            </>
          ) : null}
          {sizes.length > 0 ? (
            <label class="field">
              <span>Its pictures</span>
              <select value={side} onChange={(e) => setSide(Number(e.currentTarget.value))}>
                <option value={0}>{`As they are, up to ${largest(read.pictures)} pixels`}</option>
                {sizes.map((s) => (
                  <option key={s} value={s}>
                    {`At most ${s} pixels${s <= 256 ? ', for a retro look' : ''}`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {group === undefined ? (
            <label class="switch">
              <input type="checkbox" role="switch" aria-checked={turn} checked={turn} onChange={(e) => setTurn(e.currentTarget.checked)} />
              <span>Turn it round (when it walks backwards, change this)</span>
            </label>
          ) : (
            <Changes report={report} take={take} onTake={setTake} />
          )}
          {refused ? <p class="problem">{refused}</p> : null}
          {flat ? <p class="problem">This is a 2D game, so the figure cannot be put into a scene. It goes into Assets.</p> : null}
          {figure.notes.length > 0 ? (
            <details>
              <summary>{`What is different from the file (${figure.notes.length})`}</summary>
              <ul class="model-notes">
                {figure.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </details>
          ) : null}
          <div class="row end">
            <button type="button" onClick={p.onClose}>
              Cancel
            </button>
            <button
              type="submit"
              class="primary"
              ref={done}
              disabled={busy || refused !== undefined || (group === undefined ? name.trim() === '' : report === undefined)}
            >
              {busy ? 'Working…' : group === undefined ? 'Bring in' : 'Bring in again'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** What a changed file changes, and what stays; for what was changed here the person can choose the one of the file. */
function Changes(p: { report: JsonObject | string | undefined; take: ReadonlySet<string>; onTake(next: ReadonlySet<string>): void }) {
  if (p.report === undefined) return <output class="muted">Looking at what has changed…</output>;
  if (typeof p.report === 'string') return null;
  const r = p.report;
  const choose = (name: string, on: boolean): void => {
    const next = new Set(p.take);
    if (on) next.add(name);
    else next.delete(name);
    p.onTake(next);
  };
  const lines: [string, string[]][] = [
    ['As in the file now', names(r.replaced)],
    ['New', names(r.added)],
    ['Not in the file any more; it stays here', names(r.gone)],
    ['Not in the file any more; it goes', names(r.removed)],
  ];
  const choices: [string, string[]][] = [
    ['Changed here. It stays, unless you take the one of the file:', names(r.kept)],
    ['In the file, and not here because you left it out or deleted it. Take it if you want it:', names(r.away)],
  ];
  return (
    <div class="model-changes">
      {r.wouldChange === false ? <p>The file is the same as the last time.</p> : null}
      {r.wouldChange === false ? null : (
        <p class="muted">The meshes are those of the file. What hangs from the bones, sizes, colours and events stay as they are here.</p>
      )}
      <dl>
        {lines.map(([label, list]) =>
          list.length > 0 ? (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{some(list)}</dd>
            </div>
          ) : null,
        )}
      </dl>
      {choices.map(([label, list]) =>
        list.length > 0 ? (
          <fieldset key={label}>
            <legend>{label}</legend>
            {list.map((name) => (
              <label class="switch" key={name}>
                <input type="checkbox" checked={p.take.has(name)} onChange={(e) => choose(name, e.currentTarget.checked)} />
                <span>{name}</span>
              </label>
            ))}
          </fieldset>
        ) : null,
      )}
    </div>
  );
}

/** The figure in its movement. It can be turned with the pointer and with the arrow keys. */
function FigurePreview({ figure, pictures, name }: { figure: Figure; pictures: readonly ImageData8[]; name: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [clip, setClip] = useState(() =>
    Math.max(
      0,
      figure.clips.findIndex((c) => /walk/i.test(c.name)),
    ),
  );
  const [plays, setPlays] = useState(() => !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const view = useRef({ yaw: 0.6, tilt: 0.25, time: 0, from: undefined as { x: number; y: number; yaw: number; tilt: number } | undefined, draw: () => {} });
  const moves = figure.clips.length > 0;
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const v = view.current;
    v.draw = () => {
      const seconds = figure.clips[clip]?.duration ?? 1;
      const { data } = drawFigure(figure, posedCorners(figure, moves ? clip : undefined, v.time % seconds), pictures, { ...v, ...SIZE, box: figure.box });
      context.putImageData(new ImageData(new Uint8ClampedArray(data), SIZE.width, SIZE.height), 0, 0);
      if (canvas.current) canvas.current.dataset.drawn = 'yes';
    };
    v.draw();
    if (!moves || !plays) return;
    let last = performance.now();
    let id = requestAnimationFrame(function tick(now) {
      v.time += Math.min(now - last, 100) / 1000;
      last = now;
      v.draw();
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [figure, pictures, clip, plays]);
  const turn = (yaw: number, tilt: number): void => {
    view.current.yaw = yaw;
    view.current.tilt = Math.min(Math.max(tilt, -0.4), 1.4);
    view.current.draw();
  };
  return (
    <div class="model-preview">
      <canvas
        ref={canvas}
        {...SIZE}
        data-drawn="no"
        role="img"
        tabIndex={0}
        aria-label={`${name} as it will look. The arrow keys turn it.`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          view.current.from = { x: e.clientX, y: e.clientY, yaw: view.current.yaw, tilt: view.current.tilt };
        }}
        onPointerMove={(e) => {
          const { from } = view.current;
          if (from) turn(from.yaw + (e.clientX - from.x) * 0.01, from.tilt + (e.clientY - from.y) * 0.01);
        }}
        onPointerUp={() => {
          view.current.from = undefined;
        }}
        onPointerCancel={() => {
          view.current.from = undefined;
        }}
        onKeyDown={(e) => {
          const step = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, 0.15], ArrowDown: [0, -0.15] }[e.key];
          if (!step) return;
          e.preventDefault();
          turn(view.current.yaw + (step[0] as number), view.current.tilt + (step[1] as number));
        }}
      />
      {moves ? (
        <div class="row">
          <select
            aria-label="Movement"
            value={clip}
            onChange={(e) => {
              view.current.time = 0;
              setClip(Number(e.currentTarget.value));
            }}
          >
            {figure.clips.map((c, i) => (
              <option key={c.name} value={i}>
                {`${c.name} (${Number(c.duration.toFixed(1))} s)`}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => setPlays(!plays)}>
            {plays ? 'Hold still' : 'Move'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
