/** Parts of pictures that the renderer has drawn. */
import type { ImageData8 } from '@retro32/renderer/resources';
import { pictureSize } from './pointer.ts';
import type { ProjectFile } from './project.ts';

/** The smallest canvas on which each pixel of the game's picture has a place of its own, in the shape in which players see it. */
export function canvasFor(project: ProjectFile): [number, number] {
  const [width, height] = pictureSize(project);
  const aspect = project.settings.render2d?.displayAspect ?? [4, 3];
  if (aspect === 'square' || aspect[0] * height === aspect[1] * width) return [width, height];
  return [Math.ceil((2 * height * aspect[0]) / aspect[1]), 2 * height];
}

/** The picture of a play without the black around it: `at` is where it is on the canvas. In the game's own pixels where each is a whole number of the canvas's. */
export function pictureOnly(
  shot: ImageData8,
  at: { x: number; y: number; width: number; height: number },
  [width, height]: readonly [number, number],
): ImageData8 {
  const whole = at.width % width === 0 && at.height % height === 0;
  const [w, h] = whole ? [width, height] : [at.width, at.height];
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const from = ((at.y + Math.floor(((y + 0.5) * at.height) / h)) * shot.width + at.x + Math.floor(((x + 0.5) * at.width) / w)) * 4;
      data.set(shot.data.subarray(from, from + 4), (y * w + x) * 4);
    }
  return { width: w, height: h, data };
}

/** A picture cut to a size that a website asks for, with whole pixels where it is made larger. */
export function cutTo({ width, height, data }: ImageData8, w: number, h: number): ImageData8 {
  const scale = Math.max(w / width, h / height);
  const [left, top] = [(width - w / scale) / 2, (height - h / scale) / 2];
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const from = (Math.min(height - 1, Math.floor(top + (y + 0.5) / scale)) * width + Math.min(width - 1, Math.floor(left + (x + 0.5) / scale))) * 4;
      out.set(data.subarray(from, from + 4), (y * w + x) * 4);
    }
  return { width: w, height: h, data: out };
}
