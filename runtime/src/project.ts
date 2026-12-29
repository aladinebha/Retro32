/**
 * The parts of a project file that the browser host reads. The full format
 * is `protocol/project-schema/project.schema.json`; the core validates the
 * whole file when it loads it, so the host only relies on these fields.
 */
import type { SoundAsset } from '@retro32/protocol/sound';
import type { Variable } from '@retro32/protocol/variables';
import type { Shape } from './shapes.ts';
import type { Sheet } from './sheet.ts';

export interface KeyBinding {
  /** `KeyboardEvent.code` values, e.g. "Space", "KeyZ", "ArrowLeft". */
  keys?: string[];
  /** Standard gamepad names (see `GAMEPAD_BUTTONS`), or sticks for axis actions. */
  gamepad?: string[];
  /** Button actions only: a press of the mouse or a finger anywhere on the picture. */
  pointer?: boolean;
  /** Button actions: buttons of the mouse (see `MOUSE_BUTTONS`). `look`: the mouse turns the view. */
  mouse?: string[] | boolean;
}

export interface AxisBinding extends KeyBinding {
  axis?: { left?: string[]; right?: string[]; up?: string[]; down?: string[] };
}

export interface InputSettings {
  actions?: Record<string, AxisBinding>;
  /** The game reads the mouse and fingers itself. */
  pointer?: boolean;
}

/** One asset of any kind; what belongs to another kind is not there. */
export interface AssetEntry extends Sheet, Partial<Omit<SoundAsset, 'id' | 'kind' | 'source'>> {
  id: string;
  kind: 'atlas' | 'texture' | 'mesh' | 'script' | 'sound' | 'effect';
  source: string;
  repeat?: boolean;
  /** Textures: another texture that is laid over this one where somebody comes close to it. It covers `size` metres, and `strength` says how much of it is seen. */
  detail?: { texture: string; size: number; strength?: number };
  /** Meshes: how a simple shape is made. */
  shape?: Shape;
  /** Meshes that bend: the names of their bones, in the order of the model file. */
  joints?: string[];
}

export interface ProjectFile {
  schemaVersion: number;
  id: string;
  name: string;
  kind: '2d' | '3d' | 'hybrid';
  settings: {
    simulation: { fixedStepHz: number; seed: number; maxStepsPerFrame?: number };
    render2d?: { virtualWidth?: number; virtualHeight?: number; scaling?: 'integer' | 'fit'; displayAspect?: 'square' | [number, number] };
    input?: InputSettings;
  };
  variables?: Variable[];
  assets?: AssetEntry[];
  scenes?: { id?: string; sound?: { music?: string; ambience?: string }; entities?: { components?: Record<string, unknown> }[] }[];
  prefabs?: { components?: Record<string, unknown> }[];
  entryScene: string;
}

/** Parses project JSON text and checks the few fields the host needs before the core sees it. */
export function parseProject(text: string): ProjectFile {
  const p = JSON.parse(text) as ProjectFile;
  if (typeof p !== 'object' || p === null || typeof p.id !== 'string' || typeof p.settings !== 'object' || p.settings === null) {
    throw new Error('not a retro32 project file');
  }
  return p;
}
