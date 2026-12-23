/**
 * Bringing a picture of one's own into the project: the file is shown as it will be used, with the few choices that matter (its name, how it is cut, a
 * background that should be see-through, a smaller size, fewer colours). What is not decided here can be changed later in the sprite editor.
 */
import type { ImageData8 } from '@retro32/renderer/resources';
import { encodePng, frameCount, PICTURE_LIMITS } from '@retro32/runtime';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { drawAtlas, drawCrop } from './asset-preview.ts';
import { useEscape, useModal } from './dialogs.tsx';
import type { Edits } from './edit.ts';
import { formatBytes } from './format.ts';
import type { EditorHost } from './host.ts';
import type { ReadPicture } from './picture-file.ts';
import { backgroundOf, colourCount, cutChoices, fewerColours, nameOfFile, resized, sizesFor, withoutBackground } from './picture-tools.ts';
import { assetsOf } from './project-view.ts';
import { toast } from './toasts.ts';

/** Pixels in full colours that surely fit in a file; a picture with a palette can be larger. */
const EASY_PIXELS = 380_000;
const COLOURS = [256, 64, 32, 16] as const;

/** The reach of a background colour: a photograph's reader leaves colours that are only close. */
const reachOf = (read: ReadPicture): number => (read.lossy ? 24 : 0);

