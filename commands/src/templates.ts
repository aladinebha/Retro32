/** The projects `project.create` starts from: one scene with a camera (and, in 3D, a light), ready for entities. */
import type { JsonObject } from './json.ts';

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

export function newProject(kind: ProjectKind, id: string, name: string, engineVersion = '0.1.0'): JsonObject {
  const head = { schemaVersion: 1, engineVersion, id, name, kind };
  if (kind === '2d') {
    return {
      ...head,
      settings: {
        simulation: { fixedStepHz: 60, seed: 1 },
        render2d: { virtualWidth: 320, virtualHeight: 224, displayAspect: [4, 3], pixelSnap: true, scaling: 'integer' },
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
      settings: { simulation: { fixedStepHz: 60, seed: 1 }, render3d: 'authentic-3d-retro', input: INPUT },
      scenes: [
        {
          id: 'main',
          name: 'Main',
          entities: [
            { id: 1, name: 'Camera', components: { Transform3D: { position: [0, 2, 6], rotation: [0, 0, 0, 1] }, Camera3D: {}, Tags: ['camera'] } },
            { id: 2, name: 'Sun', components: { Light: { direction: [-0.4, -1, -0.3] }, Tags: ['light'] } },
          ],
        },
      ],
      entryScene: 'main',
    };
  }
  return {
    ...head,
    settings: {
      simulation: { fixedStepHz: 60, seed: 1 },
      render2d: { virtualWidth: 320, virtualHeight: 224, displayAspect: [4, 3] },
      render3d: { preset: 'clean-3d-retro', internalWidth: 320, internalHeight: 224, fog: true },
      input: INPUT,
    },
    scenes: [
      {
        id: 'main',
        name: 'Main',
        entities: [
          { id: 1, name: 'Camera', components: { Transform3D: { position: [0, 2, 6], rotation: [0, 0, 0, 1] }, Camera3D: {}, Tags: ['camera'] } },
          { id: 2, name: 'Sun', components: { Light: { direction: [-0.4, -1, -0.3] }, Tags: ['light'] } },
          { id: 3, name: 'Hud', components: { Transform2D: { position: [8, 8] }, Tags: ['ui'] } },
        ],
      },
    ],
    entryScene: 'main',
  };
}
