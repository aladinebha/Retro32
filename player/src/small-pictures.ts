/**
 * Smaller pictures for a published game (ADR 0065). The project keeps its pictures as PNG, exactly as they were brought in. When the game is published, the
 * large surfaces of its models, which are mostly painted or photographed, are packed as WebP, which every browser can read by itself. Pictures with
 * few colours and all sheets of sprites stay as they are: there every pixel is meant.
 *
 * A canvas loses the colours of pixels that cannot be seen, and the edges of leaves need them. So a picture that can be seen through is packed as two: its colours
 * above, and how solid they are, in grey, below.
 */
import type { ImageData8 } from '@retro32/renderer/resources';
import { decodePng } from '@retro32/runtime';
import type { SmallPicture } from './info.ts';

/** Packs a picture without transparency as WebP, or gives nothing when it cannot be done here. */
export type PackPicture = (picture: ImageData8) => Promise<Uint8Array | undefined>;

export const QUALITY = 0.9;
/** Pixels from which on it is worth it. */
const LARGE = 65_536;
/** Up to so many colours a picture is taken to be drawn pixel by pixel. */
const FEW_COLOURS = 256;
/** What is saved has to be more than this part of the file. */
const WORTH = 0.3;
/** WebP looks at squares of this many pixels, and the two halves may not share one. */
const SQUARE = 16;

export const smallPath = (source: string): string => source.replace(/\.png$/, '.webp');
const maskFrom = (height: number): number => Math.ceil(height / SQUARE) * SQUARE;

/** What is to be packed for a picture: itself, or with how solid it is below. Nothing when it is to stay exact. */
export function toPack({ width, height, data }: ImageData8): { picture: ImageData8; masked: boolean } | undefined {
  if (width * height < LARGE) return undefined;
  const pixels = new Uint32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  const colours = new Set<number>();
  for (let i = 0; i < pixels.length && colours.size <= FEW_COLOURS; i++) colours.add(pixels[i] as number);
  if (colours.size <= FEW_COLOURS) return undefined;
  const masked = data.some((v, i) => (i & 3) === 3 && v !== 255);
  if (!masked) return { picture: { width, height, data }, masked };
  const row = width * 4;
  const below = maskFrom(height);
  const out = new Uint8Array(row * (below + height));
  out.set(data);
  for (let y = height; y < below; y++) out.copyWithin(y * row, (height - 1) * row, height * row);
  for (let i = 3; i < height * row; i += 4) {
    const to = below * row + i;
    out.fill(data[i] as number, to - 3, to);
  }
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return { picture: { width, height: below + height, data: out }, masked };
}

/** The picture again, from what was packed. Throws when it is another one than was announced. */
export function fromPacked({ width: wide, height: high, data }: ImageData8, [width, height, masked]: SmallPicture): ImageData8 {
  const below = maskFrom(height);
  if (wide !== width || high !== (masked ? below + height : height)) throw new Error('it is not the picture that belongs here');
  if (!masked) return { width, height, data };
  const row = width * 4;
  const out = data.slice(0, height * row);
  for (let i = 0; i < out.length; i += 4) {
    const solid = data[below * row + i + 1] as number;
    // Packing blurs a little: what was nothing, or solid, is so again.
    out[i + 3] = solid < 8 ? 0 : solid > 247 ? 255 : solid;
  }
  return { width, height, data: out };
}

/** Packed once for each file, also when the game is published again with another title picture. */
const done = new WeakMap<Uint8Array, Promise<{ bytes: Uint8Array; small: SmallPicture } | undefined>>();

async function packOne(bytes: Uint8Array, pack: PackPicture): Promise<{ bytes: Uint8Array; small: SmallPicture } | undefined> {
  const { width, height, data } = decodePng(bytes);
  const what = toPack({ width, height, data });
  const packed = what && (await pack(what.picture));
  if (!packed || packed.length > bytes.length * (1 - WORTH)) return undefined;
  return { bytes: packed, small: [width, height, what.masked ? 1 : 0] };
}

/** Packs those of the pictures that can be packed. Gives all files by the path that they have now, and what is to be known of the packed ones. */
export async function packPictures(files: ReadonlyMap<string, Uint8Array>, sources: ReadonlySet<string>, pack: PackPicture) {
  const out = new Map<string, Uint8Array>();
  const small: Record<string, SmallPicture> = {};
  for (const [source, bytes] of files) {
    let packed: Awaited<ReturnType<typeof packOne>>;
    if (sources.has(source)) {
      let work = done.get(bytes);
      if (!work) {
        work = packOne(bytes, pack);
        done.set(bytes, work);
        work.catch(() => done.delete(bytes));
      }
      packed = await work;
    }
    if (packed) small[source] = packed.small;
    out.set(packed ? smallPath(source) : source, packed?.bytes ?? bytes);
  }
  return { files: out, small };
}

// -- In a browser ---------------------------------------------------------------------------------------------------------------

/** Packs with the browser. Safari cannot write WebP, and gives a PNG instead. */
export const packInBrowser: PackPicture = async ({ width, height, data }) => {
  const canvas = new OffscreenCanvas(width, height);
  const pen = canvas.getContext('2d');
  if (!pen) return undefined;
  pen.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: QUALITY });
  return blob.type === 'image/webp' ? new Uint8Array(await blob.arrayBuffer()) : undefined;
};

/** Unpacks with the browser, which does the most of it beside the page. */
export async function unpackInBrowser(bytes: Uint8Array, small: SmallPicture): Promise<ImageData8> {
  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/webp' }), { colorSpaceConversion: 'none' });
  const { width, height } = bitmap;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  if (!pen) throw new Error('the browser gives no place to unpack it');
  pen.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data } = pen.getImageData(0, 0, width, height);
  // Safari keeps the memory of a canvas for a while unless it is made small.
  canvas.width = 0;
  return fromPacked({ width, height, data: new Uint8Array(data.buffer) }, small);
}
