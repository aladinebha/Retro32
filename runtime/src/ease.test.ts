import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Quality } from '@retro32/renderer';
import { Ease } from './ease.ts';

const FULL: Quality = {
  maxLines: 1440,
  letterLines: 2160,
  shadows: true,
  glow: true,
  antialias: true,
  mirrorLines: 540,
  rays: 8,
  contact: true,
  lampRays: 10,
  finer: 1,
  lamps: 16,
  detail: true,
  near: 1,
};

/** A computer that needs `cost` ms for a picture of 1080 lines with everything in it, and a screen that shows a picture every `refresh` ms. */
class Computer {
  now = 0;
  cost: number;
  refresh: number;
  /** What the game itself takes for a picture (ms). */
  work = 3;
  lines = 1080;
  readonly ease: Ease;
  readonly drawn: number[] = [];

  constructor(cost: number, refresh = 1000 / 60) {
    this.cost = cost;
    this.refresh = refresh;
    this.ease = new Ease(FULL);
  }

  /** What a picture takes that is drawn like this. */
  needs({ maxLines, contact }: Quality): number {
    return this.cost * (Math.min(maxLines, this.lines) / 1080) ** 2 * (contact ? 1 : 0.5);
  }

  /** Which part of the pictures came late. */
  late(): number {
    return this.drawn.filter((ms) => ms > 16.7).length / this.drawn.length;
  }

  play(seconds: number): void {
    for (const end = this.now + seconds * 1000; this.now < end; ) {
      const ms = Math.max(this.needs(this.ease.quality), this.work);
      this.drawn.push(ms);
      this.now += Math.max(1, Math.ceil(ms / this.refresh)) * this.refresh;
      this.ease.seen(this.now, this.work, this.lines);
    }
  }
}

test('a quick computer draws everything', () => {
  const pc = new Computer(9);
  pc.play(60);
  assert.deepEqual(pc.ease.quality, FULL);
  assert.equal(pc.ease.weak, false);
});

test('a slow one gets a picture that it draws in time, within two seconds', () => {
  const pc = new Computer(30);
  pc.play(2.5);
  assert.ok(pc.needs(pc.ease.quality) < 16.7, String(pc.needs(pc.ease.quality)));
  pc.play(600);
  // It has tried for more, and seldom: hardly any picture came late.
  assert.ok(pc.late() < 0.02, `${pc.late()} of the pictures were late`);
  assert.ok(pc.ease.quality.contact, 'and what it draws is the most that it can');
});

test('one that is far too slow gets the least, and it is told', () => {
  const pc = new Computer(130);
  pc.play(4);
  assert.equal(pc.ease.weak, true);
  const { maxLines, contact, rays, lamps, antialias, letterLines } = pc.ease.quality;
  assert.deepEqual([maxLines, contact, rays, lamps], [540, false, 0, 8]);
  assert.deepEqual([antialias, letterLines], ['after', 2160], 'edges are smoothed with less work, and letters stay as they are');
  pc.play(30);
  assert.equal(pc.ease.weak, true);
});

test('when there is less to draw, the picture becomes finer again', () => {
  const pc = new Computer(60);
  pc.play(5);
  const small = pc.ease.quality.maxLines;
  assert.ok(small < 800);
  pc.cost = 8;
  pc.play(60);
  assert.deepEqual(pc.ease.quality, FULL);
});

test('a screen that shows 30 pictures in a second, or a game that is slow itself, costs no line', () => {
  const screen = new Computer(9, 1000 / 30);
  screen.play(20);
  assert.deepEqual(screen.ease.quality, FULL);
  const game = new Computer(9);
  game.work = 30;
  game.play(20);
  assert.deepEqual(game.ease.quality, FULL);
});

test('loading and a single late picture say nothing', () => {
  const pc = new Computer(9);
  for (let i = 0; i < 40; i++) {
    pc.play(0.4);
    pc.now += i % 2 ? 80 : 4000;
  }
  assert.deepEqual(pc.ease.quality, FULL);
  pc.cost = 200;
  pc.play(0.4);
  pc.ease.again();
  pc.play(0.4);
  assert.deepEqual(pc.ease.quality, FULL);
});

test('a window of another size keeps about the same work', () => {
  const pc = new Computer(40);
  pc.play(3);
  const before = pc.needs(pc.ease.quality);
  pc.lines = 1350;
  pc.play(0.1);
  assert.ok(pc.needs(pc.ease.quality) < before * 1.7);
  pc.play(5);
  pc.drawn.length = 0;
  pc.play(300);
  assert.ok(pc.late() < 0.02, `${pc.late()} of the pictures were late`);
  // A small window has nothing to give away but the fine work.
  const small = new Computer(400);
  small.lines = 500;
  small.play(5);
  const { maxLines, contact } = small.ease.quality;
  assert.deepEqual([Math.min(maxLines, 500), contact], [500, false]);
});
