/** The projects `project.create` starts from: one scene with a camera (and, in 3D, a light), ready for entities. */

import { SCHEMA_VERSION } from '@retro32/protocol/project-validate';
import type { JsonObject } from './json.ts';
import { neutralLook } from './looks.ts';

export type ProjectKind = '2d' | '3d' | 'hybrid';
export const PROJECT_KINDS: readonly ProjectKind[] = ['2d', '3d', 'hybrid'];

const INPUT = {
  actions: {
    move: { keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], gamepad: ['LeftStick', 'DPad'] },
    jump: { keys: ['Space'], gamepad: ['A'] },
    attack: { keys: ['KeyX'], gamepad: ['X'] },
    pause: { keys: ['Escape'], gamepad: ['Start'] },
  },
};

/** Looks a little down at the middle of the scene, from where something as large as a person is seen whole. */
const CAMERA_3D: JsonObject = {
  id: 1,
  name: 'Camera',
  components: { Transform3D: { position: [0, 2, 5], rotation: [-0.104528, 0, 0, 0.994522] }, Camera3D: {}, Tags: ['camera'] },
};
const SKY = '#7f9fc0';

export function newProject(kind: ProjectKind, id: string, name: string, engineVersion = '0.1.0'): JsonObject {
  const head = { schemaVersion: SCHEMA_VERSION, engineVersion, id, name, kind };
  if (kind === '2d') {
    return {
      ...head,
      settings: {
        simulation: { fixedStepHz: 60, seed: 1 },
        render2d: { virtualWidth: 320, virtualHeight: 224, displayAspect: [4, 3], pixelSnap: true, scaling: 'integer' },
        look: neutralLook('2d'),
        input: INPUT,
        assetDefaults: { textureFilter: 'nearest', maxTextureSize: 1024, spritePivot: 'bottom-center', spriteGridCell: [32, 32] },
      },
      scenes: [
        {
          id: 'main',
          name: 'Main',
          entities: [{ id: 1, name: 'Camera', components: { Transform2D: { position: [160, 112] }, Camera2D: {}, Tags: ['camera'] } }],
        },
      ],
      entryScene: 'main',
    };
  }
  if (kind === '3d') {
    return {
      ...head,
      settings: {
        simulation: { fixedStepHz: 60, seed: 1 },
        render2d: { virtualWidth: 320, virtualHeight: 240, scaling: 'fit' },
        render3d: 'clean-3d-retro',
        look: neutralLook('3d'),
        input: INPUT,
      },
      scenes: [
        {
          id: 'main',
          name: 'Main',
          environment: { clearColor: SKY },
          entities: [CAMERA_3D, { id: 2, name: 'Sun', components: { Light: { direction: [-0.4, -1, -0.3] }, Tags: ['light'] } }],
        },
      ],
      entryScene: 'main',
    };
  }
  return {
    ...head,
    settings: {
      simulation: { fixedStepHz: 60, seed: 1 },
      render2d: { virtualWidth: 320, virtualHeight: 224, displayAspect: [4, 3], scaling: 'fit' },
      render3d: { preset: 'clean-3d-retro', internalWidth: 320, internalHeight: 224, fog: true },
      look: neutralLook('hybrid'),
      input: INPUT,
    },
    scenes: [
      {
        id: 'main',
        name: 'Main',
        environment: { clearColor: SKY },
        entities: [
          CAMERA_3D,
          { id: 2, name: 'Sun', components: { Light: { direction: [-0.4, -1, -0.3] }, Tags: ['light'] } },
          { id: 3, name: 'Hud', components: { Transform2D: { position: [8, 8] }, Tags: ['ui'] } },
        ],
      },
    ],
    entryScene: 'main',
  };
}
