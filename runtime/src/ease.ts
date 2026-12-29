/**
 * Finds out, while a game is played, how much of its picture this computer draws in time, and asks for no more. The same page is opened on a
 * phone, on a small laptop and next to a large graphics card, and nobody wants to look for the right setting before they have seen anything.
 *
 * It climbs down a ladder: first fewer lines, then without what is only fine work, then fewer lines again. A picture is enlarged to the window,
 * and what the game does stays the same. A browser does not say what a picture cost, only when the next one comes, so whether there is room for
 * more is tried now and then; a try that was wrong is not repeated soon.
 */
import type { Quality } from '@retro32/renderer';

interface Rung {
  quality: Quality;
  /** About how much work that is, as a part of the first one. */
  cost: number;
}

/** A picture with fewer lines than this looks coarse on any screen. */
const FEWEST = 540;
/** The steps: how many of the lines, and whether the fine work is left out. */
const LADDER = [
  [1, false],
  [0.85, false],
  [0.72, false],
  [0.72, true],
  [0.6, true],
  [0.5, true],
] as const;
/** What is left of the work without the fine part of it. */
const PLAIN = 0.5;

/** So many pictures are looked at, for at least so long (ms), before anything is decided. */
const LOOK = { pictures: 12, ms: 500 };
/** The first pictures after a change are not counted: what they are drawn on has just been made. */
const SETTLE = 5;
/** Longer than this between two pictures (ms), and the game was loading or was not shown. */
const GAP = 1000;
/** From here on pictures come too slowly, and up to here as quickly as a screen with 60 in a second takes them (ms). */
const SLOW = 20;
const QUICK = 17.5;
/** What a picture may take after a step down (ms). */
const GOAL = 15;
/** When more than this part of the time is the game itself, a smaller picture does not help. */
const OWN_WORK = 0.7;
/** After so many quick looks one more step is tried. */
const LOOKS_UP = 4;
/** How long a step that was too much is not tried again (ms): the first time, and at most. */
const WAIT = { first: 30_000, most: 600_000 };
/** How long nothing is tried when fewer lines did not help at all (ms): then something else holds the pictures up, such as a screen that shows 30. */
const REST = 120_000;

function ladder(most: Quality, lines: number): Rung[] {
  const all = Math.max(1, Math.min(most.maxLines, lines));
  const plain: Quality = {
    ...most,
    antialias: most.antialias && 'after',
    mirrorLines: Math.min(most.mirrorLines, 360),
    rays: 0,
    contact: false,
    lampRays: 0,
    finer: 1,
    lamps: Math.min(most.lamps, 8),
    near: Math.min(most.near, 0.6),
  };
  const rungs: Rung[] = [];
  for (const [share, without] of LADDER) {
    const kept = Math.round(Math.max(all * share, Math.min(all, FEWEST)));
    const cost = (kept / all) ** 2 * (without ? PLAIN : 1);
    const before = rungs.at(-1);
    if (before && cost > before.cost * 0.97) continue;
    // The first one takes a window that grows later, too.
    rungs.push({ quality: { ...(without ? plain : most), maxLines: rungs.length === 0 ? most.maxLines : kept }, cost });
  }
  return rungs;
}

const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

export class Ease {
  private readonly most: Quality;
  private rungs: Rung[];
  private lines = 0;
  private at = 0;
  private last: number | undefined;
  private skip = SETTLE;
  private since = 0;
  private times: number[] = [];
  private work: number[] = [];
  private quick = 0;
  /** Where it began to climb down, and how long a picture took there. */
  private began: { at: number; ms: number } | undefined;
  /** One more step was just tried. */
  private trying = false;
  private restsUntil = 0;
  private readonly waits = new Map<number, { until: number; next: number }>();

  /** `most` is what is drawn when the computer is quick enough. */
  constructor(most: Readonly<Quality>) {
    this.most = { ...most };
    this.rungs = ladder(this.most, FEWEST);
  }

  /** What to draw now. */
  get quality(): Quality {
    return { ...this.rungs[this.at]!.quality };
  }

  /** Even the least picture is no more than enough for this computer. */
  get weak(): boolean {
    return this.at > 0 && this.at === this.rungs.length - 1;
  }

  /** The game was loading, or stood still: what comes next says nothing about the picture. */
  again(): void {
    this.last = undefined;
    this.look(SETTLE);
  }

  /**
   * To be told of every picture: when it was there (ms), how long the game itself worked for it, and how many lines the window has for it. Says what
   * to draw from now on when that is something else.
   */
  seen(now: number, work: number, lines: number): Quality | undefined {
    if (lines !== this.lines && lines > 0) this.fit(lines);
    const passed = this.last === undefined ? Number.NaN : now - this.last;
    this.last = now;
    if (!(passed <= GAP)) {
      this.look(SETTLE);
      return undefined;
    }
    if (this.skip > 0) {
      this.skip--;
      this.since = now;
      return undefined;
    }
    this.times.push(passed);
    this.work.push(work);
    if (this.times.length < LOOK.pictures || now - this.since < LOOK.ms) return undefined;
    const before = this.at;
    this.decide(now, middle(this.times), middle(this.work));
    this.look(this.at === before ? 0 : SETTLE);
    this.since = now;
    return this.at === before ? undefined : this.quality;
  }

  private look(skip: number): void {
    this.skip = skip;
    this.times = [];
    this.work = [];
  }

  /** The window has another size: the same step of another ladder. */
  private fit(lines: number): void {
    this.lines = lines;
    const { cost } = this.rungs[this.at]!;
    this.rungs = ladder(this.most, lines);
    if (this.at > 0) this.at = this.rungs.findIndex((r, i) => r.cost <= cost * 1.03 || i === this.rungs.length - 1);
    this.waits.clear();
    this.began = undefined;
    this.trying = false;
  }

  private decide(now: number, ms: number, work: number): void {
    if (ms > SLOW) {
      this.quick = 0;
      if (work > ms * OWN_WORK || now < this.restsUntil) return;
      if (this.trying) {
        this.trying = false;
        const wait = this.waits.get(this.at)?.next ?? WAIT.first;
        this.waits.set(this.at, { until: now + wait, next: Math.min(wait * 2, WAIT.most) });
        this.at++;
        return;
      }
      if (this.at < this.rungs.length - 1) {
        this.began ??= { at: this.at, ms };
        const room = (this.rungs[this.at]!.cost * GOAL) / ms;
        const next = this.rungs.findIndex((r, i) => i > this.at && r.cost <= room);
        this.at = next < 0 ? this.rungs.length - 1 : next;
      } else if (this.began && ms > this.began.ms * 0.85) {
        this.at = this.began.at;
        this.began = undefined;
        this.restsUntil = now + REST;
      }
      return;
    }
    this.trying = false;
    if (ms > QUICK) {
      this.quick = 0;
      return;
    }
    this.began = undefined;
    this.quick++;
    if (this.at === 0 || this.quick < LOOKS_UP || now < (this.waits.get(this.at - 1)?.until ?? 0)) return;
    this.quick = 0;
    this.trying = true;
    this.at--;
  }
}
