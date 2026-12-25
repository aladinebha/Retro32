/**
 * Long sounds, above all the music of a game. A song of three minutes takes 46 MB when it is unpacked as a whole, and nothing of it could be heard
 * before its last byte has arrived. So it is unpacked in pieces of a few seconds, each a moment before it is needed, while the rest of the file is still
 * on its way (ADR 0043). Where two pieces meet, both hold the same music: one gets softer while the other one gets louder.
 *
 *   [ piece 0 \
 *             \ piece 1 =====\
 *                            \ piece 2 ============\
 */
import { FORMAT_BYTES, partsOf, type SoundParts } from './sound-parts.ts';
import { type Start, type Voice, wrap } from './sound-voice.ts';

/** Seconds from which a sound file is played in pieces. A shorter one takes 5 MB at most as a whole. */
export const LONG_SOUND = 20;
/** Seconds that a round of a loop has at least when it is played in pieces. */
export const LONG_ROUND = 2;
/** Where the first pieces begin: they are short, so that the music is heard soon. */
const FIRST = [0, 1.5, 4.5];
/** Seconds of every other piece. */
const PIECE = 6;
/** Seconds in which one piece goes over into the next one. */
const SEAM = 0.01;
/** Seconds that are made ready before they are heard, and in how many pieces at most. */
const AHEAD = 8;
const MOST = 4;
/** Pieces that are kept for every voice, besides the first one of the sound. */
const KEPT = 3;
/** Seconds between a decision and what is heard of it: a sound that is to begin at once begins a little too late, and then the next piece would not fit. */
export const SOON = 0.03;

/** Seconds of the clock for that. Played faster, a piece has less time to spare behind its end. */
const seamOf = (pitch: number): number => SEAM / Math.max(1, pitch);
/** The first whole sample at a time or after it. */
const sample = (time: number, rate: number): number => Math.ceil(time * rate - 1e-3);
const beginOf = (k: number): number => FIRST[k] ?? 4.5 + (k - 2) * PIECE;
const pieceAt = (seconds: number): number => (seconds < 1.5 ? 0 : seconds < 4.5 ? 1 : 2 + Math.floor((seconds - 4.5) / PIECE));

/** Reads a file and gives away what has arrived, part by part, or everything at the end. */
export type ReadSound = (part: (bytes: Uint8Array) => void, signal: AbortSignal) => Promise<ArrayBuffer | undefined>;

export interface LongSoundEvents {
  /** It takes more memory than before. */
  onGrow(): void;
  /** Something is ready that somebody waits for. */
  onReady(): void;
  /** It cannot be read, or this browser cannot unpack a part of such a file. It is closed then. */
  onFail(error: Error): void;
}

interface Piece {
  buffer: AudioBuffer;
  /** The place of its first sample in the sound, in samples of the context. */
  first: number;
}

/** The file of a long sound and the pieces of it that are unpacked. */
export class LongSound {
  /** Who plays it now. */
  readonly voices = new Set<LongVoice>();
  /** Done when the whole file is here, or when nothing more comes. */
  readonly loaded: Promise<void>;
  private readonly context: BaseAudioContext;
  private readonly events: LongSoundEvents;
  private readonly abort = new AbortController();
  private file = new Uint8Array(0);
  private length = 0;
  private parts: SoundParts | undefined;
  private complete = false;
  private over = false;
  /** The one that was used last is at the end. */
  private readonly pieces = new Map<number, Piece>();
  private readonly wanted = new Set<number>();
  private readonly working = new Set<number>();

  constructor(context: BaseAudioContext, read: ReadSound, events: LongSoundEvents) {
    this.context = context;
    this.events = events;
    this.loaded = this.load(read);
  }

  /** Bytes of the file and of what is unpacked. */
  get bytes(): number {
    let sum = this.file.length;
    for (const { buffer } of this.pieces.values()) sum += buffer.length * buffer.numberOfChannels * 4;
    return sum;
  }

