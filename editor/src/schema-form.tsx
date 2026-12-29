/**
 * A form made from a JSON Schema: the inspector's fields for components, and the project's and scene's settings. The
 * schemas come from the command layer (`project.schema`), so a field exists in the form exactly when the project
 * accepts it, with its limits. A few fields carry a hint (an asset to pick, an angle to show in degrees); anything the
 * form has no editor for (animation clips, input actions) is edited as JSON, and the command layer still decides
 * whether the result is a valid project.
 *
 * Every editor commits one value when the person is done with it (Enter, leaving the field, picking an option), never
 * on every key press, so a change is one step to undo and a half-typed number is never sent.
 */

import { type Files, type Json, type RObject, storyOf, textOf } from '@retro32/commands';
import { GREENS } from '@retro32/commands/looks';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ControlsInput } from './controls-form.tsx';
import { patchBetween } from './json-patch.ts';
import { eulerToQuat, fmt, parseNumber, type Quat, quatToEuler, toDegrees, toRadians } from './math.ts';
import { fontsOf } from './presets.ts';
import { type AssetKind, type AssetView, assetsOf, clipNames, type EntityView, type SceneView, sheetOf } from './project-view.ts';
import { settingsOf, settingsSchema } from './script-settings.ts';
import { toast } from './toasts.ts';
import { usePending } from './use-pending.ts';

export interface JSchema {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, JSchema>;
  required?: string[];
  items?: JSchema;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  default?: unknown;
  pattern?: string;
  description?: string;
  oneOf?: JSchema[];
  anyOf?: JSchema[];
  allOf?: { if?: JSchema; then?: JSchema }[];
  additionalProperties?: boolean | JSchema;
  minLength?: number;
  maxLength?: number;
}

/** What the fields need to know about the project they edit. */
export interface FormContext {
  project: RObject;
  /** The project's files by path, for the settings that a script takes. */
  files: Files;
  scene: SceneView | undefined;
  /** The entity being edited, when a component is. */
  entity: EntityView | undefined;
  /** What the fields are when they are not set, where that depends on something else: by their names. */
  defaults?: Readonly<Record<string, unknown>> | undefined;
  /** Goes before the ids of the fields where the same ones are on the page twice, for a scene and for the game: a label belongs to one id. */
  ids?: string | undefined;
  /** What fields mean, and what they are called, that only one part of the editor shows: by `scope.field`, as in `HINTS` and `LABELS`. */
  hints?: Readonly<Record<string, Hint>> | undefined;
  labels?: Readonly<Record<string, string>> | undefined;
}

export type Hint =
  | { kind: 'controls' }
  | { kind: 'angle' }
  | { kind: 'euler' }
  | { kind: 'asset'; asset: AssetKind }
  | { kind: 'letters' }
  | { kind: 'events' }
  | { kind: 'lines' }
  | { kind: 'entity'; needs: 'Transform2D' | 'Transform3D' }
  | { kind: 'clip'; of: 'SpriteAnimator' | 'AnimationPlayer' }
  /** One of the palettes that the sheet beside it has. */
  | { kind: 'worn' }
  | { kind: 'story'; pick: 'dialogue' | 'passage' }
  | { kind: 'labels'; labels: string[] }
  | { kind: 'place' }
  /** Something with an id, by its name. */
  | { kind: 'pick'; from: readonly { id: string | number; name: string }[]; none: string }
  /** Turns about x, y and z, stored in radians. */
  | { kind: 'turns' }
  | { kind: 'palette' };

/** Fields that mean more than their schema says. Keys are `Component.field`. */
const HINTS: Record<string, Hint> = {
  'Transform2D.rotation': { kind: 'angle' },
  'Transform3D.rotation': { kind: 'euler' },
  'SpriteRenderer.atlas': { kind: 'asset', asset: 'atlas' },
  'Tilemap2D.atlas': { kind: 'asset', asset: 'atlas' },
  'SpriteRenderer.palette': { kind: 'worn' },
  'Tilemap2D.palette': { kind: 'worn' },
  'Text2D.atlas': { kind: 'letters' },
  'Text2D.text': { kind: 'lines' },
  'MeshRenderer.mesh': { kind: 'asset', asset: 'mesh' },
  'MeshRenderer.texture': { kind: 'asset', asset: 'texture' },
  'MeshRenderer.glow': { kind: 'asset', asset: 'texture' },
  'Trail.from': { kind: 'place' },
  'Trail.to': { kind: 'place' },
  'Body3D.offset': { kind: 'place' },
  'SoundSource.sound': { kind: 'asset', asset: 'sound' },
  'SoundSource.on': { kind: 'events' },
  'scene.music': { kind: 'asset', asset: 'sound' },
  'scene.ambience': { kind: 'asset', asset: 'sound' },
  'Script.script': { kind: 'asset', asset: 'script' },
  'SpriteAnimator.clip': { kind: 'clip', of: 'SpriteAnimator' },
  'AnimationPlayer.clip': { kind: 'clip', of: 'AnimationPlayer' },
  'DialoguePlayer.dialogue': { kind: 'story', pick: 'dialogue' },
  'DialoguePlayer.passage': { kind: 'story', pick: 'passage' },
  'Camera2D.follow': { kind: 'entity', needs: 'Transform2D' },
  'Camera3D.follow': { kind: 'entity', needs: 'Transform3D' },
  'Camera2D.bounds': { kind: 'labels', labels: ['min x', 'min y', 'max x', 'max y'] },
  'settings.input': { kind: 'controls' },
  'ParticleEmitter.atlas': { kind: 'asset', asset: 'atlas' },
  'ParticleEmitter.life': { kind: 'labels', labels: ['least', 'most'] },
  'ParticleEmitter.speed': { kind: 'labels', labels: ['least', 'most'] },
  'ParticleEmitter.spin': { kind: 'labels', labels: ['least', 'most'] },
  'ParticleEmitter.size': { kind: 'labels', labels: ['first', 'last'] },
  'ParticleEmitter.direction': { kind: 'place' },
  'ParticleEmitter.pull': { kind: 'place' },
  'ParticleEmitter.area': { kind: 'place' },
  'look.palette': { kind: 'palette' },
};

