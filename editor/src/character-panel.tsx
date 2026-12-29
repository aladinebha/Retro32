/**
 * What the inspector shows of a character besides its components: its movements and colours, the shapes and bones that it is built from, and the pose of a
 * bone in numbers while it is animated. It loads when something in 3D is first selected.
 */
import { type JsonObject, type Limb, modelFileFrom, type RObject } from '@retro32/commands';
import { SHAPE_KINDS, type Shape, shapeKind } from '@retro32/runtime';
import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { assetUses } from './asset-model.ts';
import { newBone, SHAPES, type ShapeName, shapeOn, USUAL_BONES } from './build-model.ts';
import { deleteKeys, hasKey, openOf, type Studio, selectedBone } from './character-edits.ts';
import { type Body, bodyOf, moverOf, tintsOf } from './character-model.ts';
import { saveAs } from './download.ts';
import { formatBytes } from './format.ts';
import { IconDownload, IconPlay, make } from './icons.tsx';
import { Block, useFolds } from './inspector.tsx';
import type { Vec3 } from './math.ts';
import { type AssetView, assetsOf, type EntityView, freeName, nameList, type SceneView } from './project-view.ts';
import { Fields, type FormContext, type JSchema } from './schema-form.tsx';
import { slugFor } from './script-model.ts';
import { toast } from './toasts.ts';
import { useStore } from './use-store.ts';

export const IconPose = make('M6.6 3.2a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0M3 5.5l5 1.2 5-1.2M8 6.7V10l-3 4M8 10l3.5 3.5');

interface Props extends Studio {
  scene: SceneView;
  entity: EntityView;
}

const triple = (description: string, more: Partial<JSchema> = {}): JSchema => ({
  type: 'array',
  items: { type: 'number', ...more },
  minItems: 3,
  maxItems: 3,
  description,
});

/** The blocks above the components of a 3D entity. While a character is animated they are all there is: its components are how it stands at rest. */
export function CharacterPanel(p: Props) {
  const { ui, scene, entity } = p;
  const posing = useStore(ui.posing);
  const [isOpen, toggle] = useFolds();
  const block = (id: string, title: string, children: ComponentChildren) => (
    <Block id={id} title={title} open={isOpen(id)} onToggle={() => toggle(id)}>
      {children}
    </Block>
  );
  if (posing) return block('c-pose', 'Pose', <PoseNow {...p} />);
  const who = moverOf(scene, entity.id);
  const body = who === undefined ? undefined : bodyOf(scene, who, p.host.project);
  if (!body) return null;
  const whole = body.id === entity.id;
  const bone = body.bones.find((b) => b.id === entity.id);
  const own = assetsOf(p.host.project, 'mesh').find((a) => a.id === (entity.components.MeshRenderer as { mesh?: string } | undefined)?.mesh);
  return (
    <>
      {block('c-character', body.bones.length > 0 ? 'Character' : 'Movement', <Moves {...p} body={body} whole={whole} />)}
      {whole && body.parts.length > 0 ? block('c-colours', 'Colours', <Colours {...p} body={body} />) : null}
      {whole || bone ? block('c-build', bone ? 'Build on this bone' : 'Build', <Build {...p} body={body} bone={bone} />) : null}
      {own && shapeKind(own.source) ? block('c-shape', 'Shape', <ShapeFields {...p} asset={own} />) : null}
    </>
  );
}

