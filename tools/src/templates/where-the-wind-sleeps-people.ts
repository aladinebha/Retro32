/** Who lives on the island of "Where the Wind Sleeps": made of bones and simple shapes, with the same commands that the character editor uses. */
import type { Json, Kit } from './kit.ts';

export type Triple = [number, number, number];
type Bone = Json & { name: string };

export const round = (n: number): number => Math.round(n * 1000) / 1000;

/** `[x, y, z]` degrees as the turn that is in the project: about z first, then about x, then about y. */
export function turned([x, y, z]: Triple): [number, number, number, number] {
  const half = Math.PI / 360;
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(x * half), Math.sin(x * half), Math.cos(y * half), Math.sin(y * half), Math.cos(z * half), Math.sin(z * half)];
  return [cy * sx * cz + sy * cx * sz, sy * cx * cz - cy * sx * sz, cy * cx * sz - sy * sx * cz, cy * cx * cz + sy * sx * sz].map(
    (n) => Math.round(n * 1e6) / 1e6,
  ) as [number, number, number, number];
}

/** The same bone on the right side of the body. */
function other(bone: Bone): Bone {
  const flip = (v: unknown): unknown => (Array.isArray(v) ? [-(v[0] as number), v[1], v[2]] : v);
  const turn = (v: unknown): unknown => (Array.isArray(v) ? [v[0], -(v[1] as number), -(v[2] as number)] : v);
  const parts = ((bone.parts ?? []) as Json[]).map((part) => ({ ...part, position: flip(part.position) }));
  const degrees = bone.degrees ? { degrees: turn(bone.degrees) } : {};
  return { ...bone, name: bone.name.replace('left', 'right'), position: flip(bone.position), tip: flip(bone.tip), ...degrees, parts };
}

/** One character that is being made. */
class Maker {
  readonly kit: Kit;
  readonly entity: number;

  constructor(kit: Kit, entity: number) {
    this.kit = kit;
    this.entity = entity;
  }

  async call(method: string, params: Json): Promise<Json> {
    return this.kit.call(method, { scene: this.kit.scene, entity: this.entity, ...params });
  }

  async set(name: string, value: unknown): Promise<void> {
    await this.call('component.set', { name, value });
  }

  async get(name: string): Promise<Json> {
    return this.kit.component(this.entity, name);
  }

  async bones(bones: Bone[]): Promise<void> {
    await this.call('skeleton.create', { bones });
  }

  /** Adds something to a bone that is there. */
  async hang(bone: string, name: string, mesh: string, position: Triple, scale: Triple | undefined, tint: string, degrees?: Triple): Promise<void> {
    await this.call('skeleton.attach', { bone, name, mesh, position, tint, ...(scale ? { scale } : {}), ...(degrees ? { degrees } : {}) });
  }

  /** A movement, from how the bones are at some times. */
  async move(name: string, poses: readonly (readonly [time: number, bones: Json])[], more: Json = {}): Promise<void> {
    await this.call('animation3D.create', { name, poses: poses.map(([time, bones]) => ({ time, bones })), ...more });
  }

  async pose(name: string, time: number, bones: Json): Promise<void> {
    await this.call('animation3D.setPose', { name, time: round(time), bones });
  }
}

/** Both of a pair, the right one as the mirror image of the left one. */
const both = (name: string, [x, y, z]: Triple): Json => ({ [`left ${name}`]: { degrees: [x, y, z] }, [`right ${name}`]: { degrees: [x, -y, -z] } });