/**
 * What the engine does when a value is not set, shown as a hint in an empty field. A copy of the engine's own defaults
 * (core/crates/engine/src/project.rs), for reading only: the engine's values are the ones that count.
 */
const DEFAULTS: Record<string, unknown> = {
  'Transform2D.position': [0, 0],
  'Transform2D.rotation': 0,
  'Transform2D.scale': [1, 1],
  'Transform3D.position': [0, 0, 0],
  'Transform3D.rotation': [0, 0, 0, 1],
  'Transform3D.scale': [1, 1, 1],
  'SpriteRenderer.frame': 0,
  'SpriteRenderer.layer': 0,
  'SpriteRenderer.order': 0,
  'SpriteRenderer.space': 'world',
  'SpriteRenderer.blend': 'alpha',
  'SpriteRenderer.tint': '#ffffff',
  'SpriteRenderer.flipX': false,
  'SpriteRenderer.flipY': false,
  'SpriteRenderer.visible': true,
  'MeshRenderer.tint': '#ffffff',
  'MeshRenderer.unlit': false,
  'MeshRenderer.doubleSided': false,
  'MeshRenderer.visible': true,
  'MeshRenderer.glowStrength': 1,
  'Trail.from': [0, 0, 0],
  'Trail.to': [0, 1, 0],
  'Trail.seconds': 0.25,
  'Trail.color': '#ffffff',
  'Trail.blend': 'additive',
  'Trail.playing': true,
  'Tilemap2D.layer': 0,
  'Tilemap2D.order': 0,
  'Tilemap2D.tint': '#ffffff',
  'Tilemap2D.visible': true,
  'Tilemap2D.solid': true,
  'Text2D.width': 0,
  'Text2D.align': 'left',
  'Text2D.valign': 'top',
  'Text2D.space': 'world',
  'Text2D.layer': 0,
  'Text2D.order': 0,
  'Text2D.tint': '#ffffff',
  'Text2D.shadow': '#00000000',
  'Text2D.speed': 0,
  'Text2D.visible': true,
  'DialoguePlayer.autoplay': true,
  'DialoguePlayer.freeze': true,
  'DialoguePlayer.lines': 3,
  'Parallax2D.factor': [0.5, 0.5],
  'Parallax2D.repeat': [0, 0],
  'Parallax2D.scroll': [0, 0],
  'Camera2D.zoom': 1,
  'Camera2D.offset': [0, 0],
  'Camera3D.fovY': 60,
  'Camera3D.near': 0.1,
  'Camera3D.far': 100,
  'Collider2D.offset': [0, 0],
  'Collider2D.trigger': false,
  'Collider3D.offset': [0, 0, 0],
  'Collider3D.trigger': false,
  'Body3D.offset': [0, 0, 0],
  'Body3D.mass': 5,
  'Body3D.friction': 0.6,
  'Body3D.bounce': 0.1,
  'Body3D.asleep': true,
  'CharacterController2D.view': 'side',
  'CharacterController2D.speed': 90,
  'CharacterController2D.acceleration': 900,
  'CharacterController2D.jumpSpeed': 260,
  'CharacterController2D.gravity': 900,
  'CharacterController2D.maxFallSpeed': 400,
  'CharacterController2D.coyoteTime': 0.1,
  'CharacterController3D.speed': 4,
  'CharacterController3D.acceleration': 30,
  'CharacterController3D.jumpSpeed': 6,
  'CharacterController3D.gravity': 18,
  'CharacterController3D.maxFallSpeed': 20,
  'CharacterController3D.turnSpeed': 10,
  'CharacterController3D.coyoteTime': 0.1,
  'CharacterController3D.stepHeight': 0,
  'SpriteAnimator.playing': true,
  'AnimationPlayer.playing': true,
  'AnimationPlayer.speed': 1,
  'AnimationPlayer.blend': 0,
  'Bone.tip': [0, 0, 0],
  'SoundSource.playing': true,
  'SoundSource.volume': 1,
  'SoundSource.pitch': 1,
  'SoundSource.space': 'world',
  'scene.echo.amount': 0.25,
  'environment.light': '#ffffff',
  'environment.haze': 0,
  'MeshRenderer.relief': 0,
  'MeshRenderer.gloss': 0,
  'MeshRenderer.metal': 0,
  'MeshRenderer.sway': 0,
  'MeshRenderer.edge': 0,
  'environment.wet.height': 0,
  'environment.wet.strength': 0.6,
  'environment.wet.puddles': 0.4,
  'environment.wet.streaks': 0.5,
  'environment.wet.ripples': 0.2,
  'Light.kind': 'sun',
  'Light.intensity': 1,
  'Light.cone': 360,
  'ParticleEmitter.frame': 0,
  'ParticleEmitter.frames': 1,
  'ParticleEmitter.playing': true,
  'ParticleEmitter.rate': 10,
  'ParticleEmitter.burst': 0,
  'ParticleEmitter.life': [1, 1],
  'ParticleEmitter.spread': 15,
  'ParticleEmitter.color': '#ffffff',
  'ParticleEmitter.spin': [0, 0],
  'ParticleEmitter.blend': 'alpha',
  'ParticleEmitter.space': 'world',
  'ParticleEmitter.layer': 0,
  'ParticleEmitter.order': 0,
  'ParticleEmitter.warm': false,
  'fade.color': '#000000',
};

