/**
 * The loudspeakers of the page: makes heard what the game says is heard (ADR 0038). The game sends the whole list of its sounds whenever something in
 * it changes; this compares it with what is playing, starts what is new, ends what is gone and moves the rest softly to its loudness and side.
 *
 *   sound -> loudness -> side -+--------------> together -> limit -> volume of the page -> loudspeaker
 *                              +-> echo of the room ->+
 */
import type { SoundBank } from './sound-bank.ts';
import { type Heard, type HeardVoice, readHeard } from './sound-list.ts';

/** Seconds in which loudness, side and pitch move to a new value: short enough to follow the game, long enough not to crackle. */
const SOFT = 0.012;
/** Seconds in which a sound goes away when the game ends it at once. */
const AWAY = 0.02;
/** A sound that is heard for the first time so many seconds after it began still starts at its beginning, so that a blow keeps its attack. */
const PUNCTUAL = 0.06;
/** A short sound that could not begin for so long (the page was not allowed to play, or it was not ready) is not heard any more. */
const TOO_LATE = 0.25;
/** Seconds from which a sound counts as long: it is better to hear the rest of it than nothing. */
const LONG = 3;
/** A sound that has so much left when the game ends it plays to its end: the page is a little behind the game. */
const LEFT = 0.15;
/** How much louder than a loudspeaker all sounds together may be before they are cut hard. */
const ROOM = 4;

interface Playing {
  source: AudioBufferSourceNode;
  loudness: GainNode;
  side: StereoPannerNode;
  toRoom: GainNode | undefined;
  /** Seconds of the sound at `since`, to know what is left of it. */
  at: number;
  since: number;
  pitch: number;
  over: boolean;
}

export interface SoundPlayerOptions {
  /** Whether the context makes sound now. Default: its state is `running`. */
  running?(): boolean;
  /** Seconds on a clock that goes on while nothing may be played. */
  now?(): number;
}

/** Leaves what is up to 0.7 as it is and rounds what is above, so that many sounds at once do not crackle. */
function limitCurve(): Float32Array<ArrayBuffer> {
  const points = 4097;
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const v = ((i / (points - 1)) * 2 - 1) * ROOM;
    const loud = Math.abs(v);
    curve[i] = loud <= 0.7 ? v : Math.sign(v) * (0.7 + 0.3 * Math.tanh((loud - 0.7) / 0.3));
  }
  return curve;
}

/** What a clap sounds like in a room that takes so long to be silent again: noise that gets softer, left and right different. */
function clap(context: BaseAudioContext, seconds: number): AudioBuffer {
  const rate = context.sampleRate;
  const length = Math.max(1, Math.round(seconds * rate));
  const buffer = context.createBuffer(2, length, rate);
  // The first wall is a few metres away.
  const first = Math.min(length - 1, Math.round(0.012 * rate));
  let s = 0x1357_9bdf;
  for (let c = 0; c < 2; c++) {
    const out = buffer.getChannelData(c);
    let dull = 0;
    for (let i = first; i < length; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      const t = i / length;
      // High tones die away first.
      const share = 0.75 - 0.65 * t;
      dull += (s / 0x8000_0000 - dull) * share;
      out[i] = dull * 10 ** (-3 * t);
    }
  }
  return buffer;
}

export class SoundPlayer {
  private readonly context: BaseAudioContext;
  /** The same context when it plays to a loudspeaker; one that plays into memory cannot be stopped and started. */
  private readonly live: AudioContext | undefined;
  private readonly bank: SoundBank;
  private readonly running: () => boolean;
  private readonly clock: () => number;
  private readonly voices = new Map<number, Playing>();
  private heard: Heard = { echo: { seconds: 0, amount: 0 }, voices: [] };
  /** When the last list came. */
  private since = 0;
  /** Seconds that the game has stood still, which do not count. */
  private stood = 0;
  private stoodSince: number | undefined;
  private readonly together: GainNode;
  private readonly out: GainNode;
  private room: { echo: ConvolverNode; loudness: GainNode; seconds: number } | undefined;
  private level = 1;
  private closed = false;