/** Whoever came in the boat: a person as the editor makes one, with a pointed cap and a scarf of their own, and a movement for being glad. */
export async function theHero(kit: Kit): Promise<number> {
  const { id } = await kit.call('character.create', {
    scene: kit.scene,
    kind: 'person',
    name: 'Hero',
    position: [0, 0, 1.5],
    facing: 160,
    height: 1.3,
    colors: { top: '#f0b429', trousers: '#3f5f8a', shoes: '#9c4632', hair: '#6a4030' },
  });
  const hero = new Maker(kit, id as number);
  await kit.call('mesh.createPrimitive', { id: 'cap', primitive: 'cone', size: [0.42, 0.44, 0.44], segments: 7, colors: ['#ffffff', '#c8c8c8'] });
  await hero.hang('head', 'cap', 'cap', [0, 0.5, 0.05], undefined, '#d8503c', [-16, 0, 0]);
  await hero.call('skeleton.addBone', { name: 'scarf', parent: 'chest', position: [0, 0.37, 0.1], tip: [0, -0.36, 0.06] });
  await hero.hang('scarf', 'scarf round the neck', 'cube', [0, 0.02, -0.09], [0.27, 0.09, 0.25], '#d8503c');
  await hero.hang('scarf', 'scarf end', 'cube', [0, -0.17, 0.05], [0.12, 0.36, 0.03], '#e8624a', [-9, 0, 0]);

  // The scarf flies behind the hero: a little when walking, much more when running or falling.
  const { clips } = (await hero.get('AnimationPlayer')) as { clips: Record<string, { duration: number }> };
  const flies: Record<string, [low: number, high: number]> = {
    idle: [-4, -9],
    walk: [-16, -30],
    run: [-58, -78],
    jump: [-30, -30],
    fall: [-120, -135],
    wave: [-4, -9],
  };
  for (const [name, [low, high]] of Object.entries(flies)) {
    const end = clips[name]?.duration ?? 1;
    await hero.pose(name, 0, { scarf: { degrees: [low, 0, 0] } });
    await hero.pose(name, end / 2, { scarf: { degrees: [high, 0, 0] } });
    await hero.pose(name, end, { scarf: { degrees: [low, 0, 0] } });
  }
  const arms = (out: number, bent: number): Json => ({ ...both('arm', [0, 0, -out]), ...both('forearm', [0, 0, -bent]) });
  await hero.move('cheer', [
    [0, { ...arms(128, 40), hips: { move: [0, -0.06, 0] }, scarf: { degrees: [-20, 0, 0] } }],
    [0.24, { ...arms(156, 10), hips: { move: [0, 0.24, 0] }, scarf: { degrees: [-60, 0, 0] } }],
    [0.5, { ...arms(128, 40), hips: { move: [0, -0.06, 0] }, scarf: { degrees: [-20, 0, 0] } }],
  ]);

  await hero.set('Collider3D', { shape: 'box', size: [0.5, 1.25, 0.5], offset: [0, 0.625, 0] });
  await hero.set('CharacterController3D', {
    speed: 4.2,
    acceleration: 34,
    jumpSpeed: 6,
    gravity: 18,
    maxFallSpeed: 18,
    turnSpeed: 13,
    coyoteTime: 0.12,
    stepHeight: 0.3,
  });
  await hero.set('Script', { script: 'hero-script', props: { jump: 1, higher: 0.15, walkSpeed: 1.1, runSpeed: 3.2 } });
  await hero.set('Tags', ['player']);
  return id as number;
}

/** Each foot of the hero is heard when it touches the ground. */
export async function footsteps(kit: Kit, hero: number): Promise<void> {
  const { clips } = (await kit.component(hero, 'AnimationPlayer')) as { clips: Record<string, { duration: number }> };
  for (const name of ['walk', 'run']) {
    const long = clips[name]?.duration ?? 1;
    const events = [0.25, 0.75].map((part) => ({ time: Math.round(long * part * 1000) / 1000, name: 'step' }));
    await kit.call('animation3D.setKeyframes', { scene: kit.scene, entity: hero, name, events });
  }
  await kit.call('component.set', { scene: kit.scene, entity: hero, name: 'SoundSource', value: { on: { step: 'step' } } });
}

/** Ama, who has the mill. */
export async function theMiller(kit: Kit): Promise<void> {
  const { id } = await kit.call('character.create', {
    scene: kit.scene,
    kind: 'person',
    name: 'Ama',
    position: [2.6, 0, -4.6],
    facing: 180,
    height: 1.4,
    colors: { top: '#8a5f9e', trousers: '#5d4a78', shoes: '#4a3a3a', hair: '#e6e2dc', skin: '#c98f6b' },
  });
  const ama = new Maker(kit, id as number);
  await kit.call('mesh.createPrimitive', {
    id: 'skirt',
    primitive: 'cylinder',
    size: [0.74, 0.66, 0.68],
    segments: 8,
    taper: [0.46, 0.46],
    colors: ['#ffffff', '#b8b0c0'],
  });
  await ama.hang('hips', 'skirt', 'skirt', [0, -0.3, 0], undefined, '#8a5f9e');
  await ama.hang('hips', 'apron', 'cube', [0, -0.27, -0.26], [0.3, 0.5, 0.03], '#f4ead2', [14, 0, 0]);
  await ama.hang('head', 'bun', 'cloud', [0, 0.42, 0.14], [0.2, 0.18, 0.2], '#e6e2dc');
  await ama.set('Collider3D', { shape: 'box', size: [0.7, 1.4, 0.7], offset: [0, 0.7, 0] });
  await ama.set('Script', { script: 'talker-script', props: { says: 'ama', near: 1.9 } });
}