/** Fields that are called something else than in the project file. */
const LABELS: Record<string, string> = {
  'Script.props': 'Settings',
  'environment.light': 'Light where no lamp shines',
  'environment.wet': 'Wet ground',
  'environment.wet.height': 'Its height',
  'environment.wet.strength': 'How wet',
  'environment.wet.streaks': 'Length of the streaks of light',
  'environment.wet.ripples': 'Moving water',
  'environment.haze': 'Light in the air',
  'MeshRenderer.relief': 'Depth of the picture',
  'MeshRenderer.gloss': 'How smooth',
  'MeshRenderer.metal': 'How much metal',
  'MeshRenderer.sway': 'Moves in the wind',
  'MeshRenderer.edge': 'Light along its edge',
  'MeshRenderer.blend': 'Seen through',
  'MeshRenderer.glow': 'What shines by itself',
  'MeshRenderer.glowStrength': 'How strongly it shines',
  'MeshRenderer.otherSide': 'Only in the mirror',
  'Trail.seconds': 'Seconds it stays',
  'Trail.playing': 'Growing from the beginning',
  'Body3D.mass': 'Weight in kilograms',
  'Body3D.asleep': 'Still until it is touched',
  'ParticleEmitter.playing': 'Flying from the beginning',
  'ParticleEmitter.rate': 'How many a second',
  'ParticleEmitter.burst': 'At once at the beginning',
  'ParticleEmitter.life': 'Seconds each one lives',
  'ParticleEmitter.colorEnd': 'Colour at the end',
  'ParticleEmitter.warm': 'There already when the scene begins',
  'fade.seconds': 'Fade into it, in seconds',
  'fade.color': 'Through this colour',
  'look.output': 'Fineness',
  'look.lines': 'Rows of pixels',
  'look.antialias': 'Smooth edges',
  'look.shadowDistance': 'How far shadows reach',
  'look.vertexSnap': 'Jumping corners',
  'look.affine': 'Swimming textures',
  'look.colorBits': 'Bits for each colour',
  'look.dither': 'Pattern between colours',
  'look.ditherStrength': 'Strength of the pattern',
  'look.glowThreshold': 'What glows',
  'look.glowSize': 'How far it glows',
  'look.vignette': 'Dark corners',
  'SoundSource.on': 'With events',
  'scene.echo.seconds': 'Length in seconds',
  'scene.echo.amount': 'Loudness',
  'pose.degrees': 'Turn',
  'pose.scale': 'Size',
  'shape.primitive': 'Kind',
  'shape.taper': 'Top',
  'shape.segments': 'Corners',
};

const COLOR = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export const humanize = (key: string): string => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const typeOf = (s: JSchema): string | undefined => (Array.isArray(s.type) ? s.type[0] : s.type);

/** Fields that the current values forbid: in `allOf` branches whose `if` matches, whatever `then.not.required` names. */
export function hiddenFields(schema: JSchema, value: Record<string, unknown> | undefined): Set<string> {
  const hidden = new Set<string>();
  for (const branch of schema.allOf ?? []) {
    const cond = branch.if?.properties;
    if (!cond || !value) continue;
    const matches = Object.entries(cond).every(([k, c]) => c.const !== undefined && value[k] === c.const);
    if (!matches) continue;
    const not = (branch.then as { not?: { required?: string[]; anyOf?: { required?: string[] }[] } } | undefined)?.not;
    for (const k of not?.required ?? []) hidden.add(k);
    for (const alt of not?.anyOf ?? []) for (const k of alt.required ?? []) hidden.add(k);
  }
  return hidden;
}

/** The patch that sets `path` to `value` (`null` removes it), as the nested object a merge patch wants. */
export function patchAt(path: readonly string[], value: Json): Json {
  return path.reduceRight<Json>((inner, key) => ({ [key]: inner }), value);
}

interface FieldsProps {
  schema: JSchema;
  value: Record<string, unknown> | undefined;
  /** `Component` or `Component.part`: the keys of HINTS and DEFAULTS. */
  scope: string;
  ctx: FormContext;
  /** Receives a patch for this object: only the keys that changed, `null` for a key that goes back to its default. */
  commit(patch: Json): void;
  /** Property names not to show. */
  skip?: readonly string[];
}

/** The fields of an object schema. */
export function Fields({ schema, value, scope, ctx, commit, skip = [] }: FieldsProps) {
  const hidden = hiddenFields(schema, value);
  const required = new Set(schema.required ?? []);
  return (
    <div class="fields">
      {Object.entries(schema.properties ?? {})
        .filter(([key]) => !hidden.has(key) && !skip.includes(key))
        .map(([key, sub]) => (
          <Field
            key={key}
            name={key}
            schema={sub}
            value={value?.[key]}
            scope={`${scope}.${key}`}
            required={required.has(key)}
            ctx={ctx}
            set={(next) => commit({ [key]: next })}
          />
        ))}
    </div>
  );
}

interface FieldProps {
  name: string;
  schema: JSchema;
  value: unknown;
  scope: string;
  required: boolean;
  ctx: FormContext;
  /** `null` puts the value back to its default. */
  set(next: Json): void;
}

/** The schema tells how an angle is stored; whoever reads the field types degrees. */
const inHand = (description: string, hint: Hint | undefined): string =>
  hint?.kind === 'angle' || hint?.kind === 'turns' ? description.replace(/,? in radians/i, '') : description;

function Field(props: FieldProps) {
  const { name, schema, value, scope, required, set } = props;
  const dflt = props.ctx.defaults?.[name] ?? (scope in DEFAULTS ? DEFAULTS[scope] : schema.default);
  const isSet = value !== undefined;
  const id = `f-${props.ctx.ids ?? ''}${scope}`;
  return (
    <div class={`field-row${isSet ? '' : ' unset'}`}>
      <div class="field-head">
        <label for={id}>{props.ctx.labels?.[scope] ?? LABELS[scope] ?? humanize(name)}</label>
        {isSet && !required ? (
          <button type="button" class="reset" aria-label={`Reset ${humanize(name)} to its default`} title="Back to the default" onClick={() => set(null)}>
            ↺
          </button>
        ) : null}
      </div>
      <Editor {...props} id={id} dflt={dflt} />
      {schema.description ? <p class="help">{inHand(schema.description, props.ctx.hints?.[scope] ?? HINTS[scope])}</p> : null}
    </div>
  );
}

