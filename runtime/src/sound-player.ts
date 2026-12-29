/**
 * The loudspeakers of the page: makes heard what the game says is heard (ADR 0038). The game sends the whole list of its sounds whenever something in
 * it changes; this compares it with what is playing, starts what is new, ends what is gone and moves the rest softly to its loudness and side.
 *
 *   sound -> loudness -> side -+--------------> together -> limit -> volume of the page -> loudspeaker
 *                              +-> echo of the room ->+
 */
import type { SoundGroup } from '@retro32/protocol/sound';
import { LongVoice, SOON } from './long-sound.ts';
import type { SoundBank } from './sound-bank.ts';
import { type Heard, type HeardVoice, readHeard } from './sound-list.ts';
import { type Start, type Voice, WholeVoice, wrap } from './sound-voice.ts';

/** Seconds in which loudness and side move to a new value: short enough to follow the game, long enough not to crackle. */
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
/** Words that somebody says are heard from the first one on, also when their recording was ready only so many seconds later. */
const PATIENT = 1.5;
/** Loops that began within so many seconds of the game began together. */
const TOGETHER = 0.005;
/** How much louder than a loudspeaker all sounds together may be before they are cut hard. */
const ROOM = 4;

/** How loud the listener wants the groups of sounds, 0 to 1. One that is not named is as loud as the game has it. */
export type Levels = Partial<Record<SoundGroup, number>>;

const share = (value: number): number => Math.min(1, Math.max(0, value));

