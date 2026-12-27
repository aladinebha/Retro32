import type { ImageData8 } from './resources.ts';

/**
 * How often a texture that is seen aslant is looked at for one pixel. With one look, a street that runs away from the camera takes the
 * small copy that is right for its short side, and turns to mud a few steps ahead.
 */
export const ASLANT_SAMPLES = 4;

/**
 * The picture in half its size, a quarter, and so on down to one pixel, for textures that are seen from far away. Made here and not by the
 * graphics card, so that both backends show the same. A pixel that nobody sees has no say in the colour of the smaller one.
 */
export function smallerOnes(image: ImageData8): ImageData8[] {
  const out: ImageData8[] = [];
  let from = image;
  while (from.width > 1 || from.height > 1) {
    const width = Math.max(1, from.width >> 1);
    const height = Math.max(1, from.height >> 1);
    const data = new Uint8Array(width * height * 4);
    const src = from.data;
    for (let y = 0; y < height; y++) {
      const y0 = y * 2 * from.width;
      const y1 = Math.min(y * 2 + 1, from.height - 1) * from.width;
      for (let x = 0; x < width; x++) {
        const x0 = x * 2;
        const x1 = Math.min(x0 + 1, from.width - 1);
        const four = [(y0 + x0) * 4, (y0 + x1) * 4, (y1 + x0) * 4, (y1 + x1) * 4];
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        for (const p of four) {
          const w = src[p + 3]!;
          r += src[p]! * w;
          g += src[p + 1]! * w;
          b += src[p + 2]! * w;
          a += w;
        }
        const o = (y * width + x) * 4;
        data[o] = a ? Math.round(r / a) : 0;
        data[o + 1] = a ? Math.round(g / a) : 0;
        data[o + 2] = a ? Math.round(b / a) : 0;
        data[o + 3] = Math.round(a / 4);
      }
    }
    from = { width, height, data };
    out.push(from);
  }
  return out;
}
