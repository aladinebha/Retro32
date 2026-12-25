/** What the 2D viewport tells the strip of tools over it. The strip is there before the viewport, which loads when a scene is first shown. */
import type { Tool } from './geometry2d.ts';

export interface ViewportState {
  tool: Tool;
  grid: boolean;
  snap: boolean;
  colliders: boolean;
  /** The picture has the game's look: its dark, its effects and its palette. */
  look: boolean;
  /** CSS pixels on the screen for one world unit. */
  zoom: number;
  /** The grid step in world units that is drawn, and snapped to when snapping is on. */
  step: number;
  /** Something the person should know about the picture (it could not be drawn), or undefined. */
  note: string | undefined;
  /** More tiles are in view than one picture can hold. */
  crowded: boolean;
  /** What the keys did while a map is painted, for a person who does not see it. */
  said: string;
  /** The first picture has been drawn. */
  ready: boolean;
}

/** Before the viewport is there, and when it starts. */
export const VIEWPORT_START: ViewportState = {
  tool: 'move',
  grid: true,
  snap: false,
  colliders: false,
  look: true,
  zoom: 1,
  step: 16,
  note: undefined,
  crowded: false,
  said: '',
  ready: false,
};