  constructor(context: BaseAudioContext, bank: SoundBank, opts: SoundPlayerOptions = {}) {
    this.context = context;
    this.live = typeof AudioContext !== 'undefined' && context instanceof AudioContext ? context : undefined;
    this.bank = bank;
    this.running = opts.running ?? (() => context.state === 'running');
    this.clock = opts.now ?? (() => performance.now() / 1000);
    this.together = context.createGain();
    this.together.gain.value = 1 / ROOM;
    const limit = context.createWaveShaper();
    limit.curve = limitCurve();
    this.out = context.createGain();
    this.together.connect(limit).connect(this.out).connect(context.destination);
    bank.onReady = () => this.follow();
  }

  /** How loud everything is, 0 to 1. This is the listener's, not the game's. */
  get volume(): number {
    return this.level;
  }

  set volume(value: number) {
    this.level = Math.min(1, Math.max(0, value));
    if (this.stoodSince === undefined) this.soft(this.out.gain, this.level);
  }

  /** Every sound that is playing now, by the number of its voice (for tests and diagnostics). */
  get playing(): number[] {
    return [...this.voices].filter(([, p]) => !p.over).map(([id]) => id);
  }

  /** Also plays into another node, to measure what is heard. */
  tap(node: AudioNode): void {
    this.out.connect(node);
  }

  /** Takes the newest list of the game. */
  hear(list: readonly number[]): void {
    if (this.closed) return;
    this.heard = readHeard(list);
    this.since = this.time();
    this.follow();
  }

  /** The game stands still, and so does everything that is heard; or it goes on. */
  setPaused(paused: boolean): void {
    if (this.closed || paused === (this.stoodSince !== undefined)) return;
    const { live } = this;
    if (paused) {
      this.stoodSince = this.clock();
      this.soft(this.out.gain, 0);
      // First silent, then still: a wave that stops in the middle crackles.
      if (live) setTimeout(() => void (this.stoodSince !== undefined && !this.closed && live.suspend()), AWAY * 2000);
    } else {
      this.stood += this.clock() - (this.stoodSince ?? 0);
      this.stoodSince = undefined;
      this.soft(this.out.gain, this.level);
      this.wake();
    }
  }

  /** Browsers play nothing before the player has pressed something: call this then. */
  wake(): void {
    if (this.closed || this.stoodSince !== undefined) return;
    if (this.running() || !this.live) this.follow();
    else
      void this.live.resume().then(
        () => this.follow(),
        () => undefined,
      );
  }

  /** Ends everything. */
  close(): void {
    this.closed = true;
    this.bank.onReady = undefined;
    for (const p of this.voices.values()) this.end(p);
    this.voices.clear();
    this.soft(this.out.gain, 0);
    const { out } = this;
    setTimeout(() => out.disconnect(), 200);
  }

  /** Seconds that the game has run. */
  private time(): number {
    return (this.stoodSince ?? this.clock()) - this.stood;
  }

  private soft(param: AudioParam, value: number): void {
    const now = this.context.currentTime;
    param.cancelScheduledValues(now);
    param.setTargetAtTime(value, now, SOFT);
  }

  /** Makes heard what the last list says. */
  private follow(): void {
    if (this.closed || !this.running()) return;
    const passed = this.time() - this.since;
    this.setRoom(this.heard.echo);
    const named = new Set<number>();
    for (const v of this.heard.voices) {
      named.add(v.id);
      const p = this.voices.get(v.id);
      if (p) this.adjust(p, v);
      else this.start(v, v.time + passed * v.pitch, passed + v.time / v.pitch);
    }
    for (const [id, p] of this.voices) {
      if (named.has(id)) continue;
      this.voices.delete(id);
      if (!p.over) this.leave(p);
    }
  }

