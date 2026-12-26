/**
 * The Colours part of the sprite editor: the same picture in other colours. A palette is a list of the picture's colours with what each one is shown
 * as; the picture beside the panel wears the palette that is open. Every change is one command and one undo step.
 */
import type { ImageData8 } from '@retro32/renderer/resources';
import { colorsOf } from '@retro32/runtime';
import { useMemo, useState } from 'preact/hooks';
import { Prompt } from './dialogs.tsx';
import type { Edits } from './edit.ts';
import type { EditorHost } from './host.ts';
import { IconPlus } from './icons.tsx';
import { type AssetView, entityOf, sceneOf } from './project-view.ts';
import { firstSwaps, MAX_SWAPS, turnedPalette, withSwap } from './sheet-colors.ts';
import { toast } from './toasts.ts';
import type { EditorUi } from './ui-state.ts';
import { useStore } from './use-store.ts';

interface PalettesProps {
  asset: AssetView;
  /** The picture in its own colours. */
  image: ImageData8 | undefined;
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  /** The palette that is open; undefined for the colours of the picture. */
  name: string | undefined;
  onOpen(name: string | undefined): void;
}

export function PalettesPanel({ asset, image, host, ui, edits, name, onOpen }: PalettesProps) {
  useStore(ui.selection);
  const [asking, setAsking] = useState<'new' | 'rename' | undefined>(undefined);
  const palettes = asset.palettes ?? {};
  const open = name !== undefined ? palettes[name] : undefined;
  const colors = useMemo(() => (image ? [...colorsOf(image).keys()] : []), [image]);
  // The most used ones, and those that the palette changes although the picture has them rarely or no longer.
  const listed = [...new Set([...Object.keys(open ?? {}), ...colors.slice(0, MAX_SWAPS)])];
  const order = new Map(colors.map((c, i) => [c, i]));
  listed.sort((a, b) => (order.get(a) ?? Number.POSITIVE_INFINITY) - (order.get(b) ?? Number.POSITIVE_INFINITY));
  const entity = entityOf(sceneOf(host.project, ui.scene), ui.entity);
  const worn = (['SpriteRenderer', 'Tilemap2D'] as const).find((c) => (entity?.components[c] as { atlas?: string } | undefined)?.atlas === asset.id);
  const set = (next: Record<string, string>): void => {
    if (name === undefined) return;
    if (Object.keys(next).length > MAX_SWAPS) toast('error', `A palette changes at most ${MAX_SWAPS} colours.`);
    else void edits.setPalette(asset.id, name, next);
  };
  return (
    <>
      <fieldset class="clip-list">
        <legend class="sr-only">Palettes</legend>
        <button type="button" aria-pressed={open === undefined} onClick={() => onOpen(undefined)}>
          <span class="name">The picture</span>
        </button>
        {Object.keys(palettes).map((n) => (
          <button key={n} type="button" aria-pressed={n === name} onClick={() => onOpen(n)}>
            <span class="name">{n}</span>
          </button>
        ))}
        <button type="button" class={Object.keys(palettes).length === 0 ? 'primary' : ''} disabled={colors.length === 0} onClick={() => setAsking('new')}>
          <IconPlus /> New palette
        </button>
      </fieldset>
      {open && name !== undefined ? (
        <>
          <p class="muted">Press a colour to show another one in its place. How much is seen through a pixel stays as it is.</p>
          <ul class="recolour" aria-label={`Colours of ${name}`}>
            {listed.map((from) => (
              <li key={from}>
                <span class="was" style={{ background: from }} role="img" aria-label={`In the picture ${from}`} />
                <span aria-hidden="true">›</span>
                <input
                  type="color"
                  value={open[from] ?? from}
                  title={order.has(from) ? from : `${from} is not in the picture any more`}
                  aria-label={`${from} is shown as`}
                  onChange={(e) => set(withSwap(open, from, e.currentTarget.value))}
                />
              </li>
            ))}
          </ul>
          {colors.length > MAX_SWAPS ? <p class="muted">{`The picture has ${colors.length} colours. These are the ${MAX_SWAPS} it uses most.`}</p> : null}
          <div class="actions">
            {entity && worn ? (
              <button type="button" class="primary" onClick={() => void edits.setComponent(entity.id, worn, { palette: name })}>
                {`Use on ${entity.name}`}
              </button>
            ) : null}
            <button type="button" title="Turns every changed colour a little around the colour wheel" onClick={() => set(turnedPalette(open, 1 / 12))}>
              Turn the colours
            </button>
            <button type="button" onClick={() => setAsking('rename')}>
              Rename
            </button>
            <button type="button" class="danger" onClick={() => void edits.setPalette(asset.id, name, null).then((ok) => ok && onOpen(undefined))}>
              Delete
            </button>
          </div>
        </>
      ) : (
        <p class="muted">
          A palette shows this picture in other colours: one drawing makes a hero in blue and one in red. A sprite and a tile map each have a field Palette for
          it.
        </p>
      )}
      {asking === 'new' ? (
        <Prompt
          title="New palette"
          label="Name"
          initial="second"
          action="Make"
          max={64}
          onCancel={() => setAsking(undefined)}
          onSubmit={(wish) => {
            setAsking(undefined);
            void edits.makePalette(asset.id, wish, open ?? firstSwaps(colors)).then((made) => made !== undefined && onOpen(made));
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
            void edits.renamePalette(asset.id, name, text).then((to) => to !== undefined && onOpen(to));
          }}
        />
      ) : null}
    </>
  );
}
