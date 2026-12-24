/** Presentation math: where a low-resolution pass lands on the output canvas. */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PresentLayout extends Rect {
  /** Vertical scale factor (output pixels per virtual pixel). */
  scale: number;
  /** True when the vertical scale is a whole number. */
  integer: boolean;
}

/**
 * Largest rectangle with the requested display aspect that fits the output.
 * Vertical scaling is an integer whenever the output is at least as tall (and
 * wide) as one virtual-resolution frame; horizontal scaling then follows the
 * display aspect, which is how non-square-pixel presentation (for example
 * 320x224 shown at 4:3) is represented without changing the internal grid.
 * `aspect` of `[0, 0]` means square pixels. With `fit`, the picture is as large
 * as the output allows and its pixels are not all the same size: a phone is
 * often two and a half pictures wide, and half a picture is a lot there.
 */
export function presentLayout(outW: number, outH: number, vw: number, vh: number, aspect: readonly [number, number], fit = false): PresentLayout {
  const a = aspect[0] > 0 && aspect[1] > 0 ? aspect[0] / aspect[1] : vw / vh;
  // 780 / (341 * (390 / 341)) is a little less than 2: without the last bit a picture that fits twice would be shown once.
  const maxScale = Math.min(outH / vh, outW / (vh * a)) + 1e-9;
  const integer = maxScale >= 1 && !fit;
  const scale = integer ? Math.floor(maxScale) : maxScale - 1e-9;
  const height = Math.round(vh * scale);
  const width = Math.round(vh * scale * a);
  return { x: Math.floor((outW - width) / 2), y: Math.floor((outH - height) / 2), width, height, scale, integer };
}
