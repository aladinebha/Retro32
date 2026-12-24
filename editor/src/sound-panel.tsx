/** What can be done with a sound in the asset browser, and the sheet with the sounds that come with the engine. Loaded when one of them is opened. */
import { type JsonObject, presetAsset, SOUND_PRESETS, shapedTone } from '@retro32/commands';
import { loops, SOUND_GROUPS, type SoundAsset, soundSeconds, TONE_SOURCE, TUNE_SOURCE } from '@retro32/protocol/sound';
import { useEffect, useRef, useState } from 'preact/hooks';
import { lengthNote, SOUND_GROUP_LABEL } from './asset-model.ts';
import { useEscape, useModal } from './dialogs.tsx';
import type { Edits } from './edit.ts';
import type { EditorHost } from './host.ts';
import { samplesOf, shapeOf } from './listener.ts';
import { NumberInput, Switch } from './schema-form.tsx';
import { SoundFileButton } from './sound-bring.tsx';
import { ListenButton, listenTo } from './sound-listen.tsx';
import { useStore } from './use-store.ts';

/** How much one press changes: a whole tone, and a quarter of the length. */
const TONE = 2 ** (1 / 6);
const SHAPES = [
  { label: 'Higher', by: { pitch: TONE } },
  { label: 'Lower', by: { pitch: 1 / TONE } },
  { label: 'Longer', by: { length: 1.25 } },
  { label: 'Shorter', by: { length: 0.8 } },
] as const;