/** The little breezes: a creature as the editor makes one, with ears and a tail, and copies of it. */
export async function theBreezes(kit: Kit, places: readonly Triple[]): Promise<void> {
  const { id } = await kit.call('character.create', {
    scene: kit.scene,
    kind: 'creature',
    name: 'Breeze 1',
    position: places[0],
    facing: 180,
    height: 0.52,
    colors: { body: '#f6fcff', eyes: '#22304a' },
  });
  const breeze = new Maker(kit, id as number);
  const ear: Bone = {
    name: 'left ear',
    parent: 'body',
    position: [-0.17, 0.78, 0.02],
    degrees: [0, 0, 10],
    tip: [-0.1, 0.36, 0],
    parts: [{ mesh: 'cloud', position: [-0.04, 0.17, 0], scale: [0.17, 0.44, 0.1], tint: '#dff1fb' }],
  };
  const tail: Bone = {
    name: 'tail',
    parent: 'body',
    position: [0, 0.24, 0.24],
    tip: [0, 0.1, 0.36],
    parts: [{ mesh: 'cloud', position: [0, 0.07, 0.15], scale: [0.26, 0.24, 0.42], tint: '#cfe8f6' }],
  };
  await breeze.bones([ear, other(ear), tail]);
  for (const [time, ears, wag] of [
    [0, 0, -16],
    [0.9, 14, 16],
    [1.8, 0, -16],
  ] as const)
    await breeze.pose('idle', time, { ...both('ear', [0, 0, ears]), tail: { degrees: [0, wag, 0] } });
  await breeze.move('hop', [
    [0, { body: { scale: [1.12, 0.84, 1.12] }, ...both('ear', [0, 0, 34]) }],
    [0.2, { body: { scale: [0.9, 1.18, 0.9], move: [0, 0.2, 0] }, ...both('ear', [0, 0, -6]) }],
    [0.4, { body: { scale: [1.12, 0.84, 1.12] }, ...both('ear', [0, 0, 34]) }],
  ]);
  const leans = (side: number, back: number): Json => ({
    body: { degrees: [-20, 0, side], scale: [0.94, 1, 1.12] },
    ...both('ear', [back, 0, 14]),
    tail: { degrees: [16, side * 4, 0] },
  });
  await breeze.move('fly', [
    [0, leans(-5, -58)],
    [0.4, leans(5, -72)],
    [0.8, leans(-5, -58)],
  ]);
  await breeze.set('Script', { script: 'breeze-script', props: { near: 1.3, behind: 0.6 } });
  await breeze.set('Tags', ['breeze']);

  const stands = await breeze.get('Transform3D');
  for (const [i, position] of places.entries()) {
    if (i === 0) continue;
    const copy = (await kit.call('entity.duplicate', { scene: kit.scene, id: breeze.entity })).id as number;
    await kit.call('entity.update', { scene: kit.scene, id: copy, name: `Breeze ${i + 1}` });
    await new Maker(kit, copy).set('Transform3D', { ...stands, position });
  }
}