  /** Something of it can be heard at once. */
  get ready(): boolean {
    return this.pieces.size > 0;
  }

  /** A piece is on its way. */
  get unpacking(): boolean {
    return this.working.size > 0;
  }

  /** The sample behind the last one, as soon as it is known. */
  get end(): number | undefined {
    return this.complete ? Math.round((this.parts?.seconds ?? 0) * this.context.sampleRate) : undefined;
  }

  /** The piece that has a place of the sound in it, given in samples. If it is not ready, it is made as soon as its part of the file is here. */
  piece(place: number): (Piece & { until: number }) | undefined {
    const { sampleRate: rate } = this.context;
    // It must be there for a while, or it would have to go over into the next one before it has come.
    const k = pieceAt(place / rate + 2 * SEAM);
    const piece = this.pieces.get(k);
    if (!piece) {
      this.wanted.add(k);
      void this.unpack(k);
      return undefined;
    }
    this.pieces.delete(k);
    this.pieces.set(k, piece);
    return { ...piece, until: Math.round(beginOf(k + 1) * rate) };
  }

  /** Nothing more can be played from it. */
  get closed(): boolean {
    return this.over;
  }

  close(): void {
    this.over = true;
    this.abort.abort();
    this.pieces.clear();
    this.wanted.clear();
    this.file = new Uint8Array(0);
  }

  private async load(read: ReadSound): Promise<void> {
    try {
      const all = await read((bytes) => this.take(bytes), this.abort.signal);
      if (this.closed) return;
      if (this.length === 0 && all) this.take(new Uint8Array(all));
      this.file = this.file.slice(0, this.length);
      this.look(true);
    } catch (e) {
      this.fail(e);
    }
  }

  private take(bytes: Uint8Array): void {
    if (this.closed || this.complete) return;
    const length = this.length + bytes.length;
    if (length > this.file.length) {
      const larger = new Uint8Array(Math.max(length, 2 * this.file.length));
      larger.set(this.file);
      this.file = larger;
    }
    this.file.set(bytes, this.length);
    this.length = length;
    this.look(false);
  }

  /** There is more of the file. */
  private look(complete: boolean): void {
    const here = this.file.subarray(0, this.length);
    if (complete || here.length >= FORMAT_BYTES) this.parts ??= partsOf(here);
    this.parts?.read(here, complete);
    this.complete = complete;
    if (complete && this.end === 0) throw new Error('there is no sound in the file');
    for (const k of this.wanted) void this.unpack(k);
    // Whoever waits for the end can go on without another piece.
    if (complete) for (const v of this.voices) v.fill();
    this.events.onGrow();
  }

  private fail(e: unknown): void {
    if (this.closed) return;
    this.close();
    for (const v of [...this.voices]) v.stop(this.context.currentTime + SOON);
    this.events.onFail(e instanceof Error ? e : new Error(String(e)));
  }

  /** Unpacks a piece, if everything that it needs is here. */
  private async unpack(k: number): Promise<void> {
    const { parts, complete, context } = this;
    const from = Math.max(0, beginOf(k) - 2 * SEAM);
    const to = beginOf(k + 1) + SEAM;
    if (!parts?.rate || this.closed || this.working.has(k) || (parts.seconds < to && !complete)) return;
    this.wanted.delete(k);
    if (from >= parts.seconds) return;
    this.working.add(k);
    try {
      const cut = parts.cut(this.file.subarray(0, this.length), from, Math.min(to, parts.seconds));
      const buffer = await context.decodeAudioData(cut.file.buffer);
      if (this.closed) return;
      const { sampleRate: rate } = context;
      // Its end is known, and also its beginning unless the browser has left something out there. Where it belongs, that was not to be heard.
      const { begins, ends } = cut;
      const all = begins !== undefined && Math.abs((ends - begins) * rate - buffer.length) < 2;
      const first = Math.round(all ? begins * rate : ends * rate - buffer.length);
      if (first > from * rate + 2) throw new Error('this browser leaves something out when it unpacks a part of the file');
      this.pieces.set(k, { buffer, first });
      const most = 1 + KEPT * Math.max(1, this.voices.size);
      for (const old of this.pieces.keys()) {
        if (this.pieces.size <= most) break;
        if (old !== 0) this.pieces.delete(old);
      }
    } catch (e) {
      this.fail(e);
      return;
    } finally {
      this.working.delete(k);
    }
    for (const v of this.voices) v.fill();
    this.events.onGrow();
    this.events.onReady();
  }
}

