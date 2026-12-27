/** Packs pictures as WebP with Chrome, for the command line: Node cannot do it, and in the editor the browser is there already. */
import { QUALITY } from '@retro32/player/small-pictures';
import { encodePng, type ImageData8 } from '@retro32/runtime';
import puppeteer from 'puppeteer-core';
import { chromePath } from '../chrome.ts';

export interface PictureChrome {
  pack(picture: ImageData8): Promise<Uint8Array | undefined>;
  close(): Promise<void>;
}

/** Starts Chrome with an empty page, which sees nothing but the pixels that it gets. */
export async function pictureChrome(): Promise<PictureChrome> {
  const browser = await puppeteer.launch({
    executablePath: chromePath(),
    headless: true,
    pipe: true,
    args: ['--disable-gpu', '--disable-background-networking', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])],
  });
  const page = await browser.newPage();
  return {
    async pack(picture) {
      const png = Buffer.from(encodePng(picture)).toString('base64');
      const packed = await page.evaluate(
        async (data: string, quality: number) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          canvas.getContext('2d')?.drawImage(image, 0, 0);
          return canvas.toDataURL('image/webp', quality);
        },
        png,
        QUALITY,
      );
      const start = 'data:image/webp;base64,';
      return packed.startsWith(start) ? new Uint8Array(Buffer.from(packed.slice(start.length), 'base64')) : undefined;
    },
    close: () => browser.close(),
  };
}