interface EditorProps extends FieldProps {
  id: string;
  dflt: unknown;
}

/** One value edited as a whole, for a component that is not an object of fields (Tags is a list of words). */
export function Whole(p: { schema: JSchema; value: unknown; scope: string; ctx: FormContext; set(next: Json): void }) {
  return <Editor {...p} name={p.scope} required id={`f-${p.ctx.ids ?? ''}${p.scope}`} dflt={undefined} />;
}

function Editor(p: EditorProps): ComponentChildren {
  const { schema, value, scope, ctx, set, id, dflt } = p;
  const hint = ctx.hints?.[scope] ?? HINTS[scope.replace(/^([^.]+\.[^.]+).*/, '$1')];
  if (hint?.kind === 'controls') return <ControlsInput id={id} value={value} onCommit={set} />;
  if (scope === 'Script.props') return <SettingsInput id={id} value={isObject(value) ? value : undefined} ctx={ctx} onCommit={set} />;
  if (scope === 'settings.render3d') return <Render3dInput value={value} schema={schema} ctx={ctx} onCommit={set} />;
  if (hint?.kind === 'angle')
    return (
      <NumberInput
        id={id}
        value={typeof value === 'number' ? toDegrees(value) : undefined}
        placeholder={fmt(toDegrees(Number(dflt ?? 0)))}
        unit="°"
        onCommit={(n) => set(n === null ? null : toRadians(n))}
      />
    );
  if (hint?.kind === 'euler')
    return (
      <EulerInput id={id} name={humanize(scope.split('.').pop() ?? '')} value={Array.isArray(value) ? (value as unknown as Quat) : undefined} onCommit={set} />
    );
  if (hint?.kind === 'asset') {
    const assets = assetsOf(ctx.project, hint.asset);
    return (
      <AssetSelect
        id={id}
        value={typeof value === 'string' ? value : undefined}
        assets={assets}
        none={assets.length === 0 ? `(no ${hint.asset} assets yet)` : undefined}
        optional={!p.required}
        onCommit={set}
      />
    );
  }
  if (hint?.kind === 'events') return <EventSounds id={id} value={isObject(value) ? value : {}} ctx={ctx} onCommit={set} />;
  if (hint?.kind === 'letters')
    return (
      <AssetSelect
        id={id}
        value={typeof value === 'string' ? value : undefined}
        assets={fontsOf(ctx.project)}
        none="(no letters)"
        optional={false}
        onCommit={set}
      />
    );
  if (hint?.kind === 'lines') return <LinesInput id={id} value={typeof value === 'string' ? value : undefined} max={schema.maxLength} onCommit={set} />;
  if (hint?.kind === 'entity')
    return <EntitySelect id={id} value={typeof value === 'number' ? value : undefined} needs={hint.needs} ctx={ctx} onCommit={set} />;

  if (hint?.kind === 'pick') return <PickSelect id={id} value={value} from={hint.from} none={p.required ? undefined : hint.none} onCommit={set} />;
  if (hint?.kind === 'turns')
    return (
      <VecInput
        id={id}
        name={humanize(scope.split('.').pop() ?? '')}
        value={Array.isArray(value) ? (value as number[]).map(toDegrees) : undefined}
        fallback={undefined}
        labels={['x°', 'y°', 'z°']}
        onCommit={(next) => set(Array.isArray(next) ? next.map((n) => toRadians(Number(n))) : next)}
      />
    );

  if (hint?.kind === 'palette') return <PaletteInput id={id} value={value} fallback={dflt} onCommit={set} />;
  if (hint?.kind === 'place') {
    const labels = ctx.entity?.components.Transform3D !== undefined || ctx.project.kind === '3d' ? ['x', 'y', 'z'] : ['x', 'y'];
    const name = humanize(scope.split('.').pop() ?? '');
    return <VecInput id={id} name={name} value={Array.isArray(value) ? (value as number[]) : undefined} fallback={undefined} labels={labels} onCommit={set} />;
  }

  if (hint?.kind === 'clip') {
    const names = clipNames(ctx.project, ctx.entity, hint.of);
    // With nothing to pick from, the name can still be typed.
    if (names.length > 0) return <ClipSelect id={id} value={typeof value === 'string' ? value : undefined} names={names} onCommit={set} />;
  }

  if (hint?.kind === 'worn') {
    const atlas = (ctx.entity?.components[scope.split('.')[0] ?? ''] as { atlas?: string } | undefined)?.atlas;
    const names = Object.keys(assetsOf(ctx.project, 'atlas').find((a) => a.id === atlas)?.palettes ?? {});
    return (
      <select id={id} value={typeof value === 'string' ? value : ''} onChange={(e) => set(e.currentTarget.value === '' ? null : e.currentTarget.value)}>
        <option value="">{names.length > 0 ? '(the colours of the picture)' : '(the picture has no palettes yet)'}</option>
        {names.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    );
  }

  if (hint?.kind === 'story') {
    const dialogues = storyOf(ctx.project).dialogues ?? [];
    const own = (ctx.entity?.components.DialoguePlayer as { dialogue?: string } | undefined)?.dialogue;
    const names = hint.pick === 'dialogue' ? dialogues.map((d) => d.id) : (dialogues.find((d) => d.id === own)?.passages.map((x) => x.id) ?? []);
    if (names.length > 0)
      return <ChoiceSelect id={id} value={value} options={names} fallback={hint.pick === 'passage' ? names[0] : undefined} required={false} onCommit={set} />;
  }

  if (schema.enum) return <ChoiceSelect id={id} value={value} options={schema.enum} fallback={dflt} required={p.required} onCommit={set} />;
  const t = typeOf(schema);
  if (t === 'boolean') return <Switch id={id} value={typeof value === 'boolean' ? value : undefined} fallback={dflt === true} onCommit={set} />;
  if (t === 'integer' || t === 'number') {
    return (
      <NumberInput
        id={id}
        value={typeof value === 'number' ? value : undefined}
        placeholder={dflt === undefined ? '' : fmt(Number(dflt))}
        integer={t === 'integer'}
        min={schema.minimum}
        max={schema.maximum}
        onCommit={set}
      />
    );
  }
  if (t === 'string') {
    if (schema.pattern && COLOR.source === schema.pattern)
      return (
        <ColorInput
          id={id}
          value={typeof value === 'string' ? value : undefined}
          fallback={typeof dflt === 'string' ? dflt : '#ffffff'}
          label={humanize(scope.split('.').pop() ?? '')}
          onCommit={set}
        />
      );
    return <TextInput id={id} value={typeof value === 'string' ? value : undefined} pattern={schema.pattern} max={schema.maxLength} onCommit={set} />;
  }
  if (
    t === 'array' &&
    typeOf(schema.items ?? {}) === 'number' &&
    schema.minItems === schema.maxItems &&
    (schema.minItems ?? 0) >= 2 &&
    (schema.minItems ?? 0) <= 4
  ) {
    const labels = hint?.kind === 'labels' ? hint.labels : (['x', 'y', 'z', 'w'].slice(0, schema.minItems) as string[]);
    return (
      <VecInput
        id={id}
        name={humanize(scope.split('.').pop() ?? '')}
        value={Array.isArray(value) ? (value as number[]) : undefined}
        fallback={Array.isArray(dflt) ? (dflt as number[]) : undefined}
        labels={labels}
        min={schema.items?.minimum}
        onCommit={set}
      />
    );
  }
  if (t === 'object' && schema.properties && !schema.additionalProperties) {
    return <Fields schema={schema} value={isObject(value) ? value : undefined} scope={scope} ctx={ctx} commit={set} />;
  }
  if (t === 'array' && typeOf(schema.items ?? {}) === 'string')
    return <TagsInput id={id} value={Array.isArray(value) ? (value as string[]) : []} label={humanize(scope.split('.').pop() ?? '')} onCommit={set} />;
  return <JsonInput id={id} value={value} onCommit={set} />;
}

// -- editors --------------------------------------------------------------------------------------

export function setText(el: HTMLInputElement | HTMLTextAreaElement | null, text: string): void {
  if (el) el.value = text;
}

/** Commit when the person leaves the field or presses Enter; Escape puts the old text back. */
export function commitKeys(e: KeyboardEvent, revert: () => void): void {
  const input = e.currentTarget as HTMLInputElement | HTMLTextAreaElement;
  if (e.key === 'Enter' && !(input instanceof HTMLTextAreaElement && !e.ctrlKey && !e.metaKey)) {
    e.preventDefault();
    input.blur();
  } else if (e.key === 'Escape') {
    revert();
    input.blur();
  }
}

export function NumberInput(p: {
  id: string;
  value: number | undefined;
  placeholder?: string;
  integer?: boolean;
  min?: number | undefined;
  max?: number | undefined;
  unit?: string;
  onCommit(next: number | null): void;
  label?: string;
}) {
  const text = p.value === undefined ? '' : fmt(p.value);
  const ref = useRef<HTMLInputElement>(null);
  // The field shows the project's value whenever that changes (an undo, a drag in the viewport).
  useEffect(() => {
    if (ref.current && document.activeElement !== ref.current) ref.current.value = text;
  }, [text]);
  return (
    <span class="num">
      <input
        id={p.id}
        ref={ref}
        type="text"
        inputMode={p.integer ? 'numeric' : 'decimal'}
        defaultValue={text}
        placeholder={p.placeholder}
        aria-label={p.label}
        autoComplete="off"
        spellcheck={false}
        onKeyDown={(e) => commitKeys(e, () => setText(ref.current, text))}
        onChange={(e) => {
          const raw = e.currentTarget.value;
          if (raw.trim() === '') return p.onCommit(null);
          const n = parseNumber(raw);
          const problem =
            n === undefined
              ? 'is not a number'
              : p.integer && !Number.isInteger(n)
                ? 'must be a whole number'
                : p.min !== undefined && n < p.min
                  ? `must be at least ${p.min}`
                  : p.max !== undefined && n > p.max
                    ? `must be at most ${p.max}`
                    : undefined;
          if (problem || n === undefined) {
            toast('error', `"${raw.trim()}" ${problem}.`);
            e.currentTarget.value = text;
            return;
          }
          if (n !== p.value) p.onCommit(n);
        }}
      />
      {p.unit ? <span class="unit">{p.unit}</span> : null}
    </span>
  );
}

function VecInput(p: {
  id: string;
  name: string;
  value: number[] | undefined;
  fallback: number[] | undefined;
  labels: string[];
  min?: number | undefined;
  onCommit(next: Json): void;
}) {
  const n = p.labels.length;
  const current = (p.value ?? p.fallback ?? Array.from({ length: n }, () => 0)).slice(0, n);
  const change = usePending(current);
  return (
    <fieldset class="vec">
      <legend class="sr-only">{p.name}</legend>
      {p.labels.map((label, i) => (
        <div key={label} class="vec-cell">
          <span class="vec-label" aria-hidden="true">
            {label}
          </span>
          <NumberInput
            id={i === 0 ? p.id : `${p.id}-${i}`}
            label={`${p.name} ${label}`}
            value={p.value?.[i]}
            placeholder={fmt(current[i] ?? 0)}
            min={p.min}
            onCommit={(v) => {
              if (v === null) return p.onCommit(null);
              p.onCommit(change((latest) => latest.map((was, k) => (k === i ? v : was))));
            }}
          />
        </div>
      ))}
    </fieldset>
  );
}

function EulerInput(p: { id: string; name: string; value: Quat | undefined; onCommit(next: Json): void }) {
  const angles = quatToEuler(p.value ?? [0, 0, 0, 1]);
  const change = usePending<readonly number[]>([...angles]);
  return (
    <fieldset class="vec">
      <legend class="sr-only">{p.name}</legend>
      {(['x', 'y', 'z'] as const).map((label, i) => (
        <div key={label} class="vec-cell">
          <span class="vec-label" aria-hidden="true">
            {label}°
          </span>
          <NumberInput
            id={i === 0 ? p.id : `${p.id}-${i}`}
            label={`${p.name} ${label} angle`}
            value={p.value ? Number(fmt(angles[i] ?? 0)) : undefined}
            placeholder="0"
            onCommit={(v) => {
              if (v === null) return p.onCommit(null);
              const next = change((latest) => latest.map((was, k) => (k === i ? v : was))) as [number, number, number];
              p.onCommit(eulerToQuat(next).map((c) => Number(c.toPrecision(9))));
            }}
          />
        </div>
      ))}
    </fieldset>
  );
}

/** The most colours that a palette has. */
const MOST_COLOURS = 32;

/** The only colours that a picture has: none, the four greens, or some of one's own. */
function PaletteInput(p: { id: string; value: unknown; fallback: unknown; onCommit(next: Json): void }) {
  const own = isObject(p.value) ? p.value : undefined;
  const colors = (own?.colors as string[] | undefined) ?? [];
  const inherited = isObject(p.fallback) ? 'its own colours' : 'all colours';
  const choose = (kind: string): void => p.onCommit(kind === '' ? null : kind === 'none' ? 'none' : { colors: [...GREENS], dither: 0.5 });
  // A list is replaced as a whole.
  const change = (next: string[]): void => p.onCommit({ colors: next });
  return (
    <div class="palette-input">
      <select id={p.id} value={own ? 'own' : p.value === 'none' ? 'none' : ''} onChange={(e) => choose(e.currentTarget.value)}>
        <option value="">{`(as the look says: ${inherited})`}</option>
        <option value="none">All colours</option>
        <option value="own">Only these colours</option>
      </select>
      {own ? (
        <>
          <ul class="swatches" aria-label="Colours, from the darkest to the brightest">
            {colors.map((c, i) => (
              <li key={i}>
                <input
                  type="color"
                  value={c.slice(0, 7)}
                  aria-label={`Colour ${i + 1}`}
                  onChange={(e) => change(colors.map((was, n) => (n === i ? e.currentTarget.value : was)))}
                />
              </li>
            ))}
          </ul>
          <div class="actions">
            <button type="button" disabled={colors.length >= MOST_COLOURS} onClick={() => change([...colors, '#ffffff'])}>
              One more
            </button>
            <button type="button" disabled={colors.length <= 2} onClick={() => change(colors.slice(0, -1))}>
              One less
            </button>
          </div>
          <label class="switch">
            <input
              type="checkbox"
              role="switch"
              aria-checked={own.match === 'nearest'}
              checked={own.match === 'nearest'}
              onChange={(e) => p.onCommit({ match: e.currentTarget.checked ? 'nearest' : null })}
            />
            <span>Take the colour that is most alike, not the one that is as bright</span>
          </label>
        </>
      ) : null}
    </div>
  );
}

/** The 3D look: one of the named presets, or the preset with settings of its own on top. */
/** The settings of a script: a field for each one that its class takes, and all of them as JSON for the rest. */
function SettingsInput(p: { id: string; value: Record<string, unknown> | undefined; ctx: FormContext; onCommit(next: Json): void }) {
  const script = (p.ctx.entity?.components.Script as { script?: string } | undefined)?.script;
  const asset = assetsOf(p.ctx.project, 'script').find((a) => a.id === script);
  // Its text, and that of every script it may take its class from: the files of a project are another object after each change.
  const takes = useMemo(() => settingsOf(asset?.source ?? '', (file) => textOf(p.ctx.files, file)), [asset?.source, p.ctx.files]);
  const schema = useMemo(() => settingsSchema(takes, p.value ?? {}), [takes, p.value]);
  const isEmpty = Object.keys(schema.properties ?? {}).length === 0;
  return (
    <div class="settings">
      {isEmpty ? (
        <p class="help">This script takes no settings yet. One that begins with “extends Behavior&lt;&#123; speed?: number &#125;&gt;” gets a field here.</p>
      ) : (
        <Fields schema={schema} value={p.value} scope="Script.props" ctx={p.ctx} commit={p.onCommit} />
      )}
      <details>
        <summary>All settings as JSON</summary>
        <JsonInput id={p.id} value={p.value} onCommit={p.onCommit} />
      </details>
    </div>
  );
}

function Render3dInput(p: { value: unknown; schema: JSchema; ctx: FormContext; onCommit(next: Json): void }) {
  const presets = (p.schema.oneOf?.find((s) => s.enum)?.enum ?? []) as string[];
  const custom = p.schema.oneOf?.find((s) => s.type === 'object');
  const detail = isObject(p.value) ? p.value : undefined;
  const preset = typeof p.value === 'string' ? p.value : typeof detail?.preset === 'string' ? detail.preset : '';
  return (
    <div class="fields">
      <select aria-label="3D look" value={preset} onChange={(e) => p.onCommit(detail ? { preset: e.currentTarget.value } : e.currentTarget.value)}>
        {preset === '' ? <option value="">(choose a look)</option> : null}
        {presets.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
      <label class="switch">
        <input
          type="checkbox"
          role="switch"
          aria-checked={detail !== undefined}
          checked={detail !== undefined}
          onChange={(e) => p.onCommit(e.currentTarget.checked ? { preset: preset || (presets[0] ?? '') } : preset || (presets[0] ?? ''))}
        />
        <span>Change the look's details</span>
      </label>
      {detail && custom ? <Fields schema={custom} value={detail} scope="settings.render3d" ctx={p.ctx} commit={p.onCommit} skip={['preset']} /> : null}
    </div>
  );
}

export function Switch(p: { id: string; value: boolean | undefined; fallback: boolean; onCommit(next: Json): void }) {
  const on = p.value ?? p.fallback;
  return (
    <label class="switch" for={p.id}>
      <input id={p.id} type="checkbox" role="switch" aria-checked={on} checked={on} onChange={(e) => p.onCommit(e.currentTarget.checked)} />
      <span>{on ? 'On' : 'Off'}</span>
    </label>
  );
}

function ChoiceSelect(p: { id: string; value: unknown; options: unknown[]; fallback: unknown; required: boolean; onCommit(next: Json): void }) {
  const current = p.value === undefined ? '' : String(p.value);
  return (
    <select id={p.id} value={current} onChange={(e) => p.onCommit(e.currentTarget.value === '' ? null : (e.currentTarget.value as Json))}>
      {p.required ? null : <option value="">{p.fallback === undefined ? '(not set)' : `(default: ${String(p.fallback)})`}</option>}
      {p.options.map((o) => (
        <option key={String(o)} value={String(o)}>
          {String(o)}
        </option>
      ))}
    </select>
  );
}

/** One of several things that have names. */
export function PickSelect(p: {
  id: string;
  value: unknown;
  from: readonly { id: string | number; name: string }[];
  /** What stands there when nothing is picked; without it, something has to be. */
  none: string | undefined;
  onCommit(next: Json): void;
}) {
  const current = p.value === undefined ? '' : String(p.value);
  return (
    <select id={p.id} value={current} onChange={(e) => p.onCommit(p.from.find((x) => String(x.id) === e.currentTarget.value)?.id ?? null)}>
      {p.none === undefined && current !== '' ? null : <option value="">{p.none ?? '(none)'}</option>}
      {current === '' || p.from.some((x) => String(x.id) === current) ? null : <option value={current}>{current} (missing)</option>}
      {p.from.map((x) => (
        <option key={x.id} value={String(x.id)}>
          {x.name}
        </option>
      ))}
    </select>
  );
}

export function AssetSelect(p: {
  id: string;
  value: string | undefined;
  assets: readonly AssetView[];
  /** What stands there when nothing is picked. */
  none?: string | undefined;
  optional: boolean;
  onCommit(next: Json): void;
}) {
  const { assets } = p;
  const missing = p.value !== undefined && !assets.some((a) => a.id === p.value);
  return (
    <select id={p.id} value={p.value ?? ''} onChange={(e) => p.onCommit(e.currentTarget.value === '' ? null : e.currentTarget.value)}>
      {p.optional || p.value === undefined ? <option value="">{p.none ?? '(none)'}</option> : null}
      {missing ? <option value={p.value}>{p.value} (missing)</option> : null}
      {assets.map((a) => (
        <option key={a.id} value={a.id}>
          {a.id}
        </option>
      ))}
    </select>
  );
}

/** Events, and the sound that is heard with each. */
function EventSounds(p: { id: string; value: Record<string, unknown>; ctx: FormContext; onCommit(next: Json): void }) {
  const sounds = assetsOf(p.ctx.project, 'sound');
  const [first] = sounds;
  const names = eventNames(p.ctx);
  const add = (el: HTMLInputElement): void => {
    const event = el.value.trim();
    if (event === '') return;
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(event)) {
      toast('error', 'The name of an event is lower-case letters, digits, "-" and "_".');
      return;
    }
    el.value = '';
    if (first && p.value[event] === undefined) p.onCommit({ [event]: first.id });
  };
  if (!first) return <p class="muted">Add a sound in Assets first.</p>;
  return (
    <div class="event-sounds">
      {Object.entries(p.value).map(([event, sound]) => (
        <div class="row" key={event}>
          <label for={`${p.id}-${event}`}>{event}</label>
          <AssetSelect
            id={`${p.id}-${event}`}
            value={typeof sound === 'string' ? sound : undefined}
            assets={sounds}
            optional={false}
            onCommit={(next) => p.onCommit({ [event]: next })}
          />
          <button type="button" class="icon" aria-label={`No sound with ${event}`} title="Remove" onClick={() => p.onCommit({ [event]: null })}>
            ×
          </button>
        </div>
      ))}
      <input
        id={p.id}
        type="text"
        list={`${p.id}-names`}
        placeholder="Name of an event, for example step"
        autoComplete="off"
        spellcheck={false}
        onKeyDown={(e) => commitKeys(e, () => setText(e.currentTarget, ''))}
        onChange={(e) => add(e.currentTarget)}
      />
      <datalist id={`${p.id}-names`}>
        {names
          .filter((n) => p.value[n] === undefined)
          .map((n) => (
            <option key={n} value={n} />
          ))}
      </datalist>
    </div>
  );
}

/** The events that the animations of an entity and of its sheet have. */
function eventNames({ project, entity }: FormContext): string[] {
  const of = (holder: unknown): string[] =>
    Object.values((holder as { clips?: Record<string, { events?: { name?: string }[] }> } | undefined)?.clips ?? {}).flatMap(
      (c) => c.events?.flatMap((e) => e.name ?? []) ?? [],
    );
  const { components } = entity ?? { components: {} as EntityView['components'] };
  return [...new Set([...of(components.SpriteAnimator), ...of(components.AnimationPlayer), ...of(entity && sheetOf(project, entity))])].sort();
}

function ClipSelect(p: { id: string; value: string | undefined; names: readonly string[]; onCommit(next: Json): void }) {
  const missing = p.value === undefined || !p.names.includes(p.value);
  return (
    <select id={p.id} value={p.value ?? ''} onChange={(e) => p.onCommit(e.currentTarget.value)}>
      {missing ? <option value={p.value ?? ''}>{p.value === undefined ? '(none)' : `${p.value} (missing)`}</option> : null}
      {p.names.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  );
}

function EntitySelect(p: { id: string; value: number | undefined; needs: 'Transform2D' | 'Transform3D'; ctx: FormContext; onCommit(next: Json): void }) {
  const options = (p.ctx.scene?.entities ?? []).filter((e) => e.id !== p.ctx.entity?.id && e.components[p.needs] !== undefined);
  const missing = p.value !== undefined && !options.some((e) => e.id === p.value);
  return (
    <select
      id={p.id}
      value={p.value === undefined ? '' : String(p.value)}
      onChange={(e) => p.onCommit(e.currentTarget.value === '' ? null : Number(e.currentTarget.value))}
    >
      <option value="">(nothing)</option>
      {missing ? <option value={String(p.value)}>#{p.value} (not available)</option> : null}
      {options.map((e) => (
        <option key={e.id} value={String(e.id)}>
          {e.name} (#{e.id})
        </option>
      ))}
    </select>
  );
}

function TextInput(p: {
  id: string;
  value: string | undefined;
  pattern: string | undefined;
  max: number | undefined;
  onCommit(next: Json): void;
  /** What a screen reader says for the box when no visible label belongs to it. */
  label?: string;
  /** What is allowed, in words, for the message about a refused value. */
  rule?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const text = p.value ?? '';
  useEffect(() => {
    if (ref.current && document.activeElement !== ref.current) ref.current.value = text;
  }, [text]);
  return (
    <input
      id={p.id}
      ref={ref}
      type="text"
      defaultValue={text}
      maxLength={p.max}
      aria-label={p.label}
      autoComplete="off"
      spellcheck={false}
      onKeyDown={(e) => commitKeys(e, () => setText(ref.current, text))}
      onChange={(e) => {
        const v = e.currentTarget.value;
        if (v === '') return p.onCommit(null);
        if (p.pattern && !new RegExp(p.pattern).test(v)) {
          toast('error', `"${v}" is not allowed here (${p.rule ?? 'lower-case letters, digits, "-" and "_"'}).`);
          e.currentTarget.value = text;
          return;
        }
        if (v !== p.value) p.onCommit(v);
      }}
    />
  );
}

/** Words of several lines. Enter makes a new line, so they are taken when the person leaves the box or presses Ctrl and Enter. */
function LinesInput(p: { id: string; value: string | undefined; max: number | undefined; onCommit(next: Json): void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const text = p.value ?? '';
  useEffect(() => {
    if (ref.current && document.activeElement !== ref.current) ref.current.value = text;
  }, [text]);
  return (
    <textarea
      id={p.id}
      ref={ref}
      class="words"
      rows={Math.min(8, Math.max(2, text.split('\n').length + 1))}
      defaultValue={text}
      maxLength={p.max}
      onKeyDown={(e) => commitKeys(e, () => setText(ref.current, text))}
      onChange={(e) => {
        const v = e.currentTarget.value;
        if (v !== text) p.onCommit(v === '' ? null : v);
      }}
    />
  );
}

function ColorInput(p: { id: string; value: string | undefined; fallback: string; label: string; onCommit(next: Json): void }) {
  const shown = p.value ?? p.fallback;
  const rgb = `#${shown.slice(1, 7)}`.toLowerCase();
  return (
    <span class="color">
      <input
        id={p.id}
        type="color"
        value={rgb}
        aria-label={`${p.label}: pick a colour`}
        onChange={(e) => p.onCommit(`${e.currentTarget.value}${shown.length === 9 ? shown.slice(7) : ''}`)}
      />
      <TextInput
        id={`${p.id}-hex`}
        value={p.value}
        pattern={COLOR.source}
        max={9}
        label={`${p.label}: colour code`}
        rule="a colour looks like #rrggbb or #rrggbbaa"
        onCommit={(v) => p.onCommit(typeof v === 'string' ? v.toLowerCase() : v)}
      />
    </span>
  );
}

function TagsInput(p: { id: string; value: string[]; label: string; onCommit(next: Json): void }) {
  const [draft, setDraft] = useState('');
  const add = (): void => {
    const tag = draft.trim();
    if (tag === '') return;
    if (p.value.includes(tag)) toast('error', `"${tag}" is already there.`);
    else if (tag.length > 64) toast('error', 'A tag has at most 64 characters.');
    else p.onCommit([...p.value, tag]);
    setDraft('');
  };
  return (
    <div class="tags">
      <ul class="chips">
        {p.value.map((t) => (
          <li key={t} class="chip">
            {t}
            <button type="button" class="chip-x" aria-label={`Remove tag ${t}`} onClick={() => p.onCommit(p.value.filter((x) => x !== t))}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <span class="row">
        <input
          id={p.id}
          type="text"
          value={draft}
          placeholder="new tag"
          aria-label={`${p.label}: new tag`}
          autoComplete="off"
          onInput={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" onClick={add} disabled={draft.trim() === ''}>
          Add
        </button>
      </span>
    </div>
  );
}

/** For anything the form has no editor for: the value as JSON text, committed when the person leaves the box. */
export function JsonInput(p: { id: string; value: unknown; onCommit(next: Json): void; rows?: number }) {
  const text = p.value === undefined ? '' : JSON.stringify(p.value, null, 2);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (ref.current && document.activeElement !== ref.current) ref.current.value = text;
  }, [text]);
  return (
    <textarea
      id={p.id}
      ref={ref}
      class="json"
      rows={p.rows ?? Math.min(12, Math.max(3, text.split('\n').length))}
      defaultValue={text}
      spellcheck={false}
      onKeyDown={(e) => e.key === 'Escape' && commitKeys(e, () => setText(ref.current, text))}
      onChange={(e) => {
        const raw = e.currentTarget.value.trim();
        if (raw === '') return p.onCommit(null);
        try {
          p.onCommit(patchBetween(p.value, JSON.parse(raw) as Json));
        } catch (err) {
          toast('error', `That is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
          e.currentTarget.value = text;
        }
      }}
    />
  );
}

export { isObject };
