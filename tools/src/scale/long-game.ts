/**
 * A long game, played from its first chapter to its last in a real browser while its memory is measured: `pnpm long:check`. It is the giant of `giant.ts`
 * with pictures, music and sounds of its own for every chapter, published as a website like any other game, and seen from the outside only.
 *
 * What is measured at the end of each chapter:
 * - the memory of the page and its Workers, as the browser counts it (with the engine's own memory),
 * - the pictures that the graphics hold, counted as the page hands them over and takes them back,
 * - the memory of the browser's processes, which has everything in it: sounds, and here, without a graphics card, the pictures too.
 * And for each change of a scene, the longest time in which no new picture came.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Json, JsonObject } from '@retro32/commands';
import { encodePng, type ProjectFile } from '@retro32/runtime';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';
import { packForWebsite } from '../../../player/src/pack.ts';
import { CHROME_ARGS, chromePath } from '../chrome.ts';
import { pageParts } from '../headless/publish-cli.ts';
import { compileScripts } from '../script-compiler.ts';
import { serve } from '../static-server.ts';
import { giant } from './giant.ts';

const CHAPTERS = 10;
const SCENES = 4;
/** Sheets of a chapter, each 4 MB when it is unpacked. */
const SHEETS = 6;
const SIDE = 1024;
/** Seconds that a scene is played. */
const SECONDS = 4;

/** The last chapter may take this much more memory than the second one. */
const GROWTH = 1.1;
/** No change of a scene may stop the picture for longer than this (ms). */
const PAUSE = 200;

const GUIDE = `import { Behavior, log, world } from 'retro32';
export default class Guide extends Behavior<{ next?: string; seconds: number }> {
  time = 0;
  onStart(): void {
    log.info('scene ' + world.scene);
  }
  onUpdate(dt: number): void {
    this.time += dt;
    if (this.time < this.props.seconds) return;
    if (this.props.next) world.loadScene(this.props.next);
  }
}
`;

/** A sheet of 16 figures in the colours of its number, not two of them the same. */
function sheet(n: number): Uint8Array {
  const data = new Uint8Array(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y++)
    for (let x = 0; x < SIDE; x++) {
      const v = (((x >> 3) * 7 + (y >> 3) * 13 + n * 5) ^ ((x >> 5) * (y >> 5))) & 31;
      data.set([(v * 8 + n * 40) & 255, (v * 5 + n * 90) & 255, (v * 3) & 255, v < 6 ? 0 : 255], (y * SIDE + x) * 4);
    }
  return encodePng({ width: SIDE, height: SIDE, data });
}

/** The game and its files. */
export function longGame(): { project: JsonObject; files: Map<string, Uint8Array> } {
  const scenes = CHAPTERS * SCENES;
  const project = giant({ scenes, dialogues: scenes });
  // A story goes on from scene to scene: every dialogue is told in one of them, and leads to the next one.
  const dialogues = (project.story as { dialogues: { passages: { steps: { choices?: { steps?: { to: string }[] }[] }[] }[] }[] }).dialogues;
  dialogues.forEach((d, n) => {
    for (const step of d.passages.flatMap((p) => p.steps))
      for (const c of step.choices ?? []) for (const s of c.steps ?? []) s.to = `scene-${Math.min(n + 1, scenes - 1)}`;
  });
  const files = new Map<string, Uint8Array>([['scripts/guide.ts', new TextEncoder().encode(GUIDE)]]);
  const example = JSON.parse(readFileSync(new URL('../../../examples/coin-run/project.json', import.meta.url), 'utf8')) as { assets: JsonObject[] };
  const [song, noise] = ['adventure', 'coin-sound'].map((id) => example.assets.find((a) => a.id === id) as JsonObject);
  const assets = project.assets as Json[];
  assets.push({ id: 'guide', kind: 'script', source: 'scripts/guide.ts' });
  for (let c = 0; c < CHAPTERS; c++) {
    for (let s = 0; s < SHEETS; s++) {
      const source = `assets/chapter-${c}-${s}.png`;
      files.set(source, sheet(c * SHEETS + s));
      assets.push({ id: `sheet-${c}-${s}`, kind: 'atlas', source, grid: { cell: [256, 256], columns: 4, frames: 16 } });
    }
    assets.push({ ...song, id: `song-${c}`, tune: { ...(song?.tune as JsonObject), tempo: 100 + c * 5 } }, { ...noise, id: `noise-${c}` });
  }
  (project.scenes as { id: string; name: string; sound?: Json; entities: { id: number; components: JsonObject }[] }[]).forEach((scene, n) => {
    const c = Math.floor(n / SCENES);
    scene.name = `Chapter ${c + 1}, scene ${(n % SCENES) + 1}`;
    scene.sound = { music: `song-${c}` };
    for (const e of scene.entities) {
      if (e.id === 4) e.components.DialoguePlayer = { dialogue: `talk-${n}`, autoplay: false };
      const look = e.components.SpriteRenderer as JsonObject | undefined;
      if (e.id <= 4) continue;
      if (look && e.id % 4 === 0) Object.assign(look, { atlas: `sheet-${c}-${(e.id / 4) % SHEETS}`, frame: e.id % 16 });
      if (e.id % 50 === 0) e.components.SoundSource = { sound: `noise-${c}` };
      if (e.id === 9) e.components.Script = { script: 'guide', props: { seconds: SECONDS, ...(n + 1 < scenes ? { next: `scene-${n + 1}` } : {}) } };
    }
  });
  return { project, files };
}