/** The great wind. She lies on top of the hill with her tail around her, and takes up most of it. */
export async function theWind(kit: Kit, position: Triple): Promise<void> {
  const entity = await kit.entity('Wind', {
    Transform3D: { position, rotation: turned([0, 180, 0]) },
    Collider3D: { shape: 'box', size: [6.4, 4, 6.4], offset: [0, 2, 0] },
  });
  const wind = new Maker(kit, entity);
  const [fur, tips] = ['#eef6fb', '#a9cbe2'];
  const puff = (at: Triple, scale: Triple, tint = fur, more: Json = {}): Json => ({ mesh: 'cloud', position: at, scale, tint, ...more });
  const eye: Bone = {
    name: 'left eye',
    parent: 'head',
    position: [-0.8, 0.2, -2.02],
    tip: [0, 0.2, 0],
    parts: [puff([0, 0, 0], [0.34, 0.54, 0.2], '#22304a', { unlit: true })],
  };
  const ear: Bone = {
    name: 'left ear',
    parent: 'head',
    position: [-0.95, 0.85, -0.5],
    tip: [-0.2, 1.7, 0],
    parts: [puff([-0.1, 0.85, 0], [0.85, 2.1, 0.5]), puff([-0.1, 0.85, -0.17], [0.5, 1.5, 0.3], tips)],
  };
  const paw: Bone = { name: 'left paw', parent: 'body', position: [-1.9, -1.4, -2.3], tip: [0, 0, -0.9], parts: [puff([0, 0, -0.3], [1.5, 1, 2])] };
  const tail: readonly (readonly [Triple, size: number])[] = [
    [[2.9, -0.95, 0.9], 2.1],
    [[1.35, -0.05, -1.05], 1.9],
    [[0.65, -0.08, -1.45], 1.7],
    [[-0.45, -0.1, -1.35], 1.5],
    [[-1.15, -0.12, -0.75], 1.25],
  ];
  await wind.bones([
    { name: 'body', position: [0, 1.85, 0.4], tip: [0, 0, 1.2], parts: [puff([0, 0, 0], [6.4, 3.9, 5.4]), puff([1.1, -0.25, 1.5], [5, 3.3, 4])] },
    {
      name: 'head',
      parent: 'body',
      position: [-0.6, -0.5, -2.2],
      tip: [0, 0, -1.6],
      parts: [puff([0, 0, -0.7], [3.3, 2.6, 3]), puff([0, -0.45, -1.95], [1.8, 1.15, 1.2], '#ffffff'), puff([0, -0.12, -2.52], [0.5, 0.34, 0.3], '#5a6a86')],
    },
    ...[eye, ear, paw].flatMap((bone) => [bone, other(bone)]),
    ...tail.map(([at, size], i) => ({
      name: `tail ${i + 1}`,
      parent: i === 0 ? 'body' : `tail ${i}`,
      position: at,
      tip: [0, 0, -1],
      parts: [puff([0, 0, 0], [size, round(size * 0.86), size], i === tail.length - 1 ? tips : fur)],
    })),
  ]);

  // Eyes that are nearly shut are lines.
  const eyes = (open: number): Json => Object.fromEntries(['left eye', 'right eye'].map((name) => [name, { scale: [open < 0.3 ? 1.3 : 1, open, 1] }]));
  const wag = (degrees: number): Json => Object.fromEntries([1, 2, 3, 4].map((i) => [`tail ${i}`, { degrees: [0, degrees, 0] }]));
  const asleep: Json = { head: { degrees: [-7, 0, 5] }, ...both('ear', [0, 0, 62]), ...eyes(0.09) };
  await wind.move('sleep', [
    [0, { ...asleep, body: { scale: [1, 1, 1] } }],
    [1.9, { ...asleep, body: { scale: [1.03, 1.06, 1.02] }, ...both('ear', [0, 0, 57]) }],
    [4, { ...asleep, body: { scale: [1, 1, 1] } }],
  ]);
  /** Her head is up, and looks to a side. */
  const looks = (side: number, more: Json = {}): Json => ({
    head: { move: [0.6, 1.9, -0.5], degrees: [side === 0 ? 4 : 0, side * 9, side * -5] },
    ...both('ear', [0, 0, side === 0 ? 8 : -4]),
    ...wag(side * 9),
    ...more,
  });
  await wind.move('glad', [
    [0, looks(-1, eyes(1))],
    [0.7, looks(0)],
    [1.4, looks(1)],
    [2.1, looks(0, eyes(1))],
    [2.2, eyes(0.09)],
    [2.32, eyes(1)],
    [2.8, looks(-1, eyes(1))],
  ]);
  await wind.move(
    'wake',
    [
      [0, asleep],
      [0.7, { ...both('ear', [0, 0, 40]), ...eyes(0.45) }],
      [1, eyes(0.09)],
      [1.2, { head: { degrees: [-4, 0, 3] } }],
      [1.35, eyes(1)],
      [2.2, { head: { move: [0.6, 2.2, -0.5], degrees: [12, 0, 0] }, ...both('ear', [0, 0, -14]) }],
      [3, looks(-1, eyes(1))],
    ],
    { loop: false, next: 'glad' },
  );
  await wind.set('AnimationPlayer', { ...(await wind.get('AnimationPlayer')), blend: 0.25 });
  await wind.set('Script', { script: 'wind-script', props: { needs: 5, near: 5.2 } });
}
