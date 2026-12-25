/**
 * Where the page of a published game gets its files from: from beside it on a website, or from inside itself, when the game is one single file
 * that somebody opens with a double-click. (A page that was opened from a folder may not read other files, so that one has everything in it.)
 */
import { bytesOfBase64 } from '@retro32/runtime/base64';

type Bytes = Uint8Array<ArrayBuffer>;

/**
 * `missing`: the website does not have the file. `connection`: it did not come. `damaged`: something else came, or a part of it.
 */
export type Trouble = 'missing' | 'connection' | 'damaged';

export class FileTrouble extends Error {
  override name = 'FileTrouble';
  readonly trouble: Trouble;
  readonly path: string;
  constructor(trouble: Trouble, path: string, message: string) {
    super(message);
    this.trouble = trouble;
    this.path = path;
  }
}

export interface GameFiles {
  /** A whole file. `came` is told how many bytes of it have come, and a negative number when they have to come again. */
  read(path: string, came?: (bytes: number) => void): Promise<Bytes>;
  /** Gives a file away in parts while it comes. */
  pour(path: string, part: (bytes: Uint8Array) => void, signal?: AbortSignal): Promise<void>;
}

/** Pauses before a file that did not come is asked for again (ms). */
const AGAIN = [1000, 3000, 9000];

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The files beside the page. Every address is relative, so the game runs from any folder. */
export class FilesBeside implements GameFiles {
  private readonly base: string;
  private readonly build: string;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(base: string, build: string, wait = (ms: number) => new Promise<void>((ok) => void setTimeout(ok, ms))) {
    this.base = base;
    this.build = build;
    this.wait = wait;
  }

  async read(path: string, came?: (bytes: number) => void): Promise<Bytes> {
    for (let i = 0; ; i++) {
      let got = 0;
      const parts: Uint8Array[] = [];
      try {
        await this.pour(path, (part) => {
          parts.push(part);
          got += part.length;
          came?.(part.length);
        });
        const whole = new Uint8Array(got);
        let at = 0;
        for (const part of parts) {
          whole.set(part, at);
          at += part.length;
        }
        return whole;
      } catch (e) {
        came?.(-got);
        const pause = AGAIN[i];
        if (!(e instanceof FileTrouble) || e.trouble !== 'connection' || pause === undefined) throw e;
        await this.wait(pause);
      }
    }
  }

  async pour(path: string, part: (bytes: Uint8Array) => void, signal?: AbortSignal): Promise<void> {
    const res = await this.ask(path, signal);
    const reader = res.body?.getReader();
    if (!reader) return part(new Uint8Array(await res.arrayBuffer()));
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        part(value);
      }
    } catch (e) {
      throw signal?.aborted ? e : new FileTrouble('connection', path, messageOf(e));
    }
  }

  private async ask(path: string, signal?: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(new URL(`${path}?v=${this.build}`, this.base), signal ? { signal } : {});
    } catch (e) {
      throw signal?.aborted ? e : new FileTrouble('connection', path, messageOf(e));
    }
    if (res.ok) return res;
    // A website that is busy may have it in a moment; one that says "not found" does not have it.
    throw new FileTrouble(res.status >= 500 || res.status === 429 ? 'connection' : 'missing', path, `the website answered ${res.status}`);
  }
}

/** The files inside the page: each is the text of a `<script type="text/plain" data-file="...">`, in Base64. */
export class FilesInside implements GameFiles {
  private readonly page: ParentNode;

  constructor(page: ParentNode) {
    this.page = page;
  }

  async read(path: string, came?: (bytes: number) => void): Promise<Bytes> {
    const place = [...this.page.querySelectorAll<HTMLElement>('script[data-file]')].find((e) => e.dataset.file === path);
    if (!place) throw new FileTrouble('missing', path, 'it is not in this file');
    const bytes = bytesOfBase64(place.textContent ?? '');
    if (!bytes) throw new FileTrouble('damaged', path, 'a part of it is missing');
    came?.(bytes.length);
    return bytes as Bytes;
  }

  async pour(path: string, part: (bytes: Uint8Array) => void): Promise<void> {
    part(await this.read(path));
  }
}
