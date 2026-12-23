/**
 * Reading a picture file that a person chose, dropped or pasted. A PNG file is read by the engine's own reader, so that its pixels arrive exactly as they
 * are; other kinds (JPEG, WebP, GIF, BMP…) are read by the browser and become a PNG picture. Nothing leaves the computer.
 */
import type { ImageData8 } from '@retro32/renderer/resources';
import { decodePng, isPng, PICTURE_LIMITS, PngError } from '@retro32/runtime';
import { formatBytes } from './format.ts';

export interface ReadPicture {
  /** The name of the file. */
  file: string;
  picture: ImageData8;
  /** The PNG file itself, when it can go into the project as it is. */
  bytes?: Uint8Array;
  /** The size it had, when it was too large and had to be made smaller. */
  was?: readonly [number, number];
  /** Whether the pixels went through a browser's reader of photographs, where one colour can become several that are close. */
  lossy: boolean;
}

/** What is read at all: more than a project can hold, because the picture can be made smaller first. */
const READ_LIMITS = { side: 4096, bytes: 40 * 1024 * 1024 } as const;

/** Whether a dropped or pasted file may be a picture. */
export const mayBePicture = (f: { type: string; name: string }): boolean => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name);

export async function readPictureFile(file: File): Promise<ReadPicture> {
  if (file.size > READ_LIMITS.bytes)
    throw new Error(`${file.name} is ${formatBytes(file.size)}, and the editor reads pictures up to ${formatBytes(READ_LIMITS.bytes)}.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length === 0) throw new Error(`${file.name} is empty.`);
  if (!isPng(bytes)) return byBrowser(file);
  try {
    return { file: file.name, picture: decodePng(bytes, READ_LIMITS), lossy: false, ...(bytes.length <= PICTURE_LIMITS.bytes ? { bytes } : {}) };
  } catch (e) {
    if (e instanceof PngError) throw new Error(`${file.name}: ${e.message}`);
    throw e;
  }
}

async function byBrowser(file: File): Promise<ReadPicture> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`${file.name} is not a picture this browser can read. PNG is the best kind for pixel art; JPEG, WebP and GIF work too.`);
  }
  try {
    const by = Math.min(1, PICTURE_LIMITS.side / Math.max(bitmap.width, bitmap.height));
    const [width, height] = [Math.max(1, Math.round(bitmap.width * by)), Math.max(1, Math.round(bitmap.height * by))];
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('This browser gave no canvas to read the picture with. Close other tabs and try again.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    const data = new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer);
    return {
      file: file.name,
      picture: { width, height, data },
      lossy: !/png|gif|bmp/.test(file.type),
      ...(by < 1 ? { was: [bitmap.width, bitmap.height] as const } : {}),
    };
  } finally {
    bitmap.close();
  }
}