export function PictureDialog(p: {
  read: ReadPicture;
  replace: string | undefined;
  place: string | undefined;
  host: EditorHost;
  edits: Edits;
  onNext(): void;
  onStop(): void;
}) {
  const { read, host, edits, replace } = p;
  const dialog = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useModal(dialog, replace === undefined ? first : done);
  useEscape(p.onStop);
  const old = replace !== undefined ? assetsOf(host.project).find((a) => a.id === replace) : undefined;
  const [name, setName] = useState(() => nameOfFile(read.file));
  const [kind, setKind] = useState<'atlas' | 'texture'>(old?.kind === 'texture' ? 'texture' : 'atlas');
  const { width, height } = read.picture;
  const few = useMemo(() => colourCount(read.picture), [read]);
  const sizes = useMemo(() => sizesFor(width, height).filter(([w, h]) => w <= PICTURE_LIMITS.side && h <= PICTURE_LIMITS.side), [width, height]);
  // A photograph starts at a size that fits, pixel art as it is.
  const [size, setSize] = useState(() =>
    few <= 256
      ? 0
      : Math.max(
          0,
          sizes.findIndex(([w, h]) => w * h <= EASY_PIXELS),
        ),
  );
  const [colours, setColours] = useState(0);
  const ground = useMemo(() => backgroundOf(read.picture, reachOf(read)), [read]);
  const [clear, setClear] = useState(
    () => ground !== undefined && kind === 'atlas' && cutChoices(withoutBackground(read.picture, ground, reachOf(read))).some((c) => c.id === 'found'),
  );
  const [busy, setBusy] = useState(false);

  const picture = useMemo((): ImageData8 => {
    let now = read.picture;
    if (clear && ground) now = withoutBackground(now, ground, reachOf(read));
    const [w, h] = sizes[size] ?? [width, height];
    if (w !== width || h !== height) now = resized(now, w, h);
    return colours > 0 ? fewerColours(now, colours) : now;
  }, [read, clear, ground, size, colours]);
  const kept = old?.kind === 'atlas' ? { ...old, frames: frameCount(old) } : undefined;
  const cuts = useMemo(() => cutChoices(picture, kept), [picture]);
  const [cutId, setCutId] = useState<string | undefined>(undefined);
  const cut = cuts.find((c) => c.id === cutId) ?? cuts[0];
  useEffect(() => {
    if (!canvas.current) return;
    const box = { w: 420, h: 220 };
    const drawn =
      kind === 'atlas' && cut && cut.frames > 1
        ? drawAtlas(canvas.current, picture, cut.sheet, box)
        : drawCrop(canvas.current, picture, { x: 0, y: 0, w: picture.width, h: picture.height }, box);
    canvas.current.dataset.drawn = drawn ? 'yes' : 'no';
  }, [picture, cut, kind]);

  const bringIn = async (): Promise<void> => {
    setBusy(true);
    // The picture is written on this thread; the button shows that it is working first.
    await new Promise((r) => setTimeout(r, 16));
    const bytes = picture === read.picture && read.bytes ? read.bytes : encodePng(picture);
    if (bytes.length > PICTURE_LIMITS.bytes) {
      setBusy(false);
      toast(
        'error',
        `The picture takes ${formatBytes(bytes.length)}, and there is room for ${formatBytes(PICTURE_LIMITS.bytes)}. Choose a smaller size or fewer colours.`,
      );
      return;
    }
    const id = await edits.bringPicture({ bytes, kind, ...(replace !== undefined ? { replace } : { name }), cut: kind === 'atlas' ? cut : undefined });
    setBusy(false);
    if (id !== undefined) p.onNext();
  };
  const notes = [
    `${width} × ${height} pixels`,
    few > 256 ? 'more than 256 colours' : `${few} colour${few === 1 ? '' : 's'}`,
    ...(read.was ? [`made smaller from ${read.was[0]} × ${read.was[1]}`] : []),
  ];
  return (
    <div class="scrim">
      <div class="dialog wide" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="picture-title">
        <form
          class="picture-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void bringIn();
          }}
        >
          <h2 id="picture-title">{replace !== undefined ? `Another picture for ${replace}` : 'Bring in a picture'}</h2>
          {p.place ? <p class="muted">{p.place}</p> : null}
          <div class="asset-picture">
            <canvas ref={canvas} data-drawn="no" role="img" aria-label={`${read.file} as it will be used`} />
          </div>
          <p class="muted">{notes.join(' · ')}</p>
          {replace === undefined ? (
            <>
              <label class="field">
                <span>Name</span>
                <input ref={first} type="text" value={name} maxLength={64} autoComplete="off" onInput={(e) => setName(e.currentTarget.value)} />
              </label>
              <label class="field">
                <span>Use it as</span>
                <select value={kind} onChange={(e) => setKind(e.currentTarget.value === 'texture' ? 'texture' : 'atlas')}>
                  <option value="atlas">Sprites: characters, tiles, a background</option>
                  <option value="texture">Texture: painted on 3D shapes</option>
                </select>
              </label>
            </>
          ) : null}
          {kind === 'atlas' ? (
            <label class="field">
              <span>Frames</span>
              <select value={cut?.id} onChange={(e) => setCutId(e.currentTarget.value)}>
                {cuts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {sizes.length > 1 ? (
            <label class="field">
              <span>Size</span>
              <select value={size} onChange={(e) => setSize(Number(e.currentTarget.value))}>
                {sizes.map(([w, h], i) => (
                  <option key={`${w}x${h}`} value={i}>
                    {`${w} × ${h}${w === width && h === height ? ' (as it is)' : ''}`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {few > 16 ? (
            <label class="field">
              <span>Colours</span>
              <select value={colours} onChange={(e) => setColours(Number(e.currentTarget.value))}>
                <option value={0}>As they are</option>
                {COLOURS.filter((n) => n < few).map((n) => (
                  <option key={n} value={n}>
                    {`${n}, for a retro look`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {ground ? (
            <label class="switch">
              <input type="checkbox" role="switch" aria-checked={clear} checked={clear} onChange={(e) => setClear(e.currentTarget.checked)} />
              <span class="swatch" style={{ background: `rgb(${ground.join(', ')})` }} aria-hidden="true" />
              <span>Make the background see-through</span>
            </label>
          ) : null}
          <div class="row end">
            <button type="button" onClick={p.onStop}>
              Cancel
            </button>
            <button type="submit" class="primary" ref={done} disabled={busy || (replace === undefined && name.trim() === '')}>
              {busy ? 'Working…' : replace !== undefined ? 'Use this picture' : 'Bring in'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