/** Runs in the page before everything else: counts what the graphics hold, and remembers when each picture was drawn. */
const WATCH = `(() => {
  const held = window.held = { bytes: 0, most: 0 };
  window.drawn = [];
  const gl = WebGL2RenderingContext.prototype;
  const at = { texture: undefined, 34962: undefined, 34963: undefined, 35345: undefined }, sizes = new WeakMap();
  const now = (o, bytes) => { if (!o) return; held.bytes += bytes - (sizes.get(o) ?? 0); held.most = Math.max(held.most, held.bytes); sizes.set(o, bytes); };
  const wrap = (name, before) => { const real = gl[name]; gl[name] = function (...a) { before(a); return real.apply(this, a); }; };
  wrap('bindTexture', ([, t]) => { at.texture = t; });
  wrap('texImage2D', (a) => { if (a.length === 9 && a[1] === 0) now(at.texture, a[3] * a[4] * 4); });
  wrap('texStorage2D', ([, , , w, h]) => now(at.texture, w * h * 4));
  wrap('deleteTexture', ([t]) => now(t, 0));
  wrap('bindBuffer', ([kind, b]) => { at[kind] = b; });
  wrap('bufferData', ([kind, d]) => now(at[kind], typeof d === 'number' ? d : d.byteLength));
  wrap('deleteBuffer', ([b]) => now(b, 0));
  const device = globalThis.GPUDevice?.prototype;
  if (device) {
    const make = (name, bytes) => { const real = device[name]; device[name] = function (d) { const o = real.call(this, d); now(o, bytes(d)); return o; }; };
    make('createTexture', ({ size, format }) => { const [w, h = 1, n = 1] = size.width ? [size.width, size.height, size.depthOrArrayLayers] : size; return w * h * n * (format === 'r8unorm' ? 1 : 4); });
    make('createBuffer', ({ size }) => size);
    for (const { prototype: p } of [GPUTexture, GPUBuffer]) { const real = p.destroy; p.destroy = function () { now(this, 0); return real.call(this); }; }
    const { submit } = GPUQueue.prototype;
    GPUQueue.prototype.submit = function (...a) { draw(); return submit.apply(this, a); };
  }
  const draw = () => { const t = performance.now(); if (t - (drawn.at(-1) ?? 0) > 1) drawn.push(t); };
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) wrap(name, draw);
})()`;

interface Chapter {
  page: number;
  pictures: number;
  processes: number;
}
const MB = 1e6;
const text = (bytes: number): string => `${(bytes / MB).toFixed(1)} MB`;

/** Memory of the browser's processes that is theirs alone, and their share of what they have together. */
async function processes(browser: Browser): Promise<number> {
  const session = await browser.target().createCDPSession();
  const { processInfo } = (await session.send('SystemInfo.getProcessInfo')) as { processInfo: { id: number; type: string }[] };
  await session.detach();
  let sum = 0;
  for (const { id, type } of processInfo) {
    if (type !== 'renderer' && type !== 'GPU') continue;
    try {
      sum += Number(/^Pss:\s+(\d+) kB/m.exec(readFileSync(`/proc/${id}/smaps_rollup`, 'utf8'))?.[1] ?? 0) * 1024;
    } catch {
      // It has ended since, or this is no Linux: the other two numbers are there.
    }
  }
  return sum;
}

async function measure(browser: Browser, page: Page): Promise<Chapter> {
  const own = await page.evaluate(async () => {
    const all = performance as unknown as { measureUserAgentSpecificMemory(): Promise<{ bytes: number }> };
    return (await all.measureUserAgentSpecificMemory()).bytes;
  });
  const pictures = (await page.evaluate('held.bytes')) as number;
  return { page: own, pictures, processes: await processes(browser) };
}

