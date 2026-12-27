/** Which icon stands for a thing, by what it is made of, and for whatever else can be found. */
import type { Found } from './finder.ts';
import {
  type Icon,
  IconBone,
  IconCamera,
  IconChevron,
  IconCode,
  IconCube,
  IconFolder,
  IconLetters,
  IconLight,
  IconPen,
  IconPerson,
  IconPlay,
  IconPrefab,
  IconRemember,
  IconScene,
  IconSound,
  IconSparkle,
  IconSprite,
  IconStory,
  IconTalk,
  IconThing,
  IconTiles,
} from './icons.tsx';

type Components = { readonly [name: string]: unknown };

/** The picture, light, sound or script that an entity is above all. */
export function iconOfThing(c: Components, hasChildren = false): Icon {
  if (c.Camera2D || c.Camera3D) return IconCamera;
  if (c.Tilemap2D) return IconTiles;
  if (c.Text2D) return IconLetters;
  if (c.DialoguePlayer) return IconTalk;
  if (c.CharacterController2D || c.CharacterController3D) return IconPerson;
  if (c.Light) return IconLight;
  if (c.ParticleEmitter || c.Trail) return IconSparkle;
  if (c.Bone) return IconBone;
  if (c.SpriteRenderer) return IconSprite;
  if (c.MeshRenderer) return IconCube;
  if (c.SoundSource) return IconSound;
  if (hasChildren) return IconFolder;
  if (c.Script) return IconCode;
  return IconThing;
}

const OF_KIND: Record<Exclude<Found['kind'], 'thing' | 'asset' | 'action'>, Icon> = {
  scene: IconScene,
  dialogue: IconStory,
  part: IconStory,
  note: IconPen,
  character: IconPerson,
  script: IconCode,
  prefab: IconPrefab,
  line: IconTalk,
  game: IconPlay,
  film: IconCamera,
};
const OF_ASSET: Record<string, Icon> = { atlas: IconSprite, texture: IconScene, mesh: IconCube, sound: IconSound };

export function iconOfFound(f: Found): Icon {
  if (f.icon) return f.icon;
  if (f.kind === 'action') return f.action?.icon ?? (f.where === 'Tools' ? IconRemember : IconChevron);
  if (f.kind === 'thing') return iconOfThing(f.components ?? {});
  if (f.kind === 'asset') return OF_ASSET[f.sort ?? ''] ?? IconSprite;
  return OF_KIND[f.kind];
}
