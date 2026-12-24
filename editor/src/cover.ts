/**
 * The picture that a project has on the start page: what its scene shows when a game begins there, taken from the scene view a moment after something
 * changed. It is kept beside the project in this browser and is no part of it.
 */

/** The width it is kept in: enough for the large card on a screen of ordinary density. */
const WIDTH = 720;
/** How long a scene has to be left alone before its picture is taken (ms): the first one, and those after it. */
const FIRST = 900;
const AGAIN = 4000;

/** A copy of a part of a canvas that was drawn just now, no wider than a cover is kept. Whole pixels stay whole pixels. */
export function cut(from: HTMLCanvasElement, box: { x: number; y: number; w: number; h: number }): HTMLCanvasElement {
  const out = document.createElement('canvas');
  const scale = Math.min(1, WIDTH / box.w);
  out.width = Math.max(1, Math.round(box.w * scale));
  out.height = Math.max(1, Math.round(box.h * scale));
  const ctx = out.getContext('2d');
  if (ctx) ctx.imageSmoothingEnabled = scale < 1;
  ctx?.drawImage(from, box.x, box.y, box.w, box.h, 0, 0, out.width, out.height);
  return out;
}

export class CoverTaker {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private taken = false;
  private readonly take: () => HTMLCanvasElement | undefined;
  private readonly keep: ((picture: Promise<Blob | null>) => void) | undefined;

  /** `take` makes the picture, or nothing while the scene is busy with something; `keep` is given it as a file. */
  constructor(take: () => HTMLCanvasElement | undefined, keep: ((picture: Promise<Blob | null>) => void) | undefined) {
    this.take = take;
    this.keep = keep;
  }

  /** The scene looks different now. */
  changed(): void {
    if (!this.keep) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.now(), this.taken ? AGAIN : FIRST);
  }

  private now(): void {
    this.timer = undefined;
    const canvas = this.take();
    if (!canvas) {
      this.changed();
      return;
    }
    this.taken = true;
    this.keep?.(new Promise((ok) => canvas.toBlob(ok, 'image/webp', 0.9)));
  }

  /** The scene view goes away: a picture that was still to be taken is taken now. */
  dispose(): void {
    const due = this.timer !== undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!due) return;
    const canvas = this.take();
    if (canvas) this.keep?.(new Promise((ok) => canvas.toBlob(ok, 'image/webp', 0.9)));
  }
}
