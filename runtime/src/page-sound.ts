/**
 * The sound of a page that shows games. A browser allows a page only a few audio contexts, and plays nothing before the player has pressed something.
 * So there is one for as long as the page is open, and every press wakes it; each game that has sounds gets a bank and a player of its own.
 */
import type { SoundAsset } from '@retro32/protocol/sound';
import type { Story } from '@retro32/protocol/story';
import type { ProjectFile } from './project.ts';
import type { SceneMap } from './scene-map.ts';
import { SoundBank, type SoundBankOptions } from './sound-bank.ts';
import { type Levels, SoundPlayer } from './sound-player.ts';
import { SpokenLines } from './spoken-lines.ts';
import { SOUND_RATE } from './synth.ts';

/** Whether a project has something to hear. */
export const hasSounds = (project: Pick<ProjectFile, 'assets'>): boolean => project.assets?.some((a) => a.kind === 'sound') ?? false;

/** The groups that the sounds of a project belong to. */
export function groupsOf(project: Pick<ProjectFile, 'assets'>): Set<NonNullable<SoundAsset['group']>> {
  return new Set((project.assets ?? []).flatMap((a) => (a.kind === 'sound' ? [a.group ?? 'effects'] : [])));
}

export class PageSound {
  /** The page's one context, once there was a game with sounds. */
  context: AudioContext | undefined;
  /** What plays the game that is open now, if it has sounds. */
  player: SoundPlayer | undefined;
  bank: SoundBank | undefined;
  private project: ProjectFile | undefined;
  private map: SceneMap | undefined;
  private scene: string | undefined;
  private readonly onProblem: (message: string) => void;
  private loudness = 1;
  private wishes: Levels = {};

  /** `onProblem` is told what cannot be played, in a sentence. */
  constructor(onProblem: (message: string) => void) {
    this.onProblem = onProblem;
  }

  /** How loud the listener wants everything, 0 to 1. It stays from game to game. */
  get volume(): number {
    return this.loudness;
  }

  set volume(value: number) {
    this.loudness = value;
    if (this.player) this.player.volume = value;
  }

  /** How loud the listener wants each group of sounds. */
  get levels(): Levels {
    return this.wishes;
  }

  set levels(value: Levels) {
    this.wishes = value;
    if (this.player) this.player.levels = value;
  }

  /**
   * The loudspeaker for a game, or nothing when it has no sounds or this browser plays none. `read` gets its sound files. A game that is opened again
   * finds its sounds as they were: making them anew takes a while. It begins in `scene`, and `map` tells which sounds are needed there and later.
   */
  open(project: ProjectFile, read: SoundBankOptions['read'], map?: SceneMap, scene = project.entryScene): SoundPlayer | undefined {
    if (this.project !== project) this.close();
    this.player?.close();
    this.player = undefined;
    this.project = project;
    this.map = map;
    const context = hasSounds(project) ? this.start() : undefined;
    if (!context) return undefined;
    if (!this.bank) {
      this.bank = new SoundBank(context, project.assets ?? [], {
        read,
        onProblem: this.onProblem,
        lines: new SpokenLines((project as { story?: Story }).story),
      });
    }
    this.enter(scene);
    this.player = new SoundPlayer(context, this.bank);
    this.player.onScene = (id) => this.enter(id);
    this.player.volume = this.loudness;
    this.player.levels = this.wishes;
    return this.player;
  }

  /** Gets the sounds of a scene ready, and then those of the scenes after it. */
  private enter(id: string): void {
    if (!this.bank || id === this.scene) return;
    this.scene = id;
    const scene = this.project?.scenes?.find((s) => s.id === id);
    const first = [scene?.sound?.music, scene?.sound?.ambience].filter((s) => s !== undefined);
    this.bank.prepare(first, this.map ? [...this.map.needs(id), ...this.map.after(id)] : []);
  }

  /** Call this in what a press does: only then may a page begin to play. */
  wake(): void {
    this.player?.wake();
  }

  /** Ends the sounds of the game that was open. */
  close(): void {
    this.player?.close();
    this.bank?.close();
    this.player = undefined;
    this.bank = undefined;
    this.scene = undefined;
    this.project = undefined;
  }

  private start(): AudioContext | undefined {
    if (this.context) return this.context;
    try {
      this.context = new AudioContext({ sampleRate: SOUND_RATE, latencyHint: 'interactive' });
    } catch (e) {
      this.onProblem(`this browser plays no sound: ${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    }
    // A phone may stop it later too (a call), so it is woken for as long as the page is there.
    const wake = (): void => this.wake();
    for (const type of ['pointerdown', 'pointerup', 'keydown', 'touchend']) window.addEventListener(type, wake, { capture: true, passive: true });
    this.context.addEventListener('statechange', wake);
    return this.context;
  }
}