/** What is heard of one piece. Times and places are in samples of the context, so that nothing is lost where two of them meet. */
interface Part {
  source: AudioBufferSourceNode;
  loudness: GainNode;
  /** When it begins, and when the next one takes over. */
  when: number;
  until: number;
  /** The place in the sound at `when`, and the same with every round of a loop. */
  from: number;
  place: number;
  pitch: number;
  /** It gets louder at its beginning. */
  soft: boolean;
}

/** A long sound that plays: always a few pieces ahead, on its own clock. When its file does not come fast enough it waits, and goes on where it stopped. */
export class LongVoice implements Voice {
  private readonly context: BaseAudioContext;
  private readonly sound: LongSound;
  private readonly out: AudioNode;
  private readonly loopFrom: number | undefined;
  private readonly onOver: Start['onOver'];
  private readonly parts: Part[] = [];
  /** Where in the sound the next part begins, nothing when none comes; when it does; and its place with every round of a loop. */
  private from: number | undefined;
  private when: number;
  private far: number;
  private soft: boolean;
  private speed: number;

  constructor(context: BaseAudioContext, sound: LongSound, out: AudioNode, { at, place, pitch, loopFrom, onOver }: Start) {
    const { sampleRate: rate } = context;
    this.context = context;
    this.sound = sound;
    this.out = out;
    this.loopFrom = loopFrom === undefined ? undefined : Math.round(loopFrom * rate);
    this.onOver = onOver;
    this.far = Math.round(place * rate);
    this.from = this.far;
    this.when = Math.round(at * rate);
    this.soft = this.far > 0;
    this.speed = pitch;
    sound.voices.add(this);
    this.fill();
  }

  place(at: number): number {
    const { sampleRate: rate } = this.context;
    const now = at * rate;
    let place = this.parts[0]?.place ?? this.far;
    for (const p of this.parts) if (p.when <= now) place = p.place + (Math.min(now, p.until) - p.when) * p.pitch;
    return place / rate;
  }

  left(): number {
    const { end } = this.sound;
    if (this.loopFrom !== undefined || end === undefined) return Number.POSITIVE_INFINITY;
    return (end / this.context.sampleRate - this.place(this.context.currentTime)) / this.speed;
  }

  get pitch(): number {
    return this.speed;
  }

  /** What is planned with the old pitch goes away softly, and the same music begins at the same place with the new one. */
  set pitch(value: number) {
    this.speed = value;
    const { sampleRate: rate, currentTime } = this.context;
    const soon = sample(currentTime + SOON, rate);
    const now = this.parts.find((p) => p.until > soon);
    if (!now) return;
    const when = Math.max(soon, Math.ceil(now.when));
    const from = now.from + (when - now.when) * now.pitch;
    // As it was made, every sample is heard as it is, so it goes on with a whole one.
    this.from = value === 1 ? Math.round(from) : from;
    this.far = now.place + this.from - now.from;
    this.when = when;
    this.soft = now.soft || when > now.when;
    for (const p of [...this.parts]) {
      if (p.when >= when) this.drop(p);
      else if (p === now) this.leave(p, when);
    }
    this.fill();
  }

