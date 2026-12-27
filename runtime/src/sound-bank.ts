/**
 * The sounds of a project, ready to be played: made from their recipes (`synth.ts`) or decoded from their files, one after the other and in small
 * portions, so that the picture does not stand still meanwhile. Long files are played in pieces while they load (`long-sound.ts`). Sounds that were not
 * used for a while are forgotten when together they take more memory than they may, and are made again when somebody wants them.
 */
import { loops, type SoundAsset } from '@retro32/protocol/sound';
import { LONG_ROUND, LONG_SOUND, LongSound } from './long-sound.ts';
import { inPortions } from './portions.ts';
import type { AssetEntry } from './project.ts';
import { soundFileInfo } from './sound-file.ts';
import type { SpokenLines } from './spoken-lines.ts';
import { renderRecipe, SOUND_RATE } from './synth.ts';

/** Bytes that all ready sounds may take together. One that is larger alone is kept while it is the last one used, and what plays in pieces is always kept. */
export const SOUND_MEMORY = 64 * 1024 * 1024;

export interface SoundBankOptions {
  /** Reads a sound file of the project. A long one is played while it comes if `part` gets what has arrived; then nothing has to be given back. */
  read(source: string, part?: (bytes: Uint8Array) => void, signal?: AbortSignal): Promise<ArrayBuffer | undefined>;
  /** A sound that cannot be played, told once. */
  onProblem?(message: string): void;
  memory?: number;
  /** The recorded lines of the story: they are read shortly before they are heard, and not all of them ahead of time. */
  lines?: SpokenLines;
}

const isSound = (a: AssetEntry | undefined): a is AssetEntry & SoundAsset => a?.kind === 'sound';
const isLong = (a: SoundAsset): boolean => (a.seconds ?? 0) >= LONG_SOUND && (a.seconds ?? 0) - (a.loopFrom ?? 0) >= LONG_ROUND;

export class SoundBank {
  private readonly context: BaseAudioContext;
  private readonly assets: readonly AssetEntry[];
  private readonly opts: SoundBankOptions;
  /** Ready sounds by their number, the one that was used last at the end. */
  private readonly ready = new Map<number, AudioBuffer>();
  private readonly longs = new Map<number, LongSound>();
  /** Long sounds that this browser cannot play in pieces, and why. */
  private readonly inOne = new Map<number, string>();
  private readonly broken = new Set<number>();
  /** Numbers to make, the next one first. What was asked for comes before what only may be needed. */
  private wanted: number[] = [];
  private maybe: number[] = [];
  /** Recorded lines that are heard next if the story goes on. */
  private next: number[] = [];
  /** Those that the scene names. */
  private named = new Set<number>();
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

  /** Bytes of all ready sounds, and of the files of the long ones. */
  get bytes(): number {
    let sum = 0;
    for (const b of this.ready.values()) sum += b.length * b.numberOfChannels * 4;
    for (const s of this.longs.values()) sum += s.bytes;
    return sum;
  }

  /** How many sounds are ready. */
  get size(): number {
    return this.ready.size + [...this.longs.values()].filter((s) => s.ready).length;
  }

  /** A long sound, which is played in pieces; nothing for all others. Its file is read from now on. */
  long(sound: number): LongSound | undefined {
    const asset = this.asset(sound);
    if (!asset || !isLong(asset) || this.closed || this.inOne.has(sound)) return undefined;
    let long = this.longs.get(sound);
    if (long) this.longs.delete(sound);
    else
      long = new LongSound(this.context, (part, signal) => this.opts.read(asset.source, part, signal), {
        onGrow: () => this.makeRoom(),
        onReady: () => this.onReady?.(),
        onFail: (e) => {
          // As a whole it may still work, and if not, that says what is wrong.
          this.inOne.set(sound, e.message);
          this.longs.delete(sound);
          this.onReady?.();
        },
      });
    this.longs.set(sound, long);
    return long;
  }

