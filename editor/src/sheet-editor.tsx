/**
 * The sprite editor: a sprite sheet with its frames on the left, and on the right either how it is cut (equal frames or by hand, pivots, solid parts) or
 * its animation clips with a preview that plays them. It takes the place of the viewport while it is open. Every change is one command and one undo step.
 */
import type { ImageData8 } from '@retro32/renderer/resources';
import {
  clipSeconds,
  cutPicture,
  cutProblem,
  findFrames,
  frameBounds,
  frameCount,
  framePivot,
  frameRect,
  inPalette,
  type Rect4,
  type Sheet,
  type SheetClip,
  type SheetFont,
  seenPart,
} from '@retro32/runtime';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { cropOf, drawCrop, surfaceOf } from './asset-preview.ts';
import { Prompt } from './dialogs.tsx';
import type { Edits } from './edit.ts';
import type { EditorHost } from './host.ts';
import { IconHand, IconPause, IconPlay, IconPlus, IconStep } from './icons.tsx';
import { type Lane, Lanes } from './lanes.tsx';
import { PalettesPanel } from './palettes-panel.tsx';
import { imageOfSource } from './pictures.ts';
import { AS_HERO } from './presets.ts';
import { type AssetView, assetsOf, entityOf, nameList, sceneOf } from './project-view.ts';
import { NumberInput } from './schema-form.tsx';
import { SheetCanvas, type SheetTool } from './sheet-canvas.ts';
import {
  beside,
  type ClipFrames,
  clipBox,
  clipFrames,
  colliderOf,
  defaultPivotOf,
  EVENT_NAME,
  eventsMoved,
  eventsSet,
  eventText,
  frameMoved,
  framesAdded,
  frameTaken,
  type HandCut,
  MAX_CLIP_FRAMES,
  nextFrameTime,
  type PivotPlace,
  pick,
  pivotSteps,
  previewAt,
  type Stay,
  seenTogether,
  stayMoved,
  stayOf,
  staysOf,
  tilesMovingWith,
  withFrame,
  withFrameMoved,
  withFrameRect,
  withoutFrames,
} from './sheet-model.ts';
import { Store } from './store.ts';
import { mapsShowing } from './tile-model.ts';
import { toast } from './toasts.ts';
import { INK, sheer } from './ui/ink.ts';
import type { EditorUi } from './ui-state.ts';
import { usePending } from './use-pending.ts';
import { useSelected, useStore } from './use-store.ts';
import { percent } from './view2d.ts';

interface SheetProps {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  id: string;
}

const TOOLS: { id: SheetTool; label: string; hint: string }[] = [
  { id: 'pick', label: 'Pick', hint: 'Tap a frame to pick it, or several with Several.' },
  { id: 'cut', label: 'Cut', hint: 'Drag a box around a picture: it becomes a frame.' },
  { id: 'pivot', label: 'Pivot', hint: 'Tap where the frame stands: usually the feet.' },
  { id: 'solid', label: 'Solid', hint: 'Drag a box around the solid part of a frame.' },
];

const allFrames = (sheet: Sheet): number[] => Array.from({ length: frameCount(sheet) }, (_, i) => i);
const framesText = (n: number): string => `${n} frame${n === 1 ? '' : 's'}`;