  stop(at: number): void {
    this.from = undefined;
    const { sampleRate: rate } = this.context;
    for (const p of [...this.parts])
      if (p.when >= at * rate) this.drop(p);
      else p.source.stop(at);
    if (this.parts.length === 0) this.finish();
  }

  /** Makes the next seconds ready. Called again when a part is over, and when there is more of the sound. */
  fill(): void {
    const { context, sound, parts, loopFrom } = this;
    const { sampleRate: rate, currentTime: now } = context;
    while (this.from !== undefined && (parts.length < 2 || (parts.length < MOST && this.when < (now + AHEAD) * rate))) {
      const { end } = sound;
      if (end !== undefined && this.from >= end) {
        this.from = loopFrom === undefined ? undefined : Math.round(wrap(this.from, loopFrom < end ? loopFrom : 0, end));
        if (this.from === undefined) break;
      }
      const from = this.from;
      const piece = sound.piece(from);
      if (!piece) break;
      // The last piece ends with the sound; the others go over into the next one.
      const last = end !== undefined && end <= piece.until + SEAM * rate;
      const until = last ? end : piece.until;
      // It came too late: the sound was silent for a while.
      if (this.when < (now + SOON / 4) * rate) this.when = sample(now + SOON, rate);
      // Not rounded: with another pitch the parts would drift away from each other.
      const length = (until - from) / this.speed;
      this.begin({ when: this.when, until: this.when + length, from, place: this.far, pitch: this.speed, soft: this.soft }, piece, last);
      this.when += length;
      this.far += until - from;
      this.soft = !last;
      this.from = until;
    }
    if (this.from === undefined && parts.length === 0) this.finish();
  }

  private begin(p: Omit<Part, 'source' | 'loudness'>, piece: Piece, last: boolean): void {
    const { context } = this;
    const { sampleRate: rate } = context;
    const source = context.createBufferSource();
    source.buffer = piece.buffer;
    source.playbackRate.value = p.pitch;
    const loudness = context.createGain();
    const [at, until, seam] = [p.when / rate, p.until / rate, seamOf(p.pitch)];
    if (p.soft) {
      loudness.gain.setValueAtTime(0, at);
      loudness.gain.linearRampToValueAtTime(1, at + seam);
    }
    if (!last) {
      loudness.gain.setValueAtTime(1, until);
      loudness.gain.linearRampToValueAtTime(0, until + seam);
    }
    source.connect(loudness).connect(this.out);
    source.start(at, Math.max(0, p.from - piece.first) / rate);
    source.stop(last ? until : until + seam);
    const part: Part = { ...p, source, loudness };
    source.onended = () => {
      this.drop(part);
      this.fill();
    };
    this.parts.push(part);
  }

  /** Takes a part away that is not heard, or not any more. */
  private drop(p: Part): void {
    p.source.onended = null;
    p.source.stop();
    p.source.disconnect();
    p.loudness.disconnect();
    const i = this.parts.indexOf(p);
    if (i >= 0) this.parts.splice(i, 1);
  }

  /** Lets a part get softer from a time on, while the one that takes its place gets louder. */
  private leave(p: Part, when: number): void {
    const { sampleRate: rate } = this.context;
    const seam = seamOf(this.speed);
    const { gain } = p.loudness;
    // It may still be getting louder itself.
    const loud = p.soft ? Math.min(1, (when - p.when) / rate / seamOf(p.pitch)) : 1;
    gain.cancelScheduledValues(p.when / rate + (loud < 1 ? 0 : seamOf(p.pitch)) + 1e-6);
    if (loud < 1) gain.linearRampToValueAtTime(loud, when / rate);
    else gain.setValueAtTime(1, when / rate);
    gain.linearRampToValueAtTime(0, when / rate + seam);
    p.until = when;
    p.source.stop(when / rate + seam);
  }

  private finish(): void {
    if (this.sound.voices.delete(this)) this.onOver(this.sound.closed);
  }
}