interface Playing {
  voice: Voice;
  loudness: GainNode;
  side: StereoPannerNode;
  toRoom: GainNode | undefined;
  loops: boolean;
  /** Seconds of the game at which it began. */
  began: number;
  /** Seconds that spoken words are behind the game. */
  behind: number;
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
  /** When each of its sounds began, in seconds of the game. The time in the list begins again with every round of a loop. */
  private readonly began = new Map<number, number>();
  /** Seconds that the game has stood still, which do not count. */
  private stood = 0;
  private stoodSince: number | undefined;
  private readonly together: GainNode;
  private readonly out: GainNode;
  private room: { echo: ConvolverNode; loudness: GainNode; seconds: number } | undefined;
  private level = 1;
  private wishes: Levels = {};
  private closed = false;
  /** Told when the game comes into another scene. */
  onScene: ((scene: string) => void) | undefined;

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
    this.level = share(value);
    if (this.stoodSince === undefined) this.soft(this.out.gain, this.level);
  }

  /** How loud the groups are for the listener, on top of what the game does with them. */
  get levels(): Levels {
    return this.wishes;
  }

  set levels(value: Levels) {
    this.wishes = value;
    for (const v of this.heard.voices) {
      const p = this.voices.get(v.id);
      if (p) this.adjust(p, v);
    }
  }

  /** Every sound that is playing now, by the number of its voice (for tests and diagnostics). */
  get playing(): number[] {
    return [...this.voices].filter(([, p]) => !p.over).map(([id]) => id);
  }

  /** Also plays into another node, to measure what is heard. */
  tap(node: AudioNode): void {
    this.out.connect(node);
  }

  /** The game is in this scene now. */
  enter(scene: string): void {
    this.onScene?.(scene);
  }

  /** Takes the newest list of the game. */
  hear(list: readonly number[]): void {
    if (this.closed) return;
    this.heard = readHeard(list);
    this.since = this.time();
    const { voices } = this.heard;
    for (const v of voices) if (!this.began.has(v.id)) this.began.set(v.id, this.since - v.time / v.pitch);
    for (const id of this.began.keys()) if (!voices.some((v) => v.id === id)) this.began.delete(id);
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
    this.onScene = undefined;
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

  private loudnessOf(v: HeardVoice): number {
    return v.loudness * share(this.wishes[this.bank.asset(v.sound)?.group ?? 'effects'] ?? 1);
  }

  private soft(param: AudioParam, value: number): void {
    const now = this.context.currentTime;
    param.cancelScheduledValues(now);
    param.setTargetAtTime(value, now, SOFT);
  }

  /** Makes heard what the last list says. */
  private follow(): void {
    if (this.closed || !this.running()) return;
    this.setRoom(this.heard.echo);
    const named = new Set<number>();
    for (const v of this.heard.voices) {
      named.add(v.id);
      const p = this.voices.get(v.id);
      if (p) this.adjust(p, v);
      else this.start(v);
    }
    for (const [id, p] of this.voices) {
      if (named.has(id)) continue;
      this.voices.delete(id);
      if (!p.over) this.leave(p);
    }
  }

  private start(v: HeardVoice): void {
    const { bank, context } = this;
    const asset = bank.asset(v.sound);
    const long = bank.long(v.sound);
    const buffer = long ? undefined : bank.get(v.sound);
    if (!asset || (!long && !buffer)) return;
    const seconds = buffer?.duration ?? asset.seconds ?? 0;
    const loopFrom = v.loops ? Math.min(asset.loopFrom ?? 0, seconds) : undefined;
    const began = this.began.get(v.id) ?? this.since;
    const late = this.time() - began;
    const now = context.currentTime;
    // A blow is heard at once. Loops have time, so all that begin together do so with the same sample.
    const when = v.loops || long ? now + SOON : now;
    // What ends by itself belongs to what is seen, so it is where the game is. A loop that comes late begins at its beginning.
    const spoken = asset.group === 'voice' && !v.loops && late <= PATIENT;
    let place = v.loops ? this.joined(v, began, when) : late <= PUNCTUAL || spoken ? 0 : v.time + (this.time() - this.since) * v.pitch;
    if (!v.loops && !spoken && (place >= seconds || (late > TOO_LATE && seconds < LONG))) return;
    if (place < 1e-4) place = 0;
    if (long && !long.piece(Math.round((loopFrom === undefined ? place : wrap(place, loopFrom, seconds)) * context.sampleRate))) return;

    const loudness = context.createGain();
    const side = context.createStereoPanner();
    side.pan.value = v.side;
    loudness.gain.value = place > 0 ? 0 : this.loudnessOf(v);
    if (place > 0) this.soft(loudness.gain, this.loudnessOf(v));
    loudness.connect(side).connect(this.together);
    let toRoom: GainNode | undefined;
    if (v.inRoom) {
      toRoom = context.createGain();
      side.connect(toRoom);
      if (this.room) toRoom.connect(this.room.echo);
    }
    const how: Start = {
      at: when,
      place,
      pitch: v.pitch,
      loopFrom,
      onOver: (lost) => {
        p.over = true;
        loudness.disconnect();
        side.disconnect();
        toRoom?.disconnect();
        if (!lost || this.voices.get(v.id) !== p) return;
        // It is still to be heard, in another way.
        this.voices.delete(v.id);
        this.follow();
      },
    };
    const p = { loudness, side, toRoom, loops: v.loops, began, behind: spoken ? Math.max(0, late) : 0, over: false } as Playing;
    p.voice = long ? new LongVoice(context, long, loudness, how) : new WholeVoice(context, buffer as AudioBuffer, loudness, how);
    this.voices.set(v.id, p);
  }

  /** Where a loop begins: at its beginning, or where the others are that began with it, if they are already heard. So the layers of one music stay together. */
  private joined(v: HeardVoice, began: number, when: number): number {
    for (const p of this.voices.values())
      if (p.loops && !p.over && p.voice.pitch === v.pitch && Math.abs(p.began - began) < TOGETHER) return p.voice.place(when);
    return 0;
  }

  private adjust(p: Playing, v: HeardVoice): void {
    if (p.over) return;
    this.soft(p.loudness.gain, this.loudnessOf(v));
    this.soft(p.side.pan, v.side);
    if (p.voice.pitch !== v.pitch) p.voice.pitch = v.pitch;
  }

  /** The game has no such sound any more: it is over, or something else took its place. */
  private leave(p: Playing): void {
    if (p.voice.left() > LEFT + p.behind) this.end(p);
  }

  private end(p: Playing): void {
    if (p.over) return;
    const now = this.context.currentTime;
    p.loudness.gain.cancelScheduledValues(now);
    p.loudness.gain.setTargetAtTime(0, now, AWAY / 4);
    p.voice.stop(now + AWAY * 1.5);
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