export function SheetEditor({ host, ui, edits, id }: SheetProps) {
  useStore(host.state);
  const asset = assetsOf(host.project, 'atlas').find((a) => a.id === id);
  const image = asset ? imageOfSource(asset.source, host.files) : undefined;
  const fallback = defaultPivotOf(host.project);
  const [tab, setTab] = useState<'frames' | 'clips' | 'colors'>(asset?.clips ? 'clips' : 'frames');
  const [tool, setTool] = useState<SheetTool>('pick');
  const [several, setSeveral] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [every, setEvery] = useState(true);
  const [clip, setClip] = useState<string | undefined>(() => Object.keys(asset?.clips ?? {})[0]);
  const [at, setAt] = useState<number | undefined>(undefined);
  const [palette, setPalette] = useState<string | undefined>(undefined);
  const [proposal, setProposal] = useState<readonly Rect4[] | undefined>(undefined);
  const area = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<SheetCanvas | undefined>(undefined);

  const wears = palette !== undefined && tab === 'colors' ? asset?.palettes?.[palette] : undefined;
  const seen = useMemo(() => (image && wears ? inPalette(image, wears) : image), [image, wears]);
  const count = asset ? frameCount(asset) : 0;
  const clips = asset?.clips ?? {};
  const open = clip !== undefined && Object.hasOwn(clips, clip) ? clip : Object.keys(clips)[0];
  // A new cut can take picked frames away.
  const picked = useMemo(() => new Set([...selected].filter((f) => f < count)), [selected, count]);
  const current = tab === 'frames' ? tool : 'pick';

  const run = (cut: HandCut | undefined, then?: () => void): void => {
    if (cut) void edits.cutSheet(id, cut).then((ok) => ok && then?.());
  };
  // The canvas is made once; it calls whatever these are at the time.
  const gestures = useRef({
    onPick: (_f: number | undefined, _add: boolean) => {},
    onPivot: (_f: number, _at: [number, number]) => {},
    onSolid: (_f: number, _b: Rect4) => {},
    onCut: (_b: Rect4) => {},
  });
  gestures.current = {
    onPick: (frame, add) => {
      const c = open !== undefined ? clips[open] : undefined;
      if (tab === 'clips' && c && open !== undefined) {
        if (frame === undefined) return;
        const next = framesAdded(c, [frame], at === undefined ? undefined : at + 1);
        if (!next) toast('error', 'A clip has at most 256 frames.');
        else void edits.changeClip(id, open, next).then((ok) => ok && setAt(at === undefined ? undefined : at + 1));
      } else setSelected(pick(picked, frame, add || several));
    },
    onPivot: (frame, pivot) => {
      const own = !every || asset?.frameData?.some((f) => f.frame === frame && f.pivot);
      void edits.frameData(id, own ? { frames: every || !picked.has(frame) ? [frame] : [...picked], pivot } : { pivot });
      if (!picked.has(frame)) setSelected(new Set([frame]));
    },
    onSolid: (frame, bounds) => {
      void edits.frameData(id, every ? { bounds } : { frames: picked.has(frame) ? [...picked] : [frame], bounds });
      if (!picked.has(frame)) setSelected(new Set([frame]));
    },
    onCut: (rect) => {
      if (!asset) return;
      const cut = withFrame(asset, rect);
      if (!cut) toast('error', 'A sheet has at most 4096 frames.');
      run(cut, () => setSelected(new Set([cut ? cut.rects.length - 1 : 0])));
    },
  };
  useEffect(() => {
    if (!canvas.current || !area.current) return;
    const made = new SheetCanvas(canvas.current, area.current, {
      onPick: (f, add) => gestures.current.onPick(f, add),
      onPivot: (f, p) => gestures.current.onPivot(f, p),
      onSolid: (f, b) => gestures.current.onSolid(f, b),
      onCut: (b) => gestures.current.onCut(b),
    });
    setView(made);
    // The browser checks aim at pixels of the picture with this.
    (canvas.current as HTMLCanvasElement & { sheetPoint?: SheetCanvas['pagePoint'] }).sheetPoint = (x, y) => made.pagePoint(x, y);
    return () => made.dispose();
  }, []);
  const inClip = open !== undefined && tab === 'clips' ? new Set(at === undefined ? [] : [clips[open]?.frames[at] ?? -1]) : picked;
  useEffect(() => {
    if (view && asset) view.set({ image: seen, sheet: asset, fallback, selected: inClip, tool: current, proposal: tab === 'frames' ? proposal : undefined });
  });

  if (!asset) return null;
  const areaLabel = `The picture of ${id} with its ${framesText(count)}. Arrow keys pick a frame.`;
  const hint =
    tab === 'frames'
      ? (TOOLS.find((t) => t.id === tool)?.hint ?? 'Drag to move the picture.')
      : tab === 'colors'
        ? wears
          ? `The picture in the palette ${palette}.`
          : 'The picture in its own colours.'
        : open !== undefined
          ? `Tap a frame to add it to ${open}.`
          : 'Tap frames to pick them for a clip.';
  return (
    <section class="sheet-editor" aria-label="Sprite sheet">
      <header class="code-head">
        <h2 class="code-name" title={id}>
          {id}
        </h2>
        <span class="muted">{framesText(count)}</span>
        <span class="grow" />
        <fieldset class="seg">
          <legend class="sr-only">Show</legend>
          <button type="button" aria-pressed={tab === 'frames'} onClick={() => setTab('frames')}>
            Frames
          </button>
          <button type="button" aria-pressed={tab === 'clips'} onClick={() => setTab('clips')}>
            Clips
          </button>
          <button type="button" aria-pressed={tab === 'colors'} onClick={() => setTab('colors')}>
            Colours
          </button>
        </fieldset>
      </header>
      <div class="sheet-body">
        <div class="sheet-main">
          {tab === 'frames' ? (
            <div class="vp-bar" role="toolbar" aria-label="Sheet tools">
              {TOOLS.map((t) => (
                <button key={t.id} type="button" aria-pressed={tool === t.id} title={t.hint} onClick={() => setTool(t.id)}>
                  {t.label}
                </button>
              ))}
              <button
                type="button"
                class="icon"
                aria-label="Hand"
                title="Drag to move the picture"
                aria-pressed={tool === 'hand'}
                onClick={() => setTool('hand')}
              >
                <IconHand />
              </button>
              <span class="vp-sep" aria-hidden="true" />
              <button type="button" aria-pressed={several} title="Taps add to what is picked (or hold Shift)" onClick={() => setSeveral(!several)}>
                Several
              </button>
            </div>
          ) : null}
          <div class="sheet-view">
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a drawing surface that handles its own keys is what role="application" is for; every action also has a button or a field */}
            <div class="sheet-area" ref={area} tabIndex={0} role="application" aria-label={areaLabel}>
              <canvas ref={canvas} data-drawn="no" />
              {image ? null : <p class="muted sheet-none">This picture cannot be shown.</p>}
            </div>
            <ZoomButtons view={view} />
          </div>
          <p class="muted sheet-hint">{hint}</p>
        </div>
        <div class="sheet-side">
          {tab === 'frames' ? (
            <FramesPanel
              key={id}
              asset={asset}
              image={image}
              host={host}
              ui={ui}
              edits={edits}
              picked={picked}
              every={every}
              onEvery={setEvery}
              onPick={(f) => setSelected(new Set(f))}
              onCut={run}
              onProposal={setProposal}
            />
          ) : tab === 'colors' ? (
            <PalettesPanel asset={asset} image={image} host={host} ui={ui} edits={edits} name={palette} onOpen={setPalette} />
          ) : (
            <ClipsPanel
              asset={asset}
              image={image}
              host={host}
              ui={ui}
              edits={edits}
              name={open}
              at={at}
              picked={picked}
              onOpen={(name) => {
                setClip(name);
                setAt(undefined);
              }}
              onAt={setAt}
            />
          )}
        </div>
      </div>
    </section>
  );
}

function ZoomButtons({ view }: { view: SheetCanvas | undefined }) {
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    if (!view) return;
    setZoom(view.zoom.get());
    return view.zoom.subscribe(() => setZoom(view.zoom.get()));
  }, [view]);
  return (
    <div class="sheet-zoom">
      <button type="button" class="icon" aria-label="Zoom out" onClick={() => view?.zoomStep(-1)}>
        −
      </button>
      <button type="button" title="Show the whole picture" aria-label={`Fit the picture, now at ${percent(zoom)}`} onClick={() => view?.fit()}>
        {percent(zoom)}
      </button>
      <button type="button" class="icon" aria-label="Zoom in" onClick={() => view?.zoomStep(1)}>
        +
      </button>
    </div>
  );
}

// -- frames --------------------------------------------------------------------------------------------

interface FramesProps {
  asset: AssetView;
  image: ImageData8 | undefined;
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  picked: ReadonlySet<number>;
  every: boolean;
  onEvery(every: boolean): void;
  onPick(frames: readonly number[]): void;
  onCut(cut: HandCut | undefined, then?: () => void): void;
  onProposal(rects: readonly Rect4[] | undefined): void;
}

function Field(p: {
  id: string;
  label: string;
  value: number | undefined;
  placeholder?: string;
  min?: number;
  max?: number;
  integer?: boolean;
  onCommit(n: number | null): void;
}) {
  return (
    <div class="field-row">
      <div class="field-head">
        <label for={p.id}>{p.label}</label>
      </div>
      <NumberInput
        id={p.id}
        value={p.value}
        integer={p.integer ?? true}
        min={p.min}
        max={p.max}
        onCommit={p.onCommit}
        {...(p.placeholder !== undefined ? { placeholder: p.placeholder } : {})}
      />
    </div>
  );
}

interface CutFields {
  w: number;
  h: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
  n: number | undefined;
}

function FramesPanel(p: FramesProps) {
  const { asset, image, edits, picked } = p;
  const one = picked.size === 1 ? ([...picked][0] as number) : undefined;
  const count = frameCount(asset);
  const maps = mapsShowing(p.host.project, asset.id);
  return (
    <>
      {maps.length > 0 ? (
        <p class="caution">
          The level is painted with these frames ({nameList(maps)}). A new cut changes which picture its tiles show. When you delete, add or sort frames, the
          tiles keep their pictures.
        </p>
      ) : null}
      <EqualFrames asset={asset} image={image} edits={edits} onProposal={p.onProposal} />
      <FoundFrames asset={asset} image={image} edits={edits} onProposal={p.onProposal} />
      <fieldset class="grid-fields">
        <legend>{picked.size === 0 ? 'No frame is picked' : one !== undefined ? `Frame ${one}` : `${picked.size} frames`}</legend>
        {one !== undefined ? <FrameFields asset={asset} image={image} frame={one} onCut={p.onCut} onPick={p.onPick} /> : null}
        {picked.size === 0 ? <p class="muted">Pick a frame to see and change it. The Cut tool makes frames of any size, one box at a time.</p> : null}
        {picked.size > 0 ? (
          <div class="actions">
            <button
              type="button"
              class="danger"
              disabled={picked.size >= count}
              title={picked.size >= count ? 'A sheet keeps at least one frame' : ''}
              onClick={() => p.onCut(withoutFrames(asset, picked), () => p.onPick([]))}
            >
              {picked.size === 1 ? 'Delete frame' : `Delete ${picked.size} frames`}
            </button>
          </div>
        ) : null}
      </fieldset>
      <FrameMeta {...p} />
      <Letters asset={asset} edits={edits} />
    </>
  );
}