export async function checkLongGame(log: (line: string) => void): Promise<boolean> {
  const { project, files } = longGame();
  const compiled = await compileScripts([{ id: 'guide', file: 'scripts/guide.ts', text: GUIDE }]);
  if (compiled.diagnostics.length > 0) throw new Error(compiled.diagnostics.map((d) => d.message).join('\n'));
  const site = await packForWebsite(
    {
      project: project as unknown as ProjectFile,
      scripts: compiled.scripts.map(({ id, code }) => ({ id, code })),
      files: new Map([...files].filter(([path]) => path.startsWith('assets/'))),
      about: { key: 'longgame', by: '', about: '' },
      cover: { width: 1, height: 1, data: new Uint8Array(4).fill(255) },
    },
    pageParts(),
  );
  const dir = mkdtempSync(join(tmpdir(), 'r32-long-'));
  for (const [path, bytes] of site) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), bytes);
  }
  const asked: string[] = [];
  // Only a page that shares nothing with others may ask how much memory it takes.
  const server = await serve(dir, 0, '127.0.0.1', (path) => {
    asked.push(path);
    return { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' };
  });
  const browser = await puppeteer.launch({
    executablePath: chromePath(),
    headless: true,
    args: [...CHROME_ARGS, '--autoplay-policy=no-user-gesture-required'],
  });
  let good = true;
  const check = (what: string, ok: boolean, detail: string): void => {
    good &&= ok;
    log(`${ok ? 'ok  ' : 'FAIL'} ${what} (${detail})`);
  };
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 640, height: 360 });
    const errors: string[] = [];
    const seen = new Map<string, number>();
    const waits: (() => void)[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
      const scene = /scene (scene-\d+)/.exec(m.text())?.[1];
      if (!scene) return;
      seen.set(scene, performance.now());
      for (const f of waits.splice(0)) f();
    });
    await page.evaluateOnNewDocument(WATCH);
    await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
    await page.waitForSelector('#start .first:enabled', { timeout: 60_000 });
    const before = asked.filter((p) => p.includes('chapter-'));
    check(
      'the pictures of the first chapter are asked for first, and before the game begins only some of the others',
      before.slice(0, SHEETS).every((p) => p.includes('chapter-0-')) && before.length < (CHAPTERS * SHEETS) / 2,
      `${before.length} of ${CHAPTERS * SHEETS}`,
    );
    const total = [...files].reduce((n, [, b]) => n + b.length, 0);
    log(
      `     the game: ${CHAPTERS} chapters of ${SCENES} scenes, ${CHAPTERS * SHEETS} sheets of ${SIDE} x ${SIDE} (${text(CHAPTERS * SHEETS * SIDE * SIDE * 4)} unpacked, ${text(total)} as files)`,
    );
    const inScene = async (n: number): Promise<void> => {
      for (const end = performance.now() + 60_000; !seen.has(`scene-${n}`); ) {
        if (performance.now() > end) throw new Error(`scene ${n} did not begin; ${errors.slice(0, 3).join('; ')}`);
        await Promise.race([new Promise<void>((ok) => waits.push(ok)), new Promise((ok) => setTimeout(ok, 1000))]);
      }
    };
    await page.click('#start .first');
    const chapters: Chapter[] = [];
    const pauses: number[] = [];
    for (let c = 0; c < CHAPTERS; c++) {
      for (let s = 0; s < SCENES; s++) {
        const n = c * SCENES + s;
        await inScene(n);
        if (n === 0) continue;
        // The pictures from a moment before the change until long after it.
        await new Promise((ok) => setTimeout(ok, 1500));
        pauses.push(
          await page.evaluate(() => {
            const last = (window as unknown as { drawn: number[] }).drawn.filter((t) => t > performance.now() - 2500);
            return Math.max(...last.slice(1).map((t, i) => t - (last[i] as number)));
          }),
        );
      }
      await new Promise((ok) => setTimeout(ok, 1000));
      const now = await measure(browser, page);
      chapters.push(now);
      log(`     chapter ${c + 1}: page ${text(now.page)}, pictures ${text(now.pictures)}, processes ${text(now.processes)}`);
    }
    const [second, last] = [chapters[1], chapters.at(-1)] as [Chapter, Chapter];
    for (const [key, what] of [
      ['page', 'the page and its Workers'],
      ['pictures', 'the pictures in the graphics'],
      ['processes', 'the processes of the browser'],
    ] as const)
      check(
        `memory after the last chapter, ${what}: at most a tenth above the second one`,
        last[key] <= second[key] * GROWTH,
        `${text(second[key])}, ${text(last[key])}`,
      );
    const sorted = [...pauses].sort((a, b) => a - b);
    check(
      `no change of a scene stops the picture for more than ${PAUSE} ms`,
      (sorted.at(-1) ?? 0) <= PAUSE,
      `${pauses.length} changes; half of them under ${sorted[sorted.length >> 1]?.toFixed(0)} ms, the longest ${sorted.at(-1)?.toFixed(0)} ms`,
    );
    const pictures = asked.filter((p) => p.includes('chapter-'));
    check(
      'every picture came, and none again and again',
      new Set(pictures).size === CHAPTERS * SHEETS && pictures.length <= CHAPTERS * SHEETS * 1.5,
      `${pictures.length} requests`,
    );
    check('nothing went wrong on the way', errors.length === 0, errors.slice(0, 3).join('; ') || 'no errors');
  } finally {
    await browser.close();
    server.close();
  }
  return good;
}

if (process.argv[1] === fileURLToPath(import.meta.url) && !(await checkLongGame((line) => console.log(line)))) process.exitCode = 1;
