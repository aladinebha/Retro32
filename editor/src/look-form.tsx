/**
 * How the pictures of the game or of one scene look: one of the engine's looks, every part of it by itself for whoever wants that, and how the game
 * comes into a scene. A scene says only what is different there, and the rest is as in the whole game.
 */
import type { Json, JsonObject } from '@retro32/commands';
import { LOOKS, partsOf } from '@retro32/commands/looks';
import { useState } from 'preact/hooks';
import type { Edits } from './edit.ts';
import type { Kind } from './presets.ts';
import type { SceneView } from './project-view.ts';
import { Fields, type FormContext, isObject } from './schema-form.tsx';
import type { SchemaSet } from './schemas.ts';

/** The parts that only a 3D picture has. */
const IN_3D = ['lines', 'antialias', 'lighting', 'shadows', 'shadowDistance', 'fog', 'vertexSnap', 'affine', 'colorBits', 'dither', 'ditherStrength'];

interface Props {
  ctx: FormContext;
  schemas: SchemaSet;
  edits: Edits;
  /** Without one it is the look of the whole game. */
  scene?: SceneView | undefined;
}

export function LookForm({ ctx, schemas, edits, scene }: Props) {
  const kind = ctx.project.kind as Kind;
  const settings = isObject(ctx.project.settings) ? ctx.project.settings : {};
  const holder = scene ?? settings;
  const look = isObject(holder.look) ? holder.look : undefined;
  const fade = isObject(holder.fade) ? holder.fade : undefined;
  const preset = typeof look?.preset === 'string' ? look.preset : '';
  const own = Object.keys(look ?? {}).filter((k) => k !== 'preset').length;
  const [parts, setParts] = useState(false);
  const id = scene ? 'scene-look' : 'game-look';
  const ofGame = isObject(settings.look) ? partsOf(settings.look) : undefined;
  const set = (patch: JsonObject): void => void edits.setLook(scene?.id, patch);
  const choose = (next: string): void => set({ look: next === '' ? null : { preset: next } });
  return (
    <div class="fields">
      <div class={`field-row${look ? '' : ' unset'}`}>
        <div class="field-head">
          <label for={id}>Look</label>
        </div>
        <select id={id} value={preset} onChange={(e) => choose(e.currentTarget.value)}>
          <option value="">{scene ? '(as the whole game)' : '(as the engine did at first)'}</option>
          {LOOKS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.title}
            </option>
          ))}
        </select>
        <p class="help">
          {LOOKS.find((l) => l.id === preset)?.description ??
            (scene ? 'Choose one to make this scene look different from the others.' : 'Choose one, or change single parts.')}
        </p>
      </div>
      <button type="button" class="link" aria-expanded={parts} aria-controls={`${id}-parts`} onClick={() => setParts(!parts)}>
        {`Every part of it${own > 0 ? ` (${own} changed)` : ''}`}
      </button>
      {parts ? (
        <div id={`${id}-parts`}>
          <Fields
            schema={schemas.look}
            value={look}
            scope="look"
            ctx={{ ...ctx, ids: scene ? 'scene-' : 'game-', defaults: partsOf(preset === '' ? undefined : { preset }, ofGame) }}
            skip={['preset', ...(kind === '2d' ? IN_3D : [])]}
            commit={(patch: Json) => set({ look: patch as JsonObject })}
          />
        </div>
      ) : null}
      <Fields
        schema={schemas.fade}
        value={fade}
        scope="fade"
        ctx={{ ...ctx, ids: scene ? 'scene-' : 'game-', defaults: { seconds: scene && isObject(settings.fade) ? settings.fade.seconds : 0 } }}
        commit={(patch: Json) => set({ fade: fadePatch(patch as JsonObject, fade) })}
      />
    </div>
  );
}

/** A fade has a length: a colour alone gets one, and without the length there is no fade. */
function fadePatch(patch: JsonObject, was: Record<string, unknown> | undefined): JsonObject | null {
  if (patch.seconds === null) return null;
  return was || patch.seconds !== undefined ? patch : { seconds: 1, ...patch };
}