/** What makes a sheet of letters something that texts can be written with: which character each frame shows. */
function Letters({ asset, edits }: Pick<FramesProps, 'asset' | 'edits'>) {
  const font = asset.font;
  const [typed, setTyped] = useState(font?.chars ?? '');
  useEffect(() => setTyped(font?.chars ?? ''), [font?.chars]);
  const chars = [...typed];
  const count = frameCount(asset);
  const twice = chars.find((c, i) => chars.indexOf(c) !== i);
  const problem =
    chars.length > count
      ? `These are ${chars.length} characters, and the sheet has ${framesText(count)}.`
      : twice !== undefined
        ? `"${twice}" is there twice; each character is one frame.`
        : undefined;
  const same = font?.chars === typed;
  /** Changes the room around the letters; their widths stay as they are. */
  const spaced = (change: Room): void => {
    if (font) void edits.setFont(asset.id, { chars: font.chars, ...(font.widths ? { widths: [...font.widths] } : {}), ...roomOf(font, change) });
  };
  return (
    <details class="letters" open={font !== undefined}>
      <summary>Write texts with this sheet</summary>
      <p class="muted" id="sheet-chars-help">
        For a sheet of letters: type the characters that the frames show, in the order of the frames. Each one is as wide as its drawing, so draw them at the
        left edge of their frames.
      </p>
      <textarea
        id="sheet-chars"
        class="words mono"
        rows={3}
        aria-label="Characters in the order of the frames"
        aria-describedby="sheet-chars-help"
        spellcheck={false}
        autocapitalize="off"
        value={typed}
        // A line break is not a character that a frame can show.
        onInput={(e) => setTyped(e.currentTarget.value.replace(/[\r\n]/g, ''))}
      />
      {problem ? <p class="caution">{problem}</p> : null}
      {font ? (
        <fieldset class="grid-fields">
          <legend>Room in pixels</legend>
          <Field
            id="sheet-letter-gap"
            label="Between letters"
            value={font.spacing}
            placeholder="1"
            min={-64}
            max={64}
            onCommit={(spacing) => spaced({ spacing })}
          />
          <Field
            id="sheet-line-height"
            label="Line to line"
            value={font.lineHeight}
            placeholder="tallest frame"
            min={1}
            max={1024}
            onCommit={(lineHeight) => spaced({ lineHeight })}
          />
          <Field id="sheet-letter-shadow" label="Shadow" value={font.shadow} placeholder="1" min={1} max={16} onCommit={(shadow) => spaced({ shadow })} />
        </fieldset>
      ) : null}
      <div class="actions">
        <button
          type="button"
          class={!same && chars.length > 0 && !problem ? 'primary' : ''}
          disabled={chars.length === 0 || problem !== undefined || same}
          onClick={() => void edits.setFont(asset.id, { chars: typed, ...(font ? roomOf(font) : {}) })}
        >
          {font ? 'Change the letters' : 'Use for texts'}
        </button>
        {font ? (
          <button type="button" onClick={() => void edits.setFont(asset.id, { chars: null })}>
            Not for texts
          </button>
        ) : null}
      </div>
    </details>
  );
}

interface Room {
  spacing?: number | null;
  lineHeight?: number | null;
  shadow?: number | null;
}

/** The room around the letters of a font, with a change to it; `null` is the default. */
function roomOf(font: SheetFont, change: Room = {}): Pick<SheetFont, 'spacing' | 'lineHeight' | 'shadow'> {
  const room: Room = { spacing: font.spacing ?? null, lineHeight: font.lineHeight ?? null, shadow: font.shadow ?? null, ...change };
  return Object.fromEntries(Object.entries(room).filter(([, v]) => typeof v === 'number'));
}

/** Cutting into equal frames: what is typed is drawn over the picture before it is done. */
function EqualFrames({
  asset,
  image,
  edits,
  onProposal,
}: {
  asset: AssetView;
  image: ImageData8 | undefined;
  edits: Edits;
  onProposal: FramesProps['onProposal'];
}) {
  const g = asset.grid;
  const first = frameRect(asset, 0);
  const start: CutFields = { w: g?.cell[0] ?? first[2], h: g?.cell[1] ?? first[3], x: g?.origin?.[0] ?? 0, y: g?.origin?.[1] ?? 0, sx: 0, sy: 0, n: undefined };
  const stored = JSON.stringify([asset.grid ?? null, asset.source]);
  const [fields, setFields] = useState<CutFields>(start);
  const [touched, setTouched] = useState(false);
  // Another cut (an undo, a cut by hand) shows in the fields.
  useEffect(() => {
    setFields(start);
    setTouched(false);
  }, [stored]);
  const plan = useMemo(() => {
    if (!image) return { problem: 'The size of the picture is not known.' };
    try {
      const cut = cutPicture(image, {
        cell: [fields.w, fields.h],
        origin: [fields.x, fields.y],
        spacing: [fields.sx, fields.sy],
        ...(fields.n !== undefined ? { frames: fields.n } : {}),
      });
      const sheet: Sheet = cut.grid ? { grid: cut.grid } : { rects: cut.rects ?? [] };
      const problem = cutProblem(sheet, image);
      return problem ? { problem } : { rects: allFrames(sheet).map((i) => frameRect(sheet, i)), columns: cut.columns, rows: cut.rows };
    } catch (e) {
      return { problem: e instanceof Error ? e.message : String(e) };
    }
  }, [fields, image]);
  useEffect(() => {
    onProposal(touched && plan.rects ? plan.rects : undefined);
    return () => onProposal(undefined);
  }, [plan, touched]);
  const set = (key: keyof CutFields) => (n: number | null) => {
    setTouched(true);
    setFields((f) => ({ ...f, [key]: n ?? (key === 'n' ? undefined : key === 'w' ? start.w : key === 'h' ? start.h : 0) }));
  };
  const made = plan.rects?.length ?? 0;
  return (
    <fieldset class="grid-fields" key={stored}>
      <legend>Equal frames</legend>
      <Field id="cut-w" label="Frame width" value={fields.w} min={1} max={1024} onCommit={set('w')} />
      <Field id="cut-h" label="Frame height" value={fields.h} min={1} max={1024} onCommit={set('h')} />
      <Field id="cut-x" label="Border left" value={fields.x} min={0} max={4095} onCommit={set('x')} />
      <Field id="cut-y" label="Border top" value={fields.y} min={0} max={4095} onCommit={set('y')} />
      <Field id="cut-sx" label="Gap across" value={fields.sx} min={0} max={1024} onCommit={set('sx')} />
      <Field id="cut-sy" label="Gap down" value={fields.sy} min={0} max={1024} onCommit={set('sy')} />
      <Field
        id="cut-n"
        label="Frames"
        value={fields.n}
        placeholder={plan.columns !== undefined ? String(plan.columns * (plan.rows ?? 1)) : 'all'}
        min={1}
        max={4096}
        onCommit={set('n')}
      />
      <output class={`sheet-note ${plan.problem ? 'warn' : 'muted'}`}>
        {plan.problem ? sentence(plan.problem) : `Makes ${framesText(made)}: ${plan.columns} across, ${plan.rows} down.`}
      </output>
      <div class="actions">
        <button
          type="button"
          class={touched ? 'primary' : ''}
          disabled={!plan.rects}
          onClick={() =>
            void edits.sliceSheet(asset.id, {
              cell: [fields.w, fields.h],
              ...(fields.x || fields.y ? { origin: [fields.x, fields.y] } : {}),
              ...(fields.sx || fields.sy ? { spacing: [fields.sx, fields.sy] } : {}),
              ...(fields.n !== undefined ? { frames: fields.n } : {}),
            })
          }
        >
          Cut into {framesText(made)}
        </button>
      </div>
    </fieldset>
  );
}