  /** The sound if it is ready. If not, it is the next one to be made. */
  get(sound: number): AudioBuffer | undefined {
    this.expect(this.asset(sound));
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

  /** Gets what may be said after a line ready. */
  private expect(line: AssetEntry | undefined): void {
    const names = line && this.opts.lines?.after(line.id);
    if (!names || names.length === 0) return;
    const next = names.map((id) => this.assets.findIndex((a) => a.id === id) + 1).filter((s) => s > 0 && !this.ready.has(s) && !this.broken.has(s));
    if (next.length === 0 || next.every((s, i) => s === this.next[i])) return;
    this.next = next;
    void this.work();
  }

  /** The sound as soon as it is ready; nothing when it cannot be played. */
  load(sound: number): Promise<AudioBuffer | undefined> {
    const buffer = this.get(sound);
    if (buffer || !this.asset(sound) || this.broken.has(sound) || this.closed) return Promise.resolve(buffer);
    return new Promise((done) => {
      this.waiting.set(sound, [...(this.waiting.get(sound) ?? []), done]);
    });
  }

  /**
   * Makes the sounds of the project before they are needed, those named in `first` before the others and music last, until half of the memory is full.
   * `soon` has the names of all others, the ones that are needed next first; what is furthest away in it is forgotten when there is no room. A long
   * loop that is not named has time: it is heard soon after somebody wants it, and most people would never hear all the music of a game. Of the lines
   * of a story, only those that a dialogue begins with are among them, and no recording that nothing in the game names: it belongs to another language.
   */
  prepare(first: readonly string[] = [], soon: readonly string[] = []): void {
    const places = new Map(soon.map((id, i) => [id, i]));
    const rank = (a: AssetEntry & SoundAsset): number => {
      const named = first.indexOf(a.id);
      if (named >= 0) return named - first.length;
      return loops(a) || a.tune ? 1 : 0;
    };
    const every = this.assets
      .flatMap((a, i) => (isSound(a) ? [{ sound: i + 1, rank: rank(a), place: places.get(a.id) ?? soon.length, long: isLong(a) }] : []))
      .sort((a, b) => a.rank - b.rank || a.place - b.place || a.sound - b.sound);
    if (soon.length > 0) this.forget(every.filter((s) => s.rank >= 0).map((s) => s.sound));
    this.named = new Set(every.filter((s) => s.rank < 0).map((s) => s.sound));
    const { lines } = this.opts;
    const later = ({ id, group }: AssetEntry & SoundAsset): boolean =>
      lines !== undefined && group === 'voice' && (!places.has(id) || (lines.has(id) && !lines.openings.has(id)));
    const all = every.filter((s) => !this.ready.has(s.sound) && !later(this.asset(s.sound) as AssetEntry & SoundAsset));
    this.maybe = all.filter((s) => !s.long).map((s) => s.sound);
    void this.work();
    const long = all.filter((s) => s.long && s.rank < 1);
    for (const s of long) if (s.rank < 0) this.long(s.sound)?.piece(0);
    void this.readAhead(long.map((s) => s.sound));
  }

  /** Makes half of the memory free again: the last ones of `sounds` go first, and what plays stays. */
  private forget(sounds: readonly number[]): void {
    for (const sound of [...sounds].reverse()) {
      if (this.bytes < this.memory / 2) return;
      const long = this.longs.get(sound);
      if (long?.voices.size === 0) {
        long.close();
        this.longs.delete(sound);
      }
      this.ready.delete(sound);
    }
  }

  /** Reads long sounds that end by themselves one after the other, so that they can begin the moment that they belong to. */
  private async readAhead(sounds: readonly number[]): Promise<void> {
    for (const sound of sounds) {
      if (this.closed || this.bytes >= this.memory / 2) break;
      const long = this.long(sound);
      long?.piece(0);
      await long?.loaded;
    }
  }

  /** Stops the work and forgets everything. */
  close(): void {
    this.closed = true;
    this.wanted = [];
    this.maybe = [];
    this.next = [];
    this.ready.clear();
    for (const s of this.longs.values()) s.close();
    this.longs.clear();
    for (const [sound] of this.waiting) this.answer(sound, undefined);
  }

  private get memory(): number {
    return this.opts.memory ?? SOUND_MEMORY;
  }

  /** Forgets what was used longest ago until everything fits: first long sounds that nobody plays, then the others, but not `newest`. */
  private makeRoom(newest?: number): void {
    const [last] = [...this.longs.keys()].slice(-1);
    for (const [sound, long] of this.longs) {
      if (this.bytes <= this.memory) return;
      if (sound === last || long.voices.size > 0) continue;
      long.close();
      this.longs.delete(sound);
    }
    for (const [sound] of this.ready) {
      if (this.bytes <= this.memory || sound === newest) break;
      this.ready.delete(sound);
    }
  }

  private answer(sound: number, buffer: AudioBuffer | undefined): void {
    const waiting = this.waiting.get(sound) ?? [];
    this.waiting.delete(sound);
    for (const done of waiting) done(buffer);
  }

  private async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    while (!this.closed) {
      const asked = this.wanted.length > 0;
      const near = !asked && this.next.length > 0;
      const sound = this.wanted.shift() ?? this.next.shift() ?? this.maybe.shift();
      if (sound === undefined) break;
      const asset = this.asset(sound);
      if (!asset || this.ready.has(sound) || this.broken.has(sound)) continue;
      if (!asked && !near && this.bytes >= this.memory / 2) {
        this.maybe = [];
        continue;
      }
      try {
        const buffer = await this.make(asset);
        if (this.closed) break;
        this.ready.set(sound, buffer);
        // What nobody needs yet takes no other's place.
        if (!asked && !near && !this.named.has(sound) && !this.wanted.includes(sound) && this.bytes > this.memory) this.ready.delete(sound);
        this.makeRoom(sound);
        const why = this.inOne.get(sound);
        if (why) this.opts.onProblem?.(`the sound "${asset.id}" is played as a whole, which takes more memory: ${why}`);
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
      if (!file) throw new Error('there is no file');
      // Looked at first: a small file can unpack to more than the page has room for.
      soundFileInfo(new Uint8Array(file));
      return await this.context.decodeAudioData(file);
    }
    const channels = await inPortions(renderRecipe(a, loops(a)), () => !this.closed);
    const buffer = this.context.createBuffer(channels.length, channels[0]?.length ?? 1, SOUND_RATE);
    channels.forEach((samples, i) => void buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, i));
    return buffer;
  }
}