/** Hands the figure to the browser as a file for Blender and other programs, and says what is not in it. */
async function giveOut(host: Props['host'], scene: SceneView, entity: EntityView): Promise<void> {
  try {
    const made = await modelFileFrom(host.project, host.files, scene as unknown as RObject, entity as unknown as RObject);
    if (!made) return toast('info', `${entity.name} has no mesh that could be seen, so there is nothing to save.`);
    const file = `${slugFor(entity.name, 'figure')}.glb`;
    saveAs(file, made.bytes, 'model/gltf-binary');
    toast(
      'info',
      [`${file} (${formatBytes(made.bytes.length)}) was handed to your browser to save. In Blender: File, Import, glTF 2.0.`, ...made.notes].join(' '),
    );
  } catch (e) {
    toast('error', `The file could not be made: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function Moves({ host, ui, scene, entity, body, whole }: Props & { body: Body; whole: boolean }) {
  const names = Object.keys(body.clips);
  return (
    <>
      {whole ? null : (
        <p class="muted">
          A part of <strong>{body.name}</strong>.{' '}
          <button type="button" class="link" onClick={() => ui.select(body.id)}>
            Select all of it
          </button>
        </p>
      )}
      <button type="button" class="primary" onClick={() => ui.pose(entity.id)}>
        <IconPose /> {body.bones.length > 0 ? 'Pose and animate' : 'Animate'}
      </button>
      {names.length > 0 ? (
        <ul class="cp-moves" aria-label="Movements">
          {names.map((n) => (
            <li key={n}>
              <button
                type="button"
                title={`Open and play ${n}`}
                onClick={() => {
                  ui.pose(body.id, n);
                  ui.setPosing({ clip: n, time: 0, playing: true });
                }}
              >
                <IconPlay /> {n}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {whole ? (
        <button
          type="button"
          title="A .glb file with its shapes, colours, bones and movements, for Blender and other programs"
          onClick={() => void giveOut(host, scene, entity)}
        >
          <IconDownload /> Save as a file for Blender
        </button>
      ) : null}
    </>
  );
}

/** Every colour of the character once: changing it changes all the shapes that have it. */
function Colours({ ui, edits, body }: Props & { body: Body }) {
  return (
    <ul class="cp-colours">
      {tintsOf(body.parts).map(({ color, parts }) => (
        <li key={color}>
          <input
            type="color"
            aria-label={`Colour of ${nameList(parts.map((x) => x.name))}`}
            value={color.slice(0, 7)}
            onChange={(e) => {
              const tint = e.currentTarget.value + color.slice(7);
              if (tint === color) return;
              void edits.run(parts.map((x) => ({ method: 'component.set', params: { scene: ui.scene, entity: x.id, name: 'MeshRenderer', value: { tint } } })));
            }}
          />
          <span class="muted">{nameList(parts.map((x) => x.name))}</span>
        </li>
      ))}
    </ul>
  );
}

/** Adding shapes and bones, and making one side like the other. */
function Build({ host, ui, edits, scene, body, bone }: Props & { body: Body; bone: Limb | undefined }) {
  const name = useRef<HTMLInputElement>(null);
  const project = host.project;
  const place = { scene: ui.scene, entity: body.id };
  const taken = new Set(body.limbs.map((l) => l.name));
  const on = body.parts.filter((x) => x.parent === (bone?.id ?? body.id));
  /** The colour of what is nearest: a new shape looks as if it belonged there. */
  const near = on[0] ?? body.parts.find((x) => x.parent === bone?.parent) ?? body.parts[0];
  const tint = (near?.components.MeshRenderer as { tint?: string } | undefined)?.tint ?? '#c0a080';
  /** A shape on a bone that ends at `end`, with a mesh of its own: its size can be changed without changing anything else. */
  const shape = (kind: ShapeName, end: Vec3 | undefined, another: boolean) => {
    const { size, ...lies } = shapeOn(kind, end, another);
    const mesh = freeName(new Set(assetsOf(project).map((a) => a.id)), `${slugFor(body.name, 'part')}-${kind}`, '-');
    return { step: { method: 'mesh.createPrimitive', params: { id: mesh, primitive: kind, size } }, part: { mesh, tint, ...lies } };
  };
  const addShape = async (kind: ShapeName): Promise<void> => {
    const { step, part } = shape(kind, (bone?.components.Bone as { tip?: Vec3 } | undefined)?.tip, on.length > 0);
    const { mesh, position } = part;
    const loose = {
      scene: ui.scene,
      name: freeName(taken, 'shape', ' '),
      parent: body.id,
      components: { Transform3D: { position }, MeshRenderer: { mesh, tint } },
    };
    await edits.makeEntity([
      step,
      bone ? { method: 'skeleton.attach', params: { ...place, bone: bone.name, ...part } } : { method: 'entity.create', params: loose },
    ]);
  };
  const addBone = async (): Promise<void> => {
    const wish = name.current?.value.trim() || freeName(taken, 'bone', ' ');
    const sizeOf = (mesh: string): Vec3 => assetsOf(project, 'mesh').find((a) => a.id === mesh)?.shape?.size ?? [1, 1, 1];
    const { raise, ...at } = newBone(scene, body, bone, wish, sizeOf);
    const { step, part } = shape('capsule', at.tip, false);
    await edits.makeEntity([
      step,
      ...(raise ? [{ method: 'component.set', params: { scene: ui.scene, entity: raise.id, name: 'Transform3D', value: { position: raise.position } } }] : []),
      { method: 'skeleton.addBone', params: { ...place, name: wish, ...(bone ? { parent: bone.name } : {}), ...at, parts: [part] } },
    ]);
  };
  /** What came out of a file, such as a sword or a hat, hangs from the end of the bone: that is where a hand holds it. */
  const models = assetsOf(project, 'mesh').filter((a) => a.imported !== undefined && !(a.joints as string[] | undefined)?.length);
  const hang = (mesh: string): Promise<unknown> =>
    edits.makeEntity([
      {
        method: 'skeleton.attach',
        params: {
          ...place,
          bone: bone?.name ?? '',
          mesh,
          name: freeName(taken, mesh, ' '),
          position: [...((bone?.components.Bone as { tip?: Vec3 } | undefined)?.tip ?? [0, 0, 0])],
        },
      },
    ]);
  const sided = (side: string): boolean => (bone ? [bone] : body.bones).some((b) => b.name.toLowerCase().includes(side));
  return (
    <>
      <p class="muted">{bone ? 'Add a shape that moves with it:' : 'Add a shape to it:'}</p>
      <div class="cp-shapes">
        {SHAPES.map(({ kind, label, blurb }) => (
          <button key={kind} type="button" title={blurb} onClick={() => void addShape(kind)}>
            {label}
          </button>
        ))}
      </div>
      {bone && models.length > 0 ? (
        <select
          aria-label={`Hang a model from ${bone.name}`}
          value=""
          onChange={(e) => {
            const mesh = e.currentTarget.value;
            e.currentTarget.value = '';
            if (mesh !== '') void hang(mesh);
          }}
        >
          <option value="">Hang a model from it …</option>
          {models.map((a) => (
            <option key={a.id} value={a.id}>
              {a.id}
            </option>
          ))}
        </select>
      ) : null}
      <form
        class="tl-name"
        onSubmit={(e) => {
          e.preventDefault();
          void addBone();
        }}
      >
        <input
          ref={name}
          type="text"
          aria-label="Name of the new bone"
          placeholder={bone ? 'left arm, head …' : 'hips, body …'}
          list="cp-usual"
          maxLength={128}
        />
        <button type="submit">Add a bone</button>
        <datalist id="cp-usual">
          {USUAL_BONES.filter((n) => !taken.has(n)).map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      </form>
      <p class="muted">
        {bone
          ? 'An arm, a leg, a head, an ear or a tail goes where bodies have it. Any other bone goes on where this one ends.'
          : 'A bone is a joint: what hangs from it turns with it.'}
      </p>
      {sided('left') || sided('right') ? (
        <div class="actions">
          {sided('left') ? (
            <button type="button" onClick={() => void edits.does('skeleton.mirror', place)}>
              Make the right side like the left
            </button>
          ) : null}
          {sided('right') ? (
            <button type="button" onClick={() => void edits.does('skeleton.mirror', { ...place, from: 'right', to: 'left' })}>
              Make the left side like the right
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

const SHAPE_SCHEMA: JSchema = {
  type: 'object',
  properties: {
    primitive: { type: 'string', enum: [...SHAPE_KINDS], description: 'What it is made from.' },
    size: triple('Width, height and depth, in metres.', { minimum: 0.01, maximum: 100 }),
    taper: {
      type: 'array',
      items: { type: 'number', minimum: 0, maximum: 4 },
      minItems: 2,
      maxItems: 2,
      description: 'Width and depth of the top, as a part of the bottom: 1 is straight, 0 is a point.',
    },
    segments: { type: 'integer', minimum: 3, maximum: 32, description: 'Corners around it. Fewer look more like an old console.' },
    smooth: { type: 'boolean', description: 'Shaded as if it had no corners.' },
  },
};

/** The numbers of the simple shape that an entity shows. Others may show the same one: the person says whether they change with it. */
function ShapeFields({ host, ui, edits, scene, entity, asset }: Props & { asset: AssetView }) {
  const uses = (assetUses(host.project).get(asset.id) ?? []).length;
  const [alone, setAlone] = useState(false);
  const kind = shapeKind(asset.source);
  const ctx: FormContext = { project: host.project, files: host.files, scene, entity };
  const shape: Shape = asset.shape ?? {};
  const value = {
    primitive: kind,
    size: shape.size ?? [1, 1, 1],
    taper: shape.taper ?? (kind === 'cone' ? [0, 0] : [1, 1]),
    segments: shape.segments ?? 8,
    smooth: shape.smooth ?? false,
  };
  const commit = (patch: JsonObject): void => {
    if (uses < 2 || !alone) {
      void edits.does('mesh.setGeometry', { id: asset.id, ...patch });
      return;
    }
    // A shape of its own: the same as before with the change, and this entity shows it from now on.
    const id = freeName(new Set(assetsOf(host.project).map((a) => a.id)), asset.id, '-');
    const { primitive = kind as string, ...rest } = patch;
    const more = Object.fromEntries(Object.entries({ ...shape, ...rest }).filter(([, v]) => v !== null)) as JsonObject;
    void edits.run([
      { method: 'mesh.createPrimitive', params: { id, primitive, ...more } },
      { method: 'component.set', params: { scene: ui.scene, entity: entity.id, name: 'MeshRenderer', value: { mesh: id } } },
    ]);
  };
  return (
    <>
      {uses > 1 ? (
        <fieldset class="cp-uses">
          <legend class="muted">{uses} things have this shape.</legend>
          <button type="button" aria-pressed={!alone} onClick={() => setAlone(false)}>
            Change all of them
          </button>
          <button type="button" aria-pressed={alone} onClick={() => setAlone(true)}>
            Only this one
          </button>
        </fieldset>
      ) : null}
      <Fields
        schema={SHAPE_SCHEMA}
        value={value}
        scope="shape"
        ctx={ctx}
        skip={kind === 'cube' ? ['segments', 'smooth'] : []}
        commit={(patch) => commit(patch as JsonObject)}
      />
    </>
  );
}

const POSE_SCHEMA: JSchema = {
  type: 'object',
  properties: {
    degrees: triple('Turned from how it is at rest. A limb that hangs down swings forward with a positive x.', { minimum: -3600, maximum: 3600 }),
    move: triple('Moved from where it is at rest, in metres.', { minimum: -1000, maximum: 1000 }),
    scale: triple('Stretched: 1 is as it is at rest.', { minimum: 0, maximum: 100 }),
  },
};
const REST = { degrees: [0, 0, 0], move: [0, 0, 0], scale: [1, 1, 1] } as const;

/** The pose of the selected bone at the moment that the timeline shows, in numbers. */
function PoseNow({ host, ui, edits, scene, entity }: Props) {
  const posed = useStore(ui.posed);
  const s: Studio = { host, ui, edits };
  const o = openOf(s);
  if (!o?.clip) return <p class="muted">Make a first movement in the timeline. Then drag an arm or a leg.</p>;
  if (o.posing.playing) return <p class="muted">The movement is playing. Stop it to see and change the numbers.</p>;
  const bone = selectedBone(s, o);
  const pose = posed?.poses.get(bone);
  const ctx: FormContext = { project: host.project, files: host.files, scene, entity };
  if (!pose || (bone === null && entity.id !== o.body.id)) return <p class="muted">Press a limb in the scene to see its numbers.</p>;
  const set = (change: JsonObject): void => {
    const full = Object.fromEntries(Object.entries(change).map(([k, v]) => [k, v === null ? [...REST[k as keyof typeof REST]] : v])) as JsonObject;
    const who: JsonObject = bone === null ? { self: full } : { bones: { [bone]: full } };
    void edits.does('animation3D.setPose', { scene: ui.scene, entity: o.body.id, name: o.posing.clip as string, time: o.posing.time, ...who });
  };
  return (
    <>
      <p class="muted">
        <strong>{bone ?? o.body.name}</strong> at {o.posing.time} s of {o.posing.clip}. A change is a key at this moment.
      </p>
      <Fields schema={POSE_SCHEMA} value={pose as unknown as Record<string, unknown>} scope="pose" ctx={ctx} commit={(patch) => set(patch as JsonObject)} />
      <div class="actions">
        <button type="button" onClick={() => set({ degrees: null, move: null, scale: null })}>
          As at rest
        </button>
        <button type="button" disabled={!hasKey(o, bone)} onClick={() => void deleteKeys(s, bone)}>
          Delete its key here
        </button>
      </div>
    </>
  );
}