/** Cutting a sheet whose pictures have clear pixels between them: how many there are, and how near two parts of one picture may be. */
function FoundFrames({
  asset,
  image,
  edits,
  onProposal,
}: {
  asset: AssetView;
  image: ImageData8 | undefined;
  edits: Edits;
  onProposal: FramesProps['onProposal'];
}) {
  const [gap, setGap] = useState(1);
  const rects = useMemo(() => (image ? findFrames(image, { gap }) : undefined), [image, gap]);
  const same = JSON.stringify(rects) === JSON.stringify(asset.rects);
  if (!rects || rects.length < 2) return null;
  const show = (on: boolean) => () => onProposal(on && !same ? rects : undefined);
  return (
    <fieldset class="grid-fields">
      <legend>Separate pictures</legend>
      <Field id="find-gap" label="Belongs together within" value={gap} min={0} max={64} onCommit={(n) => setGap(n ?? 1)} />
      <p class="muted">{same ? 'The frames are cut where the pictures are.' : `${rects.length} pictures have clear pixels all around them.`}</p>
      <div class="actions">
        <button
          type="button"
          disabled={same}
          onPointerEnter={show(true)}
          onPointerLeave={show(false)}
          onClick={() => {
            onProposal(undefined);
            void edits.findSheetFrames(asset.id, gap);
          }}
        >
          Cut around the {rects.length} pictures
        </button>
      </div>
    </fieldset>
  );
}

