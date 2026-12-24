/**
 * Listening to a sound in the editor, without a game: made from its recipe or decoded from its file by the same code that a game uses, so what is heard
 * here is what a player hears. One sound at a time. This is loaded when somebody first wants to hear something.
 */
import { loops, type SoundAsset } from '@retro32/protocol/sound';
import { type AssetEntry, encodeWav, SOUND_RATE, SoundBank, soundFormat } from '@retro32/runtime';

/** Sounds that were made, by their asset: a change of the project makes another asset. */
const made = new WeakMap<object, Promise<AudioBuffer>>();
let context: AudioContext | undefined;
let playing: { source: AudioBufferSourceNode; onEnd(): void } | undefined;
/** Counts what was asked for: what is ready too late is not played. */
let asked = 0;

/** The samples of a sound. `file` is what its asset names, when that is a file. */
export function samplesOf(asset: SoundAsset, file: Uint8Array | undefined): Promise<AudioBuffer> {
  let ready = made.get(asset);
  if (!ready) {
    ready = render(asset, file);
    made.set(asset, ready);
  }
  return ready;
}

async function render(asset: SoundAsset, file: Uint8Array | undefined): Promise<AudioBuffer> {
  let problem = `${asset.id} cannot be played.`;
  const bank = new SoundBank(new OfflineAudioContext(1, 1, SOUND_RATE), [asset as unknown as AssetEntry], {
    read: async (source) => {
      if (!file) throw new Error(`there is no file ${source} in the project`);
      // The browser takes the bytes away when it decodes them.
      return file.slice().buffer;
    },
    onProblem: (text) => {
      problem = text;
    },
  });
  const buffer = await bank.load(1);
  bank.close();
  if (!buffer) throw new Error(problem);
  return buffer;
}

/** Plays a sound from its beginning; what was heard before ends. `onEnd` is called when it is over, however that comes. */
export async function listen(asset: SoundAsset, file: Uint8Array | undefined, onEnd: () => void): Promise<void> {
  hush();
  const mine = asked;
  context ??= new AudioContext();
  const woken = context.resume();
  let buffer: AudioBuffer;
  try {
    [buffer] = await Promise.all([samplesOf(asset, file), woken]);
  } catch (e) {
    onEnd();
    throw e;
  }
  if (mine !== asked) return onEnd();
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = loops(asset);
  if (source.loop && asset.loopFrom !== undefined) {
    source.loopStart = asset.loopFrom;
    source.loopEnd = buffer.duration;
  }
  const gain = context.createGain();
  gain.gain.value = asset.volume ?? 1;
  source.connect(gain).connect(context.destination);
  const now = { source, onEnd };
  playing = now;
  source.onended = () => {
    gain.disconnect();
    if (playing !== now) return;
    playing = undefined;
    onEnd();
  };
  source.start();
}

/** Ends what is heard. */
export function hush(): void {
  asked++;
  const was = playing;
  playing = undefined;
  was?.source.stop();
  was?.onEnd();
}

/** The loudest sample, up and down, of each of `columns` pieces of a sound: what a picture of it is drawn from. */
export function shapeOf(buffer: Pick<AudioBuffer, 'length' | 'getChannelData'>, columns: number): { low: number; high: number }[] {
  const samples = buffer.getChannelData(0);
  const out: { low: number; high: number }[] = [];
  for (let c = 0; c < columns; c++) {
    let [low, high] = [0, 0];
    const end = Math.floor(((c + 1) * buffer.length) / columns);
    for (let i = Math.floor((c * buffer.length) / columns); i < end; i++) {
      const v = samples[i] as number;
      if (v < low) low = v;
      if (v > high) high = v;
    }
    out.push({ low, high });
  }
  return out;
}

/** A sound file as the project can have it. What is not WAV, MP3 or OGG (M4A, FLAC…) becomes a WAV file, if this browser can read it. */
export async function readSoundFile(file: File): Promise<Uint8Array> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length === 0) throw new Error(`${file.name} is empty.`);
  if (soundFormat(bytes)) return bytes;
  let buffer: AudioBuffer;
  try {
    buffer = await new OfflineAudioContext(1, 1, SOUND_RATE).decodeAudioData(bytes.buffer);
  } catch {
    throw new Error(`${file.name} is not a sound this browser can read. WAV, MP3 and OGG files always work.`);
  }
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
  return encodeWav(channels, SOUND_RATE);
}
