/** One sound that plays, whatever it is made of: a buffer with all of it, or the pieces of a long one (`long-sound.ts`). */

export interface Voice {
  /** Where in the sound it is at a time of the context, in seconds. Every round of a loop counts, so a loop goes on beyond its end. */
  place(at: number): number;
  /** Seconds until it is over. */
  left(): number;
  /** 2 is twice as fast and an octave higher. */
  pitch: number;
  /** Ends it at a time of the context. */
  stop(at: number): void;
}

/** How a sound begins. */
export interface Start {
  /** The time of the context. */
  at: number;
  /** The place in the sound, in seconds. */
  place: number;
  pitch: number;
  /** Where a loop begins again, in seconds; nothing for a sound that ends by itself. */
  loopFrom: number | undefined;
  /** Called when nothing of it is heard any more. `lost`: not because it is over, but because it cannot be played in this way. */
  onOver(lost?: boolean): void;
}

/** Seconds in which the pitch moves to a new value: short enough to follow the game, long enough not to crackle. */
const SOFT = 0.012;

/** A place in a sound or behind its end, brought back into the loop that it belongs to. */
export const wrap = (place: number, from: number, end: number): number => (place < end ? place : from + ((place - from) % Math.max(0.001, end - from)));

/** A sound that is unpacked as a whole. */
export class WholeVoice implements Voice {
  private readonly context: BaseAudioContext;
  private readonly source: AudioBufferSourceNode;
  private readonly seconds: number;
  /** The place at `since`. */
  private from: number;
  private since: number;
  private speed: number;

  constructor(context: BaseAudioContext, buffer: AudioBuffer, out: AudioNode, { at, place, pitch, loopFrom, onOver }: Start) {
    this.context = context;
    this.seconds = buffer.duration;
    this.from = place;
    this.since = at;
    this.speed = pitch;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = pitch;
    if (loopFrom !== undefined) {
      source.loop = true;
      source.loopStart = loopFrom;
      source.loopEnd = buffer.duration;
    }
    source.connect(out);
    source.onended = () => {
      source.disconnect();
      onOver();
    };
    source.start(at, loopFrom === undefined ? place : wrap(place, loopFrom, buffer.duration));
    this.source = source;
  }

  place(at: number): number {
    return this.from + (at - this.since) * this.speed;
  }

  left(): number {
    return this.source.loop ? Number.POSITIVE_INFINITY : (this.seconds - this.place(this.context.currentTime)) / this.speed;
  }

  get pitch(): number {
    return this.speed;
  }

  set pitch(value: number) {
    const now = this.context.currentTime;
    this.from = this.place(now);
    this.since = now;
    this.speed = value;
    this.source.playbackRate.cancelScheduledValues(now);
    this.source.playbackRate.setTargetAtTime(value, now, SOFT);
  }

  stop(at: number): void {
    this.source.stop(at);
  }
}