const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}${text.endsWith('.') ? '' : '.'}`;

function FrameFields({ asset, image, frame, onCut, onPick }: Pick<FramesProps, 'asset' | 'image' | 'onCut' | 'onPick'> & { frame: number }) {
  const rect = frameRect(asset, frame);
  const names = ['x', 'y', 'w', 'h'] as const;
  const labels = ['Left', 'Top', 'Width', 'Height'];
  const [again, setAgain] = useState(0);
  const change = usePending<readonly number[]>(rect);
  const set = (k: number) => (n: number | null) => {
    if (n === null) return setAgain((a) => a + 1);
    const next = change((latest) => latest.map((v, i) => (i === k ? n : v))) as unknown as Rect4;
    const problem = image ? cutProblem({ rects: [next] }, image) : undefined;
    if (problem) {
      toast('error', `That is outside the picture, which is ${image?.width} × ${image?.height}.`);
      setAgain((a) => a + 1);
    } else onCut(withFrameRect(asset, frame, next));
  };
  const step = (by: -1 | 1) => () => onCut(withFrameMoved(asset, frame, by), () => onPick([frame + by]));
  return (
    <div class="grid-fields inner" key={`${frame}/${again}`}>
      {names.map((n, i) => (
        <Field
          key={n}
          id={`frame-${n}`}
          label={labels[i] as string}
          value={rect[i] as number}
          min={i < 2 ? 0 : 1}
          max={i < 2 ? 4095 : 1024}
          onCommit={set(i)}
        />
      ))}
      <div class="actions">
        <button type="button" disabled={frame === 0} onClick={step(-1)}>
          Earlier
        </button>
        <button type="button" disabled={frame === frameCount(asset) - 1} onClick={step(1)}>
          Later
        </button>
      </div>
    </div>
  );
}

/** The pivot and the solid part, of every frame or of the picked ones. */
function FrameMeta(p: FramesProps) {
  const { asset, image, host, ui, edits, picked, every } = p;
  useStore(ui.selection);
  const fallback = defaultPivotOf(host.project);
  const frames = every ? undefined : [...picked].sort((a, b) => a - b);
  const shown = frames?.[0] ?? [...picked][0] ?? 0;
  const none = frames?.length === 0;
  const pivot = every ? asset.pivot : framePivot(asset, shown, fallback);
  const pivotSet = every ? asset.pivot !== undefined : (frames ?? []).some((f) => asset.frameData?.some((d) => d.frame === f && d.pivot));
  const bounds = every ? asset.bounds : frameBounds(asset, shown);
  const boundsSet = every ? asset.bounds !== undefined : (frames ?? []).some((f) => asset.frameData?.some((d) => d.frame === f && d.bounds));
  const auto = framePivot(asset, shown, fallback);
  const entity = entityOf(sceneOf(host.project, ui.scene), ui.entity);
  const on = frames ? { frames } : {};
  const place = (to: PivotPlace) => () => void edits.sheetSteps(pivotSteps(asset.id, asset, frames, to));
  const changePivot = usePending<readonly number[]>([pivot?.[0] ?? auto[0], pivot?.[1] ?? auto[1]]);
  const changeBounds = usePending<readonly number[]>(bounds ?? [0, 0, ...frameRect(asset, shown).slice(2)]);
  const setPivot = (k: number) => (n: number | null) => {
    void edits.frameData(asset.id, { ...on, pivot: changePivot((latest) => latest.map((v, i) => (i === k ? (n ?? (auto[k] as number)) : v))) });
  };
  const setBounds = (k: number) => (n: number | null) => {
    if (n === null) return;
    void edits.frameData(asset.id, { ...on, bounds: changeBounds((latest) => latest.map((v, i) => (i === k ? n : v))) });
  };
  const seen = (): void => {
    if (!image) return;
    const box = frames?.length === 1 ? seenPart(image, frameRect(asset, shown)) : seenTogether(image, asset, frames ?? allFrames(asset));
    if (box) void edits.frameData(asset.id, { ...on, bounds: box });
    else toast('error', 'There is nothing to see in this part of the picture.');
  };
  const collider = colliderOf(asset, shown, fallback);
  return (
    <fieldset class="grid-fields" disabled={none}>
      <legend>Pivot and solid part</legend>
      <fieldset class="seg">
        <legend class="sr-only">For</legend>
        <button type="button" aria-pressed={every} onClick={() => p.onEvery(true)}>
          Every frame
        </button>
        <button type="button" aria-pressed={!every} disabled={picked.size === 0} onClick={() => p.onEvery(false)}>
          {picked.size > 1 ? `The ${picked.size} picked` : 'The picked one'}
        </button>
      </fieldset>
      <h4>Pivot</h4>
      <p class="muted">The point of the frame that stands on the entity’s position.</p>
      <div class="actions">
        <button type="button" onClick={place('feet')}>
          Feet
        </button>
        <button type="button" onClick={place('middle')}>
          Middle
        </button>
        <button type="button" onClick={place('corner')}>
          Corner
        </button>
        <button
          type="button"
          disabled={!pivotSet}
          title="Use what the whole project uses"
          onClick={() => void edits.frameData(asset.id, { ...on, pivot: null })}
        >
          Clear
        </button>
      </div>
      <Field id="pivot-x" label="Pivot x" value={pivot?.[0]} placeholder={String(auto[0])} integer={false} onCommit={setPivot(0)} />
      <Field id="pivot-y" label="Pivot y" value={pivot?.[1]} placeholder={String(auto[1])} integer={false} onCommit={setPivot(1)} />
      <h4>Solid part</h4>
      <p class="muted">What of the frame can be bumped into. Tiles use it, and an entity can take it as its collision shape.</p>
      <div class="actions">
        <button type="button" onClick={seen}>
          Around the picture
        </button>
        <button type="button" disabled={!boundsSet} onClick={() => void edits.frameData(asset.id, { ...on, bounds: null })}>
          Clear
        </button>
      </div>
      {bounds
        ? (['Left', 'Top', 'Width', 'Height'] as const).map((label, i) => (
            <Field
              key={label}
              id={`solid-${label.toLowerCase()}`}
              label={label}
              value={bounds[i]}
              integer={false}
              {...(i > 1 ? { min: 0.01 } : {})}
              onCommit={setBounds(i)}
            />
          ))
        : null}
      {bounds && collider && entity ? (
        <div class="actions">
          <button
            type="button"
            onClick={() =>
              void edits.sheetSteps([
                {
                  method: 'component.set',
                  params: {
                    scene: ui.scene,
                    entity: entity.id,
                    name: 'Collider2D',
                    value: { ...collider, ...keep(entity.components.Collider2D) },
                    replace: true,
                  },
                },
              ])
            }
          >
            {`Use as the collision shape of ${entity.name}`}
          </button>
        </div>
      ) : null}
    </fieldset>
  );
}

/** What a collision shape keeps when its size changes: whether it only reports, and its layers. */
const keep = (c: unknown): { [key: string]: number | boolean } => {
  const old = (c ?? {}) as { [key: string]: unknown };
  return Object.fromEntries(['trigger', 'layer', 'mask'].flatMap((k) => (typeof old[k] === 'number' || typeof old[k] === 'boolean' ? [[k, old[k]]] : [])));
};

// -- clips ---------------------------------------------------------------------------------------------

interface ClipsProps {
  asset: AssetView;
  image: ImageData8 | undefined;
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  name: string | undefined;
  /** The position picked in the strip. */
  at: number | undefined;
  /** The frames picked in the sheet, for a new clip. */
  picked: ReadonlySet<number>;
  onOpen(name: string | undefined): void;
  onAt(at: number | undefined): void;
}

function ClipsPanel(p: ClipsProps) {
  const { asset, image, edits, name } = p;
  const clips = asset.clips ?? {};
  const clip = name !== undefined ? clips[name] : undefined;
  const [asking, setAsking] = useState<'new' | 'rename' | undefined>(undefined);
  const [film] = useState(() => new Store<Film>({ place: 0, playing: !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches, goTo: undefined }));
  const count = frameCount(asset);
  // One picked frame is what is left of looking at it, more are a choice for the clip.
  const first = p.picked.size > 1 ? [...p.picked].sort((a, b) => a - b) : count <= 16 ? allFrames(asset) : [[...p.picked][0] ?? 0];
  return (
    <>
      <fieldset class="clip-list">
        <legend class="sr-only">Clips</legend>
        {Object.entries(clips).map(([n, c]) => (
          <button key={n} type="button" aria-pressed={n === name} onClick={() => p.onOpen(n)}>
            <span class="name">{n}</span>
            <span class="note">{framesText(c.frames.length)}</span>
          </button>
        ))}
        <button type="button" class={clip ? '' : 'primary'} onClick={() => setAsking('new')}>
          <IconPlus /> New clip
        </button>
      </fieldset>
      {clip && name !== undefined ? (
        <>
          <Preview asset={asset} image={image} name={name} fallbackKey={defaultPivotOf(p.host.project)} film={film} edits={edits} />
          <ClipLanes {...p} clip={clip} name={name} film={film} />
          <Strip {...p} clip={clip} name={name} film={film} />
          <ClipFields {...p} clip={clip} name={name} />
          <ClipActions {...p} name={name} onRename={() => setAsking('rename')} />
        </>
      ) : (
        <p class="muted">
          An animation clip is a list of frames with a name, such as walk or jump. Pick several frames in the sheet if you like, then press New clip; frames can
          be added, taken out and moved at any time.
        </p>
      )}
      {asking === 'new' ? (
        <Prompt
          title="New clip"
          label="Name"
          initial={Object.keys(clips).length === 0 ? 'walk' : ''}
          action="Make"
          max={64}
          onCancel={() => setAsking(undefined)}
          onSubmit={(wish) => {
            setAsking(undefined);
            void edits.makeClip(asset.id, wish, first).then((made) => made !== undefined && p.onOpen(made));
          }}
        />
      ) : null}
      {asking === 'rename' && name !== undefined ? (
        <Prompt
          title={`Rename ${name}`}
          label="Name"
          initial={name}
          action="Rename"
          max={64}
          onCancel={() => setAsking(undefined)}
          onSubmit={(text) => {
            setAsking(undefined);
            void edits.renameClip(asset.id, name, text).then((to) => to !== undefined && p.onOpen(to));
          }}
        />
      ) : null}
    </>
  );
}

const SPEEDS: [number, string][] = [
  [0.25, '¼'],
  [0.5, '½'],
  [1, '1×'],
  [2, '2×'],
];

/** What the preview and the timeline under it show together. */
interface Film {
  /** The place in the clip that is seen; the length of the clip when the one that follows it is. */
  place: number;
  playing: boolean;
  /** A moment that a hand on the timeline asks for. */
  goTo: number | undefined;
}
const isPlaying = (f: Film): boolean => f.playing;
const wished = (f: Film): number | undefined => f.goTo;

/** A part of a picture as a shape of one colour. */
function inOneColor(image: ImageData8, [x, y, w, h]: Rect4, color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx?.drawImage(surfaceOf(image), x, y, w, h, 0, 0, w, h);
  if (ctx) {
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.75;
    ctx.fillRect(0, 0, w, h);
  }
  return c;
}

/** The clip playing: the same frames at the same times as in the game, standing on its pivot, so that a frame that slides is seen here. */
function Preview({
  asset,
  image,
  name,
  fallbackKey,
  film,
  edits,
}: {
  asset: AssetView;
  edits: Edits;
  image: ImageData8 | undefined;
  name: string;
  fallbackKey: ReturnType<typeof defaultPivotOf>;
  film: Store<Film>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const playing = useSelected(film, isPlaying);
  const goTo = useSelected(film, wished);
  const setPlaying = (on: boolean): void => film.update((f) => ({ ...f, playing: on, goTo: undefined }));
  const [speed, setSpeed] = useState(1);
  // The frames before and after, seen through the one that is shown while the clip stands still.
  const [ghosts, setGhosts] = useState(false);
  const onion = ghosts && !playing;
  const drag = useRef<{ at: [number, number]; by: [number, number] } | undefined>(undefined);
  const drawn = useRef<{ frame: number; own: boolean; scale: number; show(): void } | undefined>(undefined);
  const time = useRef(0);
  const [label, setLabel] = useState('');
  const clip = asset.clips?.[name];
  const key = JSON.stringify([asset.clips, asset.grid ?? asset.rects, asset.pivot, asset.frameData]);
  useEffect(() => {
    time.current = 0;
  }, [name]);
  useEffect(() => {
    if (goTo === undefined) return;
    time.current = goTo;
    setLabel('');
  }, [goTo]);
  useEffect(() => {
    const el = canvas.current;
    const box = clipBox(asset, name, fallbackKey);
    if (!el || !image || !box) return;
    const dpr = Math.max(1, Math.min(4, globalThis.devicePixelRatio || 1));
    const [bw, bh] = [220 * dpr, 150 * dpr];
    const fit = Math.min((bw - 8 * dpr) / Math.max(1, box.w), (bh - 8 * dpr) / Math.max(1, box.h));
    const scale = fit >= 1 ? Math.floor(fit) : fit;
    el.width = Math.round(bw);
    el.height = Math.round(bh);
    el.style.width = `${el.width / dpr}px`;
    el.style.height = `${el.height / dpr}px`;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    // Where the pivot is on the canvas: the box of all frames in the middle.
    const ox = Math.round((el.width - box.w * scale) / 2 - box.x * scale);
    const oy = Math.round((el.height - box.h * scale) / 2 - box.y * scale);
    let last = '';
    const show = (): void => {
      const s = previewAt(asset, name, time.current);
      if (!s) return;
      const [dx, dy] = drag.current?.by ?? [0, 0];
      const now = `${s.clip}/${s.index}/${dx}/${dy}`;
      if (now === last) return;
      last = now;
      ctx.clearRect(0, 0, el.width, el.height);
      ctx.fillStyle = sheer(INK.text, 0.14);
      ctx.fillRect(0, oy, el.width, Math.max(1, Math.round(dpr)));
      ctx.imageSmoothingEnabled = scale < 1;
      const put = (frame: number, picture: CanvasImageSource, x: number, y: number): void => {
        const [, , w, h] = frameRect(asset, frame);
        const [px, py] = framePivot(asset, frame, fallbackKey);
        ctx.drawImage(picture, x, y, w, h, Math.round(ox - px * scale), Math.round(oy - py * scale), w * scale, h * scale);
      };
      const long = clip?.frames.length ?? 0;
      // On the way back a clip shows the places that it has shown on the way there.
      const place = s.clip !== name ? long : s.index < long ? s.index : 2 * long - 2 - s.index;
      const near = onion && clip && place < long ? beside(clip, place) : {};
      ctx.globalAlpha = 0.45;
      if (near.before !== undefined) put(near.before, inOneColor(image, frameRect(asset, near.before), INK.look), 0, 0);
      if (near.after !== undefined) put(near.after, inOneColor(image, frameRect(asset, near.after), INK.ice), 0, 0);
      ctx.globalAlpha = onion ? 0.8 : 1;
      const [x, y] = frameRect(asset, s.frame);
      ctx.save();
      ctx.translate(dx * scale, dy * scale);
      put(s.frame, surfaceOf(image), x, y);
      ctx.restore();
      ctx.globalAlpha = 1;
      drawn.current = { frame: s.frame, own: s.clip === name, scale: scale / dpr, show };
      el.dataset.before = near.before === undefined ? '' : String(near.before);
      el.dataset.after = near.after === undefined ? '' : String(near.after);
      el.dataset.clip = s.clip;
      el.dataset.index = String(s.index);
      el.dataset.frame = String(s.frame);
      film.update((f) => ({ ...f, place }));
      setLabel(`${s.clip === name ? '' : `then ${s.clip}, `}frame ${s.frame}${s.events.length > 0 ? ` · ${s.events.join(', ')}` : ''}`);
    };
    show();
    if (!playing) return;
    let before = performance.now();
    let id = requestAnimationFrame(function tick(now) {
      time.current += Math.min(0.25, Math.max(0, now - before) / 1000) * speed;
      before = now;
      show();
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [key, name, image, playing, speed, fallbackKey, onion, label === '']);
  if (!clip) return null;
  /** Puts the shown frame somewhere else between its neighbours: its pivot goes the other way. */
  const shift = (by: readonly [number, number]): void => {
    const d = drawn.current;
    if (!d?.own || (by[0] === 0 && by[1] === 0)) return;
    const [px, py] = framePivot(asset, d.frame, fallbackKey);
    void edits.frameData(asset.id, { frames: [d.frame], pivot: [px - by[0], py - by[1]] });
  };
  return (
    <div class="clip-preview">
      <canvas
        ref={canvas}
        class={onion ? 'moves' : ''}
        role={onion ? 'application' : 'img'}
        aria-label={onion ? `Frame of the clip ${name} between the one before and the one after. Arrow keys move it.` : `Preview of the clip ${name}`}
        tabIndex={onion ? 0 : -1}
        onPointerDown={(e) => {
          if (!onion || e.button !== 0 || !drawn.current?.own) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { at: [e.clientX, e.clientY], by: [0, 0] };
        }}
        onPointerMove={(e) => {
          const [d, s] = [drag.current, drawn.current];
          if (!d || !s) return;
          d.by = [Math.round((e.clientX - d.at[0]) / s.scale), Math.round((e.clientY - d.at[1]) / s.scale)];
          s.show();
        }}
        onPointerUp={() => {
          const by = drag.current?.by;
          drag.current = undefined;
          if (by) shift(by);
        }}
        onPointerCancel={() => {
          drag.current = undefined;
          drawn.current?.show();
        }}
        onKeyDown={(e) => {
          const by = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const)[e.key as 'ArrowLeft'];
          if (!onion || !by) return;
          e.preventDefault();
          e.stopPropagation();
          shift(by);
        }}
      />
      <div class="clip-controls">
        <button type="button" class="icon" aria-label={playing ? 'Pause' : 'Play the clip'} onClick={() => setPlaying(!playing)}>
          {playing ? <IconPause /> : <IconPlay />}
        </button>
        <button
          type="button"
          class="icon"
          aria-label="Next frame"
          disabled={playing}
          onClick={() => {
            film.update((f) => ({ ...f, goTo: nextFrameTime(asset, name, time.current) }));
          }}
        >
          <IconStep />
        </button>
        <button
          type="button"
          aria-pressed={onion}
          title="Shows the frame before and the one after through this one"
          onClick={() => {
            if (!onion) setPlaying(false);
            setGhosts(!onion);
          }}
        >
          Before and after
        </button>
        <fieldset class="seg">
          <legend class="sr-only">Speed</legend>
          {SPEEDS.map(([s, text]) => (
            <button key={s} type="button" aria-pressed={speed === s} aria-label={`Speed ${s}`} onClick={() => setSpeed(s)}>
              {text}
            </button>
          ))}
        </fieldset>
      </div>
      <span class="muted clip-label" aria-hidden="true">
        {label}
      </span>
      {onion ? <p class="muted sheet-note">Yellow is the frame before, blue the one after. Drag the picture to put it between them.</p> : null}
    </div>
  );
}

/** The clip on a timeline: how long each frame is seen, and what is sent when. A bar is made longer by its end and dragged to another place. */
function ClipLanes({ asset, edits, clip, name, at, onAt, film }: ClipsProps & { clip: SheetClip; name: string; film: Store<Film> }) {
  const { place, playing } = useStore(film);
  const row = useRef('frames');
  const { fps, frames } = clip;
  const step = 1 / fps;
  const seconds = frames.length * step;
  const stays = useMemo(() => staysOf(clip), [clip]);
  const lanes = useMemo((): Lane[] => {
    const chosen = at === undefined ? undefined : stays.findIndex((s) => at >= s.at && at < s.at + s.places);
    return [
      {
        id: 'frames',
        label: 'Frames',
        sizes: true,
        marks: stays.map((s, i) => ({ id: String(i), time: s.at * step, seconds: s.places * step, label: String(s.frame), on: i === chosen })),
      },
      {
        id: 'sends',
        label: 'Sends',
        marks: frames.flatMap((_, i) => {
          const text = eventText(clip, i);
          return text === '' ? [] : [{ id: String(i), time: i * step, label: text, on: i === at }];
        }),
      },
    ];
  }, [clip, stays, at]);
  // The middle of a place: at its edge, rounding would decide which frame is seen.
  const placeAt = (t: number): number => Math.min(frames.length - 1, Math.floor(t / step + 0.01));
  const show = (to: number): void => film.update((f) => ({ ...f, playing: false, goTo: (to + 0.5) * step }));
  const change = async (next: ClipFrames | undefined, to: number | undefined): Promise<void> => {
    if (!next) toast('error', `A clip has at most ${MAX_CLIP_FRAMES} frames.`);
    else if (JSON.stringify(next) !== JSON.stringify(clipFrames(clip)) && !(await edits.changeClip(asset.id, name, next))) return;
    onAt(to);
    if (to !== undefined) show(to);
  };
  const moveStay = (stay: Stay, wish: number): Promise<void> => {
    const to = stayMoved(clip, stay, wish);
    return change(to.clip, to.at);
  };
  const chosen = stays.find((s) => at !== undefined && at >= s.at && at < s.at + s.places);
  return (
    <section class="timeline clip-tl" aria-label={`Timeline of ${name}`}>
      <Lanes
        seconds={seconds}
        time={Math.min(place * step, seconds)}
        lanes={lanes}
        step={step}
        says={place < frames.length ? `frame ${frames[place]}` : 'the clip that follows'}
        onTime={(t) => show(placeAt(t))}
        onPress={(lane, mark) => {
          row.current = lane.id;
          const stay = lane.id === 'frames' && mark ? stays[Number(mark.id)] : undefined;
          onAt(stay ? stay.at : mark ? Number(mark.id) : undefined);
        }}
        onMove={(lane, mark, to) => {
          if (lane.id === 'sends') return change(eventsMoved(clip, Number(mark.id), placeAt(to.time)), placeAt(to.time));
          const stay = stays[Number(mark.id)];
          if (!stay) return Promise.resolve();
          const places = Math.round((to.seconds ?? 0) / step);
          return places === stay.places ? moveStay(stay, Math.round(to.time / step)) : change(stayOf(clip, stay, places), stay.at);
        }}
        onNudge={(to) => {
          const way = to > place * step ? 1 : -1;
          if (at !== undefined && row.current === 'sends') void change(eventsMoved(clip, at, placeAt(to)), placeAt(to));
          else if (chosen) {
            const beside = stays[stays.indexOf(chosen) + way];
            if (beside) void moveStay(chosen, chosen.at + way * beside.places);
          }
        }}
        onWish={(wish) => {
          if (wish === 'before' || wish === 'after') {
            const next = stays[(chosen ? stays.indexOf(chosen) : stays.findIndex((s) => place < s.at + s.places)) + (wish === 'after' ? 1 : -1)];
            if (!next) return;
            row.current = 'frames';
            onAt(next.at);
            show(next.at);
          } else if (wish === 'play') film.update((f) => ({ ...f, playing: !playing, goTo: undefined }));
          else if (wish === 'delete' && at !== undefined) {
            if (row.current === 'sends') void change(eventsSet(clip, at, ''), at);
            else if (frames.length > 1) void change(frameTaken(clip, at), undefined);
          }
        }}
      />
    </section>
  );
}

/** The frames of a clip in their order; the picked one can be moved, doubled, taken out, and given events. */
function Strip(p: ClipsProps & { clip: SheetClip; name: string; film: Store<Film> }) {
  const { asset, image, edits, clip, name, film } = p;
  const at = p.at !== undefined && p.at < clip.frames.length ? p.at : undefined;
  const change = (next: ClipFrames | undefined, to: number | undefined): void => {
    if (next) void edits.changeClip(asset.id, name, next).then((ok) => ok && p.onAt(to));
  };
  return (
    <section aria-label={`Frames of ${name}`}>
      <ol class="clip-strip">
        {clip.frames.map((frame, i) => (
          // The same frame may come more than once, so the place is the key.
          <li key={i}>
            <button
              type="button"
              aria-pressed={at === i}
              aria-label={`Place ${i + 1}: frame ${frame}${eventText(clip, i) ? `, sends ${eventText(clip, i)}` : ''}`}
              onClick={() => {
                p.onAt(at === i ? undefined : i);
                // While the clip stands still, the preview shows the place that is picked.
                film.update((f) => (f.playing ? f : { ...f, goTo: (i + 0.5) / clip.fps }));
              }}
            >
              <FrameThumb asset={asset} image={image} frame={frame} />
              <span class="note">{frame}</span>
              {eventText(clip, i) ? <span class="dot" aria-hidden="true" /> : null}
            </button>
          </li>
        ))}
      </ol>
      {at === undefined ? (
        <p class="muted">Tap a frame in the sheet to add it at the end. Pick one here to move it, take it out, or send a message to the game when it shows.</p>
      ) : (
        <>
          <div class="actions">
            <button type="button" disabled={at === 0} onClick={() => change(frameMoved(clip, at, -1), at - 1)}>
              Earlier
            </button>
            <button type="button" disabled={at === clip.frames.length - 1} onClick={() => change(frameMoved(clip, at, 1), at + 1)}>
              Later
            </button>
            <button type="button" title="Shows it twice as long" onClick={() => change(framesAdded(clip, [clip.frames[at] as number], at + 1), at + 1)}>
              Twice
            </button>
            <button type="button" class="danger" disabled={clip.frames.length === 1} onClick={() => change(frameTaken(clip, at), undefined)}>
              Take out
            </button>
          </div>
          <EventField key={`${name}/${at}/${eventText(clip, at)}`} text={eventText(clip, at)} onCommit={(text) => change(eventsSet(clip, at, text), at)} />
        </>
      )}
    </section>
  );
}

function EventField({ text, onCommit }: { text: string; onCommit(text: string): void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div class="field-row">
      <div class="field-head">
        <label for="clip-event">Sends</label>
      </div>
      <input
        id="clip-event"
        ref={ref}
        type="text"
        autocomplete="off"
        spellcheck={false}
        defaultValue={text}
        placeholder="step"
        title="A name your script gets in onAnimationEvent when this frame shows"
        onChange={(e) => {
          const next = e.currentTarget.value;
          const names = next
            .split(',')
            .map((t) => t.trim())
            .filter((t) => t !== '');
          if (names.every((n) => EVENT_NAME.test(n))) onCommit(next);
          else {
            toast('error', 'An event name is lower-case letters, digits, "-" and "_"; put a comma between two names.');
            if (ref.current) ref.current.value = text;
          }
        }}
      />
    </div>
  );
}

function FrameThumb({ asset, image, frame }: { asset: AssetView; image: ImageData8 | undefined; frame: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const rect = frameRect(asset, frame);
  useEffect(() => {
    if (ref.current && image) ref.current.dataset.drawn = drawCrop(ref.current, image, cropOf(rect), { w: 40, h: 40 }) ? 'yes' : 'no';
  }, [image, rect.join()]);
  return (
    <span class="thumb-box" aria-hidden="true">
      <canvas ref={ref} data-drawn="no" />
    </span>
  );
}

function ClipFields({ asset, edits, clip, name }: ClipsProps & { clip: SheetClip; name: string }) {
  const others = Object.keys(asset.clips ?? {}).filter((n) => n !== name);
  const repeat = clip.loop === false ? 'once' : clip.loop === 'pingpong' ? 'back' : 'round';
  const [again, setAgain] = useState(0);
  const moving = tilesMovingWith(asset, name);
  const asTile = (on: boolean): void =>
    void edits.frameData(asset.id, on ? { frames: [clip.frames[0] as number], clip: name } : { frames: moving, clip: null });
  return (
    <div class="grid-fields" key={`${name}/${again}`}>
      <Field
        id="clip-fps"
        label="Frames a second"
        value={clip.fps}
        integer={false}
        min={0.01}
        max={120}
        onCommit={(n) => {
          if (n === null) setAgain((a) => a + 1);
          else void edits.changeClip(asset.id, name, { fps: n });
        }}
      />
      <div class="field-row">
        <div class="field-head">
          <label for="clip-loop">Repeats</label>
        </div>
        <select
          id="clip-loop"
          value={repeat}
          onChange={(e) => {
            const v = e.currentTarget.value;
            void edits.changeClip(asset.id, name, { loop: v === 'once' ? false : v === 'back' ? 'pingpong' : true });
          }}
        >
          <option value="round">again and again</option>
          <option value="back">there and back</option>
          <option value="once">plays once</option>
        </select>
      </div>
      {clip.loop === false ? (
        <div class="field-row">
          <div class="field-head">
            <label for="clip-next">Then play</label>
          </div>
          <select
            id="clip-next"
            value={clip.next ?? ''}
            onChange={(e) => void edits.changeClip(asset.id, name, { next: e.currentTarget.value === '' ? null : e.currentTarget.value })}
          >
            <option value="">nothing: stay on the last frame</option>
            {others.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <label class="switch">
        <input
          type="checkbox"
          role="switch"
          id="clip-tile"
          aria-checked={moving.length > 0}
          checked={moving.length > 0}
          onChange={(e) => asTile(e.currentTarget.checked)}
        />
        <span>As a tile: it moves on a map</span>
      </label>
      <p class="muted sheet-note">
        {`${moving.length > 0 ? `Wherever ${moving.length === 1 ? `frame ${moving[0]} is` : `the frames ${nameList(moving.map(String))} are`} painted on a map, ${moving.length === 1 ? 'it shows' : 'they show'} this clip.` : `For water, torches or grass: wherever frame ${clip.frames[0]} is painted on a map, it shows this clip.`}`}
      </p>
      <p class="muted sheet-note">{`${Math.round(clipSeconds(clip) * 100) / 100} seconds long.`}</p>
    </div>
  );
}

function ClipActions({ asset, host, ui, edits, name, onRename, onOpen }: ClipsProps & { name: string; onRename(): void }) {
  useStore(ui.selection);
  const entity = entityOf(sceneOf(host.project, ui.scene), ui.entity);
  const done = (ok: boolean, text: string): void => {
    if (!ok) return;
    toast('info', text, { action: { label: 'Show the scene', run: () => ui.openSheet(undefined) } });
  };
  return (
    <div class="actions">
      <button
        type="button"
        class="primary"
        title="A new entity that starts with this clip"
        onClick={() => void edits.useAsset(asset.id, 'new', name).then((ok) => done(ok, `Added ${asset.id} to the scene, playing ${name}.`))}
      >
        Add to scene
      </button>
      <button type="button" title={AS_HERO} onClick={() => void edits.useAsHero(asset.id).then((text) => done(text !== undefined, text ?? ''))}>
        Use as hero
      </button>
      {entity ? (
        <button type="button" onClick={() => void edits.useAsset(asset.id, 'selected', name).then((ok) => done(ok, `${entity.name} starts with ${name} now.`))}>
          {`Use on ${entity.name}`}
        </button>
      ) : null}
      <button type="button" onClick={onRename}>
        Rename
      </button>
      <button type="button" class="danger" onClick={() => void edits.deleteClip(asset.id, name).then((ok) => ok && onOpen(undefined))}>
        Delete
      </button>
    </div>
  );
}
