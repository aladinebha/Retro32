/**
 * The sounds of a project, ready to be played: made from their recipes (`synth.ts`) or decoded from their files, one after the other and in small
 * portions, so that the picture does not stand still meanwhile. Sounds that were not used for a while are forgotten when together they take more
 * memory than they may, and are made again when somebody wants them.
 */
import { loops, type SoundAsset } from '@retro32/protocol/sound';
import type { AssetEntry } from './project.ts';
import { soundFileInfo } from './sound-file.ts';
import { renderRecipe, SOUND_RATE } from './synth.ts';

/** Bytes that all ready sounds may take together. One that is larger alone is kept while it is the last one used. */
export const SOUND_MEMORY = 64 * 1024 * 1024;
/** Milliseconds of work before the page gets its turn. */
const PORTION_MS = 5;

export interface SoundBankOptions {
  /** Reads a sound file of the project. */
  read(source: string): Promise<ArrayBuffer>;
  /** A sound that cannot be played, told once. */
  onProblem?(message: string): void;
  memory?: number;
}

const isSound = (a: AssetEntry | undefined): a is AssetEntry & SoundAsset => a?.kind === 'sound';

/** The other side of the page's event loop: no `setTimeout`, which waits longer and longer when it is called again and again. */
function turn(): Promise<void> {
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(0);
  });
}

export class SoundBank {
  private readonly context: BaseAudioContext;
  private readonly assets: readonly AssetEntry[];
  private readonly opts: SoundBankOptions;
  /** Ready sounds by their number, the one that was used last at the end. */
  private readonly ready = new Map<number, AudioBuffer>();
  private readonly broken = new Set<number>();
  /** Numbers to make, the next one first. What was asked for comes before what only may be needed. */
  private wanted: number[] = [];
  private maybe: number[] = [];
  private working = false;
  private closed = false;
  private waiting = new Map<number, ((buffer: AudioBuffer | undefined) => void)[]>();
  /** Called when a sound that somebody asked for is ready. */
  onReady: (() => void) | undefined;

  constructor(context: BaseAudioContext, assets: readonly AssetEntry[], opts: SoundBankOptions) {
    this.context = context;
    this.assets = assets;
    this.opts = opts;
  }

  /** The asset of a sound, by its number: its position in the project's assets plus one. */
  asset(sound: number): (AssetEntry & SoundAsset) | undefined {
    const a = this.assets[sound - 1];
    return isSound(a) ? a : undefined;
  }

  /** Bytes of all ready sounds. */
  get bytes(): number {
    let sum = 0;
    for (const b of this.ready.values()) sum += b.length * b.numberOfChannels * 4;
    return sum;
  }

  /** How many sounds are ready. */
  get size(): number {
    return this.ready.size;
  }

  /** The sound if it is ready. If not, it is the next one to be made. */
  get(sound: number): AudioBuffer | undefined {
    const buffer = this.ready.get(sound);
    if (buffer) {
      this.ready.delete(sound);
      this.ready.set(sound, buffer);
    } else if (this.asset(sound) && !this.broken.has(sound) && !this.wanted.includes(sound)) {
      this.wanted.push(sound);
      void this.work();
    }
    return buffer;
  }

  /** The sound as soon as it is ready; nothing when it cannot be played. */
  load(sound: number): Promise<AudioBuffer | undefined> {
    const buffer = this.get(sound);
    if (buffer || !this.asset(sound) || this.broken.has(sound) || this.closed) return Promise.resolve(buffer);
    return new Promise((done) => {
      this.waiting.set(sound, [...(this.waiting.get(sound) ?? []), done]);
    });
  }

  /** Makes the sounds of the project before they are needed, those named in `first` before the others and music last, until the memory is full. */
  prepare(first: readonly string[] = []): void {
    const rank = (a: AssetEntry & SoundAsset): number => {
      const named = first.indexOf(a.id);
      if (named >= 0) return named - first.length;
      return loops(a) || a.tune ? 1 : 0;
    };
    this.maybe = this.assets
      .flatMap((a, i) => (isSound(a) && !this.ready.has(i + 1) ? [{ sound: i + 1, rank: rank(a) }] : []))
      .sort((a, b) => a.rank - b.rank || a.sound - b.sound)
      .map((s) => s.sound);
    void this.work();
  }

  /** Stops the work and forgets everything. */
  close(): void {
    this.closed = true;
    this.wanted = [];
    this.maybe = [];
    this.ready.clear();
    for (const [sound] of this.waiting) this.answer(sound, undefined);
  }

  private answer(sound: number, buffer: AudioBuffer | undefined): void {
    const waiting = this.waiting.get(sound) ?? [];
    this.waiting.delete(sound);
    for (const done of waiting) done(buffer);
  }

  private async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    const memory = this.opts.memory ?? SOUND_MEMORY;
    while (!this.closed) {
      const asked = this.wanted.length > 0;
      const sound = asked ? this.wanted.shift() : this.maybe.shift();
      if (sound === undefined) break;
      const asset = this.asset(sound);
      if (!asset || this.ready.has(sound) || this.broken.has(sound)) continue;
      if (!asked && this.bytes >= memory / 2) {
        this.maybe = [];
        continue;
      }
      try {
        const buffer = await this.make(asset);
        if (this.closed) break;
        this.ready.set(sound, buffer);
        for (const [old] of this.ready) {
          if (this.bytes <= memory || old === sound) break;
          this.ready.delete(old);
        }
        this.answer(sound, buffer);
        // It may have been asked for while it was made without being asked.
        const awaited = this.wanted.indexOf(sound);
        if (awaited >= 0) this.wanted.splice(awaited, 1);
        if (asked || awaited >= 0) this.onReady?.();
      } catch (e) {
        this.broken.add(sound);
        this.opts.onProblem?.(`the sound "${asset.id}" cannot be played: ${e instanceof Error ? e.message : String(e)}`);
        this.answer(sound, undefined);
      }
    }
    this.working = false;
  }

  private async make(a: AssetEntry & SoundAsset): Promise<AudioBuffer> {
    if (!a.tone && !a.tune) {
      const file = await this.opts.read(a.source);
      // Looked at first: a small file can unpack to more than the page has room for.
      soundFileInfo(new Uint8Array(file));
      return await this.context.decodeAudioData(file);
    }
    const work = renderRecipe(a, loops(a));
    let since = performance.now();
    for (;;) {
      const r = work.next();
      if (r.done) {
        const buffer = this.context.createBuffer(r.value.length, r.value[0]?.length ?? 1, SOUND_RATE);
        r.value.forEach((samples, i) => void buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, i));
        return buffer;
      }
      if (performance.now() - since > PORTION_MS) {
        await turn();
        if (this.closed) throw new Error('the game was closed');
        since = performance.now();
      }
    }
  }
}