  private start(v: HeardVoice, at: number, late: number): void {
    const buffer = this.bank.get(v.sound);
    if (!buffer) return;
    const { context } = this;
    const from = v.loops ? Math.min(this.bank.asset(v.sound)?.loopFrom ?? 0, buffer.duration) : 0;
    let offset = late <= PUNCTUAL ? 0 : at;
    if (!v.loops && (offset >= buffer.duration || (late > TOO_LATE && buffer.duration < LONG))) return;
    if (v.loops && offset >= buffer.duration) offset = from + ((offset - from) % Math.max(0.001, buffer.duration - from));

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = v.pitch;
    source.loop = v.loops;
    source.loopStart = from;
    source.loopEnd = buffer.duration;
    const loudness = context.createGain();
    const side = context.createStereoPanner();
    side.pan.value = v.side;
    loudness.gain.value = offset > 0 ? 0 : v.loudness;
    if (offset > 0) this.soft(loudness.gain, v.loudness);
    source.connect(loudness).connect(side).connect(this.together);
    let toRoom: GainNode | undefined;
    if (v.inRoom) {
      toRoom = context.createGain();
      side.connect(toRoom);
      if (this.room) toRoom.connect(this.room.echo);
    }
    const p: Playing = { source, loudness, side, toRoom, at: offset, since: context.currentTime, pitch: v.pitch, over: false };
    source.onended = () => {
      p.over = true;
      source.disconnect();
      loudness.disconnect();
      side.disconnect();
      toRoom?.disconnect();
    };
    source.start(context.currentTime, offset);
    this.voices.set(v.id, p);
  }

  private adjust(p: Playing, v: HeardVoice): void {
    if (p.over) return;
    this.soft(p.loudness.gain, v.loudness);
    this.soft(p.side.pan, v.side);
    if (p.pitch !== v.pitch) {
      const now = this.context.currentTime;
      p.at += (now - p.since) * p.pitch;
      p.since = now;
      p.pitch = v.pitch;
      this.soft(p.source.playbackRate, v.pitch);
    }
  }

  /** The game has no such sound any more: it is over, or something else took its place. */
  private leave(p: Playing): void {
    const at = p.at + (this.context.currentTime - p.since) * p.pitch;
    const left = p.source.loop ? Number.POSITIVE_INFINITY : ((p.source.buffer?.duration ?? 0) - at) / p.pitch;
    if (left > LEFT) this.end(p);
  }

  private end(p: Playing): void {
    if (p.over) return;
    const now = this.context.currentTime;
    p.loudness.gain.cancelScheduledValues(now);
    p.loudness.gain.setTargetAtTime(0, now, AWAY / 4);
    p.source.stop(now + AWAY * 1.5);
  }

  /** The echo of the scene. Another room is another echo: the old one dies away while the new one begins. */
  private setRoom({ seconds, amount }: Heard['echo']): void {
    const { context, room } = this;
    const length = Math.round(seconds * 10) / 10;
    if (room && (amount <= 0 || length !== room.seconds)) {
      const now = context.currentTime;
      room.loudness.gain.cancelScheduledValues(now);
      room.loudness.gain.setTargetAtTime(0, now, 0.1);
      for (const p of this.voices.values()) if (!p.over) p.toRoom?.disconnect();
      setTimeout(() => {
        room.echo.disconnect();
        room.loudness.disconnect();
      }, 1000);
      this.room = undefined;
    }
    if (amount <= 0 || length <= 0) return;
    if (this.room) {
      this.soft(this.room.loudness.gain, amount);
      return;
    }
    const echo = context.createConvolver();
    echo.buffer = clap(context, length);
    const loudness = context.createGain();
    loudness.gain.value = amount;
    echo.connect(loudness).connect(this.together);
    for (const p of this.voices.values()) if (!p.over) p.toRoom?.connect(echo);
    this.room = { echo, loudness, seconds: length };
  }
}