/** The shape of a sound from its beginning to its end, as audio programs draw it. */
function Shape({ asset, host }: { asset: SoundAsset; host: EditorHost }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    const file = host.files.get(asset.source);
    const canvas = ref.current;
    if (!canvas) return;
    canvas.dataset.drawn = 'no';
    samplesOf(asset, file instanceof Uint8Array ? file : undefined).then(
      (buffer) => {
        const ctx = canvas.getContext('2d');
        if (!live || !ctx) return;
        const { width, height } = canvas;
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = getComputedStyle(canvas).color;
        for (const [x, { low, high }] of shapeOf(buffer, width).entries()) {
          const top = Math.round((0.5 - Math.min(1, high) / 2) * height);
          ctx.fillRect(x, top, 1, Math.max(1, Math.round(((Math.min(1, high) - Math.max(-1, low)) / 2) * height)));
        }
        canvas.dataset.drawn = 'yes';
      },
      // Pressing the button says why.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [asset]);
  return <canvas ref={ref} class="sound-shape" width={300} height={56} data-drawn="no" role="img" aria-label={`The shape of ${asset.id}`} />;
}

export function SoundDetail({ asset, host, edits }: { asset: SoundAsset; host: EditorHost; edits: Edits }) {
  const { id, tone } = asset;
  const place = `detail/${id}`;
  const [again, setAgain] = useState(0);
  const change = (patch: Parameters<Edits['setSound']>[1]): void => void edits.setSound(id, patch).then((ok) => ok || setAgain((n) => n + 1));
  /** Another sound is made of the same recipe, and heard at once. */
  const reshape = async (by: { pitch?: number; length?: number }): Promise<void> => {
    if (!tone || !(await edits.setTone(id, shapedTone(tone, by) as unknown as JsonObject))) return;
    const now = ((host.project.assets ?? []) as unknown as SoundAsset[]).find((a) => a.id === id);
    if (now) await listenTo(place, now, host);
  };
  const own = asset.source !== TONE_SOURCE && asset.source !== TUNE_SOURCE;
  return (
    <>
      <div class="sound-head">
        <ListenButton place={place} asset={asset} host={host} />
        <Shape asset={asset} host={host} />
      </div>
      <p class="muted">
        {own ? (
          <>
            The file <code>{asset.source}</code>
          </>
        ) : tone ? (
          'Made by the engine from a recipe'
        ) : (
          'Played by the engine from notes'
        )}
        , {lengthNote(soundSeconds(asset))}.
      </p>
      <div class="actions">
        {tone
          ? SHAPES.map((s) => (
              <button key={s.label} type="button" onClick={() => void reshape(s.by)}>
                {s.label}
              </button>
            ))
          : null}
        <SoundFileButton edits={edits} label="Another file…" replace={id} />
      </div>
      <fieldset class="grid-fields" key={again}>
        <legend>How it is played</legend>
        <div class="field-row">
          <div class="field-head">
            <label for={`sound-group-${id}`}>Belongs to</label>
          </div>
          <select id={`sound-group-${id}`} value={asset.group ?? 'effects'} onChange={(e) => change({ group: e.currentTarget.value })}>
            {SOUND_GROUPS.map((g) => (
              <option key={g} value={g}>
                {SOUND_GROUP_LABEL[g]}
              </option>
            ))}
          </select>
        </div>
        <div class="field-row">
          <div class="field-head">
            <label for={`sound-volume-${id}`}>Loudness</label>
          </div>
          <NumberInput id={`sound-volume-${id}`} value={asset.volume} placeholder="1" min={0} max={2} onCommit={(volume) => change({ volume })} />
        </div>
        <div class="field-row">
          <div class="field-head">
            <label for={`sound-loop-${id}`}>Again and again</label>
          </div>
          <Switch
            id={`sound-loop-${id}`}
            value={asset.loop}
            fallback={loops({ ...(asset.group ? { group: asset.group } : {}) })}
            onCommit={(next) => change({ loop: next === true })}
          />
        </div>
        {loops(asset) ? (
          <div class="field-row">
            <div class="field-head">
              <label for={`sound-from-${id}`}>Goes on from (s)</label>
            </div>
            <NumberInput id={`sound-from-${id}`} value={asset.loopFrom} placeholder="0" min={0} max={600} onCommit={(loopFrom) => change({ loopFrom })} />
          </div>
        ) : (
          <div class="field-row">
            <div class="field-head">
              <label for={`sound-vary-${id}`}>Different each time</label>
            </div>
            <NumberInput id={`sound-vary-${id}`} value={asset.vary} placeholder="0" min={0} max={0.5} onCommit={(vary) => change({ vary })} />
          </div>
        )}
      </fieldset>
    </>
  );
}

/** The sheet that adds sounds: a file of one's own, or one that comes with the engine. It stays open, so that several can be added. */
export function AddSoundDialog({ host, edits, onClose }: { host: EditorHost; edits: Edits; onClose(): void }) {
  useStore(host.state);
  const dialog = useRef<HTMLDivElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const [added, setAdded] = useState<ReadonlyMap<string, string>>(new Map());
  useModal(dialog, done);
  useEscape(onClose);
  return (
    <div class="scrim">
      <div class="dialog wide" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="add-sound-title">
        <h2 id="add-sound-title">Add a sound</h2>
        <h3 class="group-title">Your own sound</h3>
        <div class="own-picture">
          <SoundFileButton edits={edits} label="Choose a file…" primary onChosen={onClose} />
          <p class="muted">WAV, MP3 or OGG, up to 8 MB. You can also drop a file anywhere on the editor. It stays on this device, in your project.</p>
        </div>
        {SOUND_GROUPS.map((group) => (
          <section key={group} aria-labelledby={`sounds-${group}`}>
            <h3 class="group-title" id={`sounds-${group}`}>
              {`${SOUND_GROUP_LABEL[group]} from the engine`}
            </h3>
            <ul class="builtin-list">
              {SOUND_PRESETS.filter((s) => s.group === group).map((s) => {
                const asset = PRESET_ASSETS.get(s.id) as SoundAsset;
                const name = added.get(s.id);
                return (
                  <li class="builtin preset" key={s.id} data-preset={s.id}>
                    <ListenButton place={`preset/${s.id}`} asset={asset} host={host} name={s.title} />
                    <div class="text">
                      <span class="name">{s.title}</span>
                      <span class="note">{lengthNote(soundSeconds(asset))}</span>
                      <span class="desc">{s.description}</span>
                      {name ? <span class="added">{`In this project as ${name}`}</span> : null}
                    </div>
                    <div class="actions">
                      <button
                        type="button"
                        aria-label={`Add ${s.title}`}
                        onClick={() => void edits.addSound(s.id).then((id) => id && setAdded((was) => new Map(was).set(s.id, id)))}
                      >
                        Add
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <p class="muted">Made for retro32 and free to use, also in games that are sold.</p>
        <div class="row end">
          <button type="button" class="primary" ref={done} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/** The sounds of the engine as assets: always the same objects, so that each is made once. */
const PRESET_ASSETS = new Map(SOUND_PRESETS.map((s) => [s.id, presetAsset(s)]));
