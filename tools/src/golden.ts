/**
 * Golden-image tests: renders fixed frames of the renderer demo and of the
 * sample games in headless Chrome for each backend and compares them with
 * committed PNGs. The runtime page also replays every file in tests/replays
 * through the script Worker (the WebAssembly core plus the game's scripts) and
 * checks the state hashes recorded for the scripted run, and a short
 * interactive run through the shell page and its sandboxed iframe checks that
 * keyboard, pointer (touch overlay), pause and the shell's controls reach the
 * game.
 *
 *   pnpm golden            compare (exit 1 on failure)
 *   pnpm golden --update   rewrite the golden PNGs
 *
 * Env: CHROME_PATH (default: auto-detected, see chrome.ts), R32_REQUIRE_WEBGPU=1 to fail when
 * WebGPU cannot be initialised instead of reporting it as not verified.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import puppeteer, { type Browser, type Frame, type Page } from 'puppeteer-core';
import { CHROME_ARGS, chromePath } from './chrome.ts';
import { compileExample, writeGame } from './runtime-build.ts';
import { type Site, serveSite } from './site.ts';
import { serve } from './static-server.ts';

export const CASES = [
  { name: '2d-f0', mode: '2d', frame: 0 },
  { name: '2d-f200', mode: '2d', frame: 200 },
  { name: '2d-f600-flipped', mode: '2d', frame: 600 },
  { name: '3d-authentic-f0', mode: '3d', frame: 0, preset: 'authentic-3d-retro' },
  { name: '3d-authentic-f240', mode: '3d', frame: 240, preset: 'authentic-3d-retro' },
  { name: '3d-clean-f240', mode: '3d', frame: 240, preset: 'clean-3d-retro' },
  { name: 'hybrid-f120', mode: 'hybrid', frame: 120, preset: 'authentic-3d-retro' },
] as const;

/**
 * Each 3D style control changed on its own from the authentic preset (the
 * `3d-authentic-f240` case). Every change must visibly alter the image, and
 * both backends must still agree, so each control is proven on both paths.
 */
export const STYLE_TOGGLES = [
  { name: 'snap-off', overrides: { snap: 0 } },
  { name: 'affine-off', overrides: { affine: 0 } },
  { name: 'quantize-off', overrides: { colorBits: 0 } },
  { name: 'dither-off', overrides: { dither: false } },
  { name: 'fog-off', overrides: { fog: false } },
] as const;
const TOGGLE_BASE = { name: '3d-authentic-f240', mode: '3d', frame: 240, preset: 'authentic-3d-retro' } as const;
/** A style control must change at least this fraction of pixels (20x the golden allowance). */
export const MIN_TOGGLE_RATIO = 0.001;

/** Sample game frames: a replay run to `step`, then rendered at interpolation alpha 1. */
export const GAME_CASES = [
  { name: 'game-coin-run-s0', replay: 'coin-run-clear', step: 0 },
  { name: 'game-coin-run-s150', replay: 'coin-run-clear', step: 150 },
  { name: 'game-coin-run-s700-clear', replay: 'coin-run-clear', step: 700 },
  { name: 'game-gem-garden-s0', replay: 'gem-garden-clear', step: 0 },
  { name: 'game-gem-garden-s450', replay: 'gem-garden-clear', step: 450 },
  { name: 'game-gem-garden-s690-clear', replay: 'gem-garden-clear', step: 690 },
  // Tile maps, and parallax layers that repeat: at the start, over the hole in the middle of a jump, and at the end of the level.
  { name: 'game-tile-walk-s0', replay: 'tile-walk', step: 0 },
  { name: 'game-tile-walk-s196', replay: 'tile-walk', step: 196 },
  { name: 'game-tile-walk-s568', replay: 'tile-walk', step: 568 },
  // Texts: half written while the hero jumps because the picture was tapped, and complete.
  { name: 'game-tap-and-read-s40', replay: 'tap-and-read', step: 40 },
  { name: 'game-tap-and-read-s240', replay: 'tap-and-read', step: 240 },
  // A dialogue: in the middle of a line, with choices, at night behind a finished line, with another face, and told by nobody.
  { name: 'game-two-endings-s50', replay: 'two-endings-tea', step: 50 },
  { name: 'game-two-endings-s415', replay: 'two-endings-tea', step: 415 },
  { name: 'game-two-endings-s740', replay: 'two-endings-tea', step: 740 },
  { name: 'game-two-endings-s320', replay: 'two-endings-home', step: 320 },
  { name: 'game-two-endings-s500', replay: 'two-endings-home', step: 500 },
  // Characters of bones and shapes: a person in the middle of a step, a wave, a gallop; and the moment in which the wave turns into standing.
  { name: 'game-walk-wave-run-s20', replay: 'walk-wave-run', step: 20 },
  { name: 'game-walk-wave-run-s107', replay: 'walk-wave-run', step: 107 },
  // Meshes that bend with their bones: straight, a little, and as far as they go.
  { name: 'game-bending-arm-s0', replay: 'bending-arm', step: 0 },
  { name: 'game-bending-arm-s12', replay: 'bending-arm', step: 12 },
  { name: 'game-bending-arm-s30', replay: 'bending-arm', step: 30 },
  // One sheet in three colourings, one map in two, and tiles that show a clip: at its first and at its second frame.
  { name: 'game-other-colours-s0', replay: 'other-colours', step: 0 },
  { name: 'game-other-colours-s20', replay: 'other-colours', step: 20 },
  // On the stairs and at their end: textures in true size beside one that is stretched, and a floor that reaches into the fog.
  { name: 'game-stairs-in-the-fog-s60', replay: 'stairs-in-the-fog', step: 60 },
  { name: 'game-stairs-in-the-fog-s150', replay: 'stairs-in-the-fog', step: 150 },
  // Lamps in the dark, particles and what a script does to the picture; the yard going into a colour; the room coming out of it, and there.
  { name: 'game-from-the-yard-s30', replay: 'from-the-yard', step: 30 },
  { name: 'game-from-the-yard-s60', replay: 'from-the-yard', step: 60 },
  { name: 'game-from-the-yard-s85', replay: 'from-the-yard', step: 85 },
  { name: 'game-from-the-yard-s120', replay: 'from-the-yard', step: 120 },
  // Cinematics: a turned picture that shakes while the bridge comes down, between black bars; the hint after the first press; and one in 3D that leans.
  { name: 'game-the-crossing-s170', replay: 'the-crossing', step: 170 },
  { name: 'game-the-crossing-s450', replay: 'the-crossing', step: 450 },
  { name: 'game-the-crossing-hint', replay: 'the-crossing-skipped', step: 89 },
] as const;

/** The room and the yard of tests/games/atmosphere without any effect: what each effect alone is held against. */
const PLAIN = { vertexSnap: 0, affine: 0, colorBits: 0, dither: 'none' };
const FOUR = ['#102030ff', '#a04030ff', '#60a0a0ff', '#f0e0a0ff'];
interface LookCase {
  name: string;
  /** The game of the scene; the one with the room and the yard when it is left out. */
  game?: string;
  scene: string;
  look?: Record<string, unknown>;
  environment?: object;
  kind?: string;
  /** Drawn with less work than usual (see `Quality` in the renderer). */
  quality?: { maxLines?: number; letterLines?: number; antialias?: boolean | 'after' };
  /** The case that it must look different from. */
  unlike?: string;
  /** Whether its picture is kept, or only compared. */
  kept?: boolean;
}
const DAY = { light: '#ffffffff' };
const effect = (scene: 'room' | 'yard', name: string, look: Record<string, unknown>, environment?: object): LookCase => ({
  name: `look-${scene}-${name}`,
  scene,
  look: { ...PLAIN, ...look },
  ...(environment ? { environment } : {}),
  unlike: `look-${scene}-plain`,
});

const rain = (name: string, more: Partial<LookCase>): LookCase => ({ name: `look-rain-${name}`, game: 'after-the-rain', scene: 'main', kind: '3d', ...more });

const few = (name: string, look: Record<string, unknown>, unlike: string, quality?: LookCase['quality']): LookCase => ({
  name: `look-room-${name}`,
  scene: 'room',
  look: { preset: 'modern', glow: 0.5, ...look },
  quality: { maxLines: 200, letterLines: 480, antialias: 'after', ...quality },
  unlike: `look-${unlike}`,
  kept: true,
});

/** The same two scenes in every look, and with every effect alone. */
export const LOOK_CASES: readonly LookCase[] = [
  { ...effect('room', 'plain', {}), kept: true, unlike: 'look-room-ps1' },
  effect('room', 'window', { output: 'window' }),
  effect('room', 'lines', { lines: 112 }),
  effect('room', 'smooth', { textures: 'smooth' }),
  effect('room', 'antialias', { antialias: true }),
  effect('room', 'pixel-light', { lighting: 'pixel' }),
  effect('room', 'unlit', { lighting: 'unlit' }),
  effect('room', 'hard-shadows', { shadows: 'hard' }),
  { ...effect('room', 'soft-shadows', { shadows: 'soft' }), unlike: 'look-room-hard-shadows' },
  effect('room', 'no-fog', { fog: false }),
  effect('room', 'snap', { vertexSnap: 4 }),
  effect('room', 'affine', { affine: 1 }),
  effect('room', 'few-colours', { colorBits: 3 }),
  { ...effect('room', 'few-colours-dither', { colorBits: 3, dither: 'bayer4' }), unlike: 'look-room-few-colours' },
  effect('room', 'four-colours', { palette: { colors: FOUR } }),
  { ...effect('room', 'nearest-colours', { palette: { colors: FOUR, match: 'nearest' } }), unlike: 'look-room-four-colours' },
  effect('room', 'glow', { glow: 1 }),
  effect('room', 'grain', { grain: 0.3 }),
  effect('room', 'vignette', { vignette: 0.8 }),
  { name: 'look-room-modern', scene: 'room', look: { preset: 'modern' }, unlike: 'look-room-plain', kept: true },
  { name: 'look-room-ps1', scene: 'room', look: { preset: 'ps1' }, unlike: 'look-room-plain', kept: true },
  { name: 'look-room-game-boy', scene: 'room', look: { preset: 'game-boy' }, unlike: 'look-room-plain', kept: true },
  // Few lines, shown on many: edges are smoothed afterwards, and the letters lie over it as fine as the canvas is. With grain that is under them,
  // with colours that are theirs too, with letters that are enlarged themselves; and as it is when there is nothing of all that.
  few('enlarged', { grain: 0.2 }, 'room-modern'),
  few('enlarged-few-colours', { palette: { colors: FOUR } }, 'room-enlarged'),
  few('enlarged-twice', {}, 'room-enlarged', { letterLines: 340 }),
  few('enlarged-as-one', {}, 'room-enlarged-twice', { letterLines: 200, antialias: false }),
  { ...effect('yard', 'plain', {}, DAY), kind: '2d', kept: true, unlike: 'look-yard-dark' },
  { ...effect('yard', 'dark', {}), kind: '2d', kept: true },
  { ...effect('yard', 'window', { output: 'window' }, DAY), kind: '2d' },
  { ...effect('yard', 'smooth', { output: 'window', textures: 'smooth' }, DAY), kind: '2d', unlike: 'look-yard-window' },
  { name: 'look-yard-modern', scene: 'yard', kind: '2d', look: { preset: 'modern', glow: 0.6, vignette: 0.4 }, unlike: 'look-yard-dark', kept: true },
  { name: 'look-yard-game-boy', scene: 'yard', kind: '2d', environment: DAY, look: { preset: 'game-boy' }, unlike: 'look-yard-plain', kept: true },
  // Bent meshes with a lamp and in the shadow of each other, lit at their corners and at each pixel.
  { name: 'look-arms-plain', game: 'bending-arm', scene: 'lamps', kind: '3d', look: PLAIN, unlike: 'look-arms-modern', kept: true },
  { name: 'look-arms-modern', game: 'bending-arm', scene: 'lamps', kind: '3d', look: { preset: 'modern' }, unlike: 'look-arms-plain', kept: true },
  // A wet street that mirrors, a puddle in which another tower stands, a wall that shines by itself, and a blade with a trail.
  rain('dry', { look: PLAIN, environment: { wet: { strength: 0 } }, unlike: 'look-rain-wet' }),
  rain('wet', { look: PLAIN, unlike: 'look-rain-dry', kept: true }),
  rain('flooded', { look: PLAIN, environment: { wet: { strength: 1, puddles: 1 } }, unlike: 'look-rain-wet' }),
  rain('modern', { look: { preset: 'modern' }, unlike: 'look-rain-wet', kept: true }),
  rain('ps1', { look: { preset: 'ps1' }, unlike: 'look-rain-wet' }),
  // A sky that the fog does not reach, and a shade that is blue from above and brown from below.
  rain('evening', { scene: 'evening', look: PLAIN, unlike: 'look-rain-dry', kept: true }),
  // Stone with depth, metal, a wall that the wind moves, and a lamp whose light hangs in the air.
  rain('surfaces', { scene: 'surfaces', look: { ...PLAIN, lighting: 'pixel', textures: 'smooth' }, unlike: 'look-rain-evening', kept: true }),
  // Large textures seen from near, with a fine one laid over them: on a wall and a floor with depth, on a flat wall, on a ball; and a block without it.
  rain('close', { scene: 'close', look: { ...PLAIN, lighting: 'pixel', textures: 'smooth' }, unlike: 'look-rain-surfaces', kept: true }),
  // What is behind it is seen through glass and light, the farther one through the nearer one; and a dark figure with a light along its edge.
  rain('glass', { scene: 'glass', look: { ...PLAIN, lighting: 'pixel', textures: 'smooth' }, unlike: 'look-rain-surfaces', kept: true }),
  rain('glass-ps1', { scene: 'glass', look: { preset: 'ps1' }, unlike: 'look-rain-glass' }),
];
/** The step after which the looks are compared: particles are in the air, and the script of the yard has not changed its light yet. */
const LOOK_STEP = 15;
/** Smoothed edges: WebGL2 draws from the bottom up, so the four places in a pixel that are looked at are not the same ones there. */
const MAX_CROSS_ANTIALIAS_RATIO = 0.01;
/** How closely the two must agree about a case. */
function crossLimit(name: string): number {
  if (/^look-(room-antialias|room-modern|arms-modern|rain-modern)$|^game-from-the-yard-s(85|120)$/.test(name)) return MAX_CROSS_ANTIALIAS_RATIO;
  // The edge of a lamp's shadow: whether a ray is stopped is a yes or a no.
  if (name === 'look-rain-surfaces' || name === 'look-rain-close') return MAX_CROSS_BACKEND_RATIO * 2;
  // The far edge of the floor goes through the middle of a row of pixels, and with so few of them that row is a line that can be seen.
  if (name.startsWith('look-room-enlarged')) return MAX_CROSS_ANTIALIAS_RATIO;
  // A pixel of this picture is four of the others, and so is one that falls on the other side of an edge.
  return name === 'look-room-lines' ? MAX_CROSS_BACKEND_RATIO * 4 : MAX_CROSS_BACKEND_RATIO;
}

const BACKENDS = ['webgl2', 'webgpu'] as const;
/** A pixel differs when any channel differs by more than this. */
export const CHANNEL_TOLERANCE = 2;
/**
 * A case passes when at most this fraction of pixels differ (0.005% = 15
 * pixels at 640x480). Re-runs on the same Chrome are pixel-identical; the
 * small allowance only absorbs SwiftShader noise. A 1-pixel sprite shift,
 * a missing sparkle or a wrong blend mode all exceed it.
 */
export const MAX_DIFF_RATIO = 0.00005;
/** WebGL2 and WebGPU output for the same case must agree this closely. */
export const MAX_CROSS_BACKEND_RATIO = 0.0005;

const root = fileURLToPath(new URL('../../', import.meta.url));
const goldenDir = `${root}tests/golden`;
const outDir = `${root}tests/golden/out`;

export interface Image {
  width: number;
  height: number;
  data: Uint8Array;
}

export function compareImages(a: Image, b: Image): { ratio: number; maxDelta: number; diff: Image } {
  if (a.width !== b.width || a.height !== b.height) return { ratio: 1, maxDelta: 255, diff: a };
  const diff = new Uint8Array(a.data.length);
  let bad = 0;
  let maxDelta = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a.data[i + c]! - b.data[i + c]!));
    maxDelta = Math.max(maxDelta, d);
    const isBad = d > CHANNEL_TOLERANCE;
    if (isBad) bad++;
    const g = (a.data[i]! + a.data[i + 1]! + a.data[i + 2]!) / 12;
    diff[i] = isBad ? 255 : g;
    diff[i + 1] = isBad ? 0 : g;
    diff[i + 2] = isBad ? 0 : g;
    diff[i + 3] = 255;
  }
  return { ratio: bad / (a.width * a.height), maxDelta, diff: { width: a.width, height: a.height, data: diff } };
}

function writePng(path: string, img: Image): void {
  const png = new PNG({ width: img.width, height: img.height });
  png.data = Buffer.from(img.data);
  writeFileSync(path, PNG.sync.write(png));
}

function readPng(path: string): Image | undefined {
  try {
    const png = PNG.sync.read(readFileSync(path));
    return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
  } catch {
    return undefined;
  }
}

interface Rendered {
  width: number;
  height: number;
  rgba: string;
  stats: unknown;
  packetBytes: number;
}

/** Console output that fails a run: errors, page errors and any retro32 warning or GPU error. */
export function isFailureLog(type: string, text: string): boolean {
  if (type === 'error' || type === 'pageerror') return true;
  return text.startsWith('retro32:');
}

async function renderBackend(browser: Browser, url: string, backend: string) {
  const page = await browser.newPage();
  const logs: string[] = [];
  const failures: string[] = [];
  page.on('console', (m) => {
    logs.push(`${m.type()}: ${m.text()}`);
    if (isFailureLog(m.type(), m.text())) failures.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => {
    const text = `pageerror: ${e instanceof Error ? e.message : String(e)}`;
    logs.push(text);
    failures.push(text);
  });
  await page.goto(`${url}?test=1&backend=${backend}`);
  await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
  const error = await page.evaluate('window.retro32Error');
  if (typeof error === 'string') {
    await page.close();
    return { error, logs };
  }
  const diagnostics = await page.evaluate('window.retro32Test.diagnostics()');
  const capture = async (mode: string, frame: number, preset: string, overrides: object = {}): Promise<Image> => {
    const args = [JSON.stringify(mode), frame, JSON.stringify(preset), JSON.stringify(overrides)].join(', ');
    const r = (await page.evaluate(`window.retro32Test.render(${args})`)) as Rendered;
    return { width: r.width, height: r.height, data: new Uint8Array(Buffer.from(r.rgba, 'base64')) };
  };
  const images = new Map<string, Image>();
  for (const c of CASES) images.set(c.name, await capture(c.mode, c.frame, 'preset' in c ? c.preset : 'authentic-3d-retro'));
  const toggles = new Map<string, Image>();
  for (const t of STYLE_TOGGLES) toggles.set(t.name, await capture(TOGGLE_BASE.mode, TOGGLE_BASE.frame, TOGGLE_BASE.preset, t.overrides));
  await page.close();
  return { diagnostics, images, toggles, logs, failures };
}

function watchConsole(page: Awaited<ReturnType<Browser['newPage']>>, logs: string[], failures: string[]): void {
  page.on('console', (m) => {
    logs.push(`${m.type()}: ${m.text()}`);
    if (isFailureLog(m.type(), m.text())) failures.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => {
    const text = `pageerror: ${e instanceof Error ? e.message : String(e)}`;
    logs.push(text);
    failures.push(text);
  });
}

interface ReplayOutcome {
  scripts: number;
  steps: number;
  hashes: { step: number; hash: string }[];
  failures: string[];
  captures: Record<string, Rendered>;
}

/** The game a replay file belongs to, from its project path (`examples/<id>/project.json`). */
export function gameOfReplay(project: string): string {
  const m = /^(?:examples|tests\/games)\/([a-z0-9-]+)\/project\.json$/.exec(project);
  if (!m?.[1]) throw new Error(`replay project path "${project}" is not examples/<id>/project.json or tests/games/<id>/project.json`);
  return m[1];
}

/** The games that only the tests play: they are served beside the built ones. Those with scripts are served from where they are compiled to. */
export async function testGames(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const id of readdirSync(`${root}tests/games`)) {
    out[id] = `${root}tests/games/${id}`;
    if (!hasScripts(`tests/games/${id}/project.json`)) continue;
    writeGame(`${root}dist/test-games`, await compileExample(id, 'tests/games'));
    out[id] = `${root}dist/test-games/game/${id}`;
  }
  return out;
}

/** Whether a game has scripts, which a run of it must then have loaded. */
const hasScripts = (project: string): boolean =>
  (JSON.parse(readFileSync(root + project, 'utf8')) as { assets?: { kind: string }[] }).assets?.some((a) => a.kind === 'script') ?? false;

/** Runs every replay on the runtime page (one backend), in a fresh script Worker each, and captures the `GAME_CASES` frames. */
async function renderGames(browser: Browser, runtimeUrl: string, backend: string) {
  const page = await browser.newPage();
  const logs: string[] = [];
  const failures: string[] = [];
  watchConsole(page, logs, failures);
  await page.goto(`${runtimeUrl}/run.html?test=1&backend=${backend}`);
  await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
  const error = await page.evaluate('window.retro32Error');
  if (typeof error === 'string') {
    await page.close();
    return { error, logs };
  }
  const images = new Map<string, Image>();
  const replays: { name: string; ok: boolean; detail: string }[] = [];
  for (const file of readdirSync(`${root}tests/replays`)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const name = file.replace(/\.json$/, '');
    const replay = JSON.parse(readFileSync(`${root}tests/replays/${file}`, 'utf8')) as { project: string };
    const cases = GAME_CASES.filter((c) => c.replay === name);
    const args = [JSON.stringify(gameOfReplay(replay.project)), JSON.stringify(replay), JSON.stringify(cases.map((c) => c.step))].join(', ');
    const r = (await page.evaluate(`window.retro32Play.replay(${args})`)) as ReplayOutcome;
    replays.push({
      name,
      ok: r.failures.length === 0 && (r.scripts > 0 || !hasScripts(replay.project)),
      detail:
        r.failures.length > 0
          ? r.failures.join('; ')
          : r.scripts === 0 && hasScripts(replay.project)
            ? 'no scripts were loaded, so this run proves nothing about them'
            : `${r.steps} steps with ${r.scripts} script(s) in a Worker; ${r.hashes.length} state hashes and all status checks match the recorded scripted run (final ${r.hashes.at(-1)?.hash})`,
    });
    for (const c of cases) {
      const cap = r.captures[String(c.step)];
      if (cap) images.set(c.name, { width: cap.width, height: cap.height, data: new Uint8Array(Buffer.from(cap.rgba, 'base64')) });
    }
  }
  const looks = new Map<string, Image>();
  for (const { name, game = 'atmosphere', scene, look, environment, kind, quality } of LOOK_CASES) {
    const args = [game, scene, { look, environment, kind, quality }, LOOK_STEP].map((a) => JSON.stringify(a)).join(', ');
    const r = (await page.evaluate(`window.retro32Play.look(${args})`)) as Rendered;
    looks.set(name, { width: r.width, height: r.height, data: new Uint8Array(Buffer.from(r.rgba, 'base64')) });
  }
  await page.close();
  return { images, looks, replays, logs, failures };
}

interface PlayState {
  tick: number;
  paused: boolean;
  status: { player?: number[]; scene?: string };
  tainted?: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The runtime page's frame inside the shell page, once its hooks are ready. */
export async function runtimeFrame(page: Page, runtimeOrigin: string): Promise<Frame> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const frame = page
      .frames()
      .filter((f) => !f.detached && f.url().startsWith(`${runtimeOrigin}/`))
      .at(-1);
    if (frame) {
      await frame.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
      const error = (await frame.evaluate('window.retro32Error')) as unknown;
      if (typeof error === 'string') throw new Error(`the runtime page failed to start: ${error}`);
      return frame;
    }
    await sleep(100);
  }
  throw new Error('the shell page never framed the runtime page');
}

/**
 * Drives the games page like a player: the shell page with the game in its
 * sandboxed iframe (rAF loop running, default backend). Held keys, a jump, the
 * pause key and a drag on the touch overlay's stick reach the game in the
 * frame, and so do the shell's own controls (pause, step, speed, restart,
 * game choice), which travel by `postMessage`.
 */
async function interactiveChecks(browser: Browser, site: Site): Promise<{ rows: string[]; failed: number }> {
  const rows: string[] = [];
  let failed = 0;
  const check = (name: string, ok: boolean, detail: string) => {
    if (!ok) failed++;
    rows.push(`| interactive | ${name} | ${ok ? 'pass' : 'FAIL'} | ${detail.replaceAll('|', '/')} |`);
  };
  const page = await browser.newPage();
  const logs: string[] = [];
  const failures: string[] = [];
  watchConsole(page, logs, failures);
  await page.setViewport({ width: 800, height: 900 });
  await page.goto(`${site.shellOrigin}/play.html?game=coin-run&touch=1&hooks=1`);
  let frame: Frame;
  try {
    frame = await runtimeFrame(page, site.runtimeOrigin);
  } catch (e) {
    check('games page starts', false, e instanceof Error ? e.message : String(e));
    await page.close();
    return { rows, failed };
  }
  const state = async () => {
    const s = (await frame.evaluate('window.retro32Play.state()')) as PlayState | undefined;
    if (!s) throw new Error('no game state');
    return s;
  };
  const x = (s: PlayState) => s.status.player?.[0] ?? Number.NaN;
  const y = (s: PlayState) => s.status.player?.[1] ?? Number.NaN;
  const diag = async () => (await page.$eval('#diag', (e) => e.textContent)) ?? '';

  const s0 = await state();
  await sleep(500);
  const s1 = await state();
  check('the fixed-step loop runs', s1.tick > s0.tick + 10, `tick ${s0.tick} -> ${s1.tick} in 500 ms (wall clock, headless)`);
  await page.keyboard.down('ArrowRight');
  await sleep(600);
  await page.keyboard.up('ArrowRight');
  const s2 = await state();
  check('holding ArrowRight moves the player right', x(s2) > x(s1) + 20, `x ${x(s1).toFixed(1)} -> ${x(s2).toFixed(1)}`);
  await sleep(300);
  const ground = await state();
  await page.keyboard.down('Space');
  await sleep(150);
  const s3 = await state();
  await page.keyboard.up('Space');
  check('Space makes the player jump', y(s3) < y(ground) - 5, `y ${y(ground).toFixed(1)} -> ${y(s3).toFixed(1)} after 150 ms (y grows downwards)`);
  await sleep(1000);
  await page.keyboard.press('KeyP');
  await sleep(100);
  const p0 = await state();
  await sleep(400);
  const p1 = await state();
  check('P pauses the simulation', p0.paused && p1.tick === p0.tick, `paused=${p0.paused}, tick ${p0.tick} -> ${p1.tick} over 400 ms`);
  await page.keyboard.press('KeyP');
  await sleep(300);
  const p2 = await state();
  check('P again resumes it', !p2.paused && p2.tick > p1.tick, `paused=${p2.paused}, tick ${p1.tick} -> ${p2.tick}`);
  const box = await (await frame.$('#view'))?.boundingBox();
  if (box) {
    const before = await state();
    const sx = box.x + box.width * 0.2;
    const sy = box.y + box.height * 0.6;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 60, sy, { steps: 4 });
    await sleep(600);
    await page.mouse.up();
    const after = await state();
    check('dragging the on-screen stick (pointer events) moves the player', x(after) > x(before) + 20, `x ${x(before).toFixed(1)} -> ${x(after).toFixed(1)}`);
  } else {
    check('dragging the on-screen stick (pointer events) moves the player', false, 'canvas not found');
  }

  // The shell's controls reach the game across the origin boundary.
  await page.click('#pause');
  await sleep(300);
  const a = await state();
  await sleep(300);
  const b = await state();
  check(
    "the shell's Pause button pauses the game in the frame",
    a.paused && b.tick === a.tick,
    `paused=${a.paused}, tick ${a.tick} -> ${b.tick}; button reads "${await page.$eval('#pause', (e) => e.textContent)}"`,
  );
  await page.click('#step');
  await sleep(300);
  const c = await state();
  check("the shell's Step button runs exactly one step while paused", c.tick === b.tick + 1 && c.paused, `tick ${b.tick} -> ${c.tick}`);
  await page.click('#pause');
  await sleep(300);
  const d = await state();
  check("the shell's Resume button resumes it", !d.paused && d.tick > c.tick, `paused=${d.paused}, tick ${c.tick} -> ${d.tick}`);
  await page.select('#speed', '2');
  await sleep(1200);
  const speedText = await diag();
  check('the speed menu reaches the game', /running 2×/.test(speedText), speedText.split('\n').find((l) => l.startsWith('game:')) ?? 'no game line');
  await page.select('#speed', '1');
  const beforeRestart = await state();
  await page.click('#restart');
  await sleep(500);
  const afterRestart = await state();
  check(
    'Restart starts a new Worker and a new run',
    afterRestart.tick < beforeRestart.tick,
    `tick ${beforeRestart.tick} -> ${afterRestart.tick}; frame still the same page: ${
      frame.url() ===
      page
        .frames()
        .find((f) => f.url().startsWith(site.runtimeOrigin))
        ?.url()
    }`,
  );
  await page.select('#game', 'gem-garden');
  await sleep(2000);
  const g = await state();
  const gameLine = (await diag()).split('\n').find((l) => l.startsWith('game:')) ?? '';
  check('choosing the other game in the shell loads it in the frame', gameLine.startsWith('game: Gem Garden') && g.tick > 5, gameLine);
  check(
    'console clean during interactive play',
    failures.length === 0,
    failures.length > 0 ? failures.join(' / ') : 'no errors or retro32 warnings (shell page and runtime frame)',
  );
  await page.close();
  return { rows, failed };
}

/** Backend detection and fallback checks (no images involved). */
async function fallbackChecks(browser: Browser, url: string, faultUrl: string): Promise<{ rows: string[]; failed: number }> {
  const rows: string[] = [];
  let failed = 0;
  const probe = async (backend: string, hideWebGpu: boolean, base = url) => {
    const page = await browser.newPage();
    if (hideWebGpu) await page.evaluateOnNewDocument('Object.defineProperty(navigator, "gpu", { value: undefined, configurable: true })');
    await page.goto(`${base}?test=1&backend=${backend}`);
    await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
    const result = (await page.evaluate('({ error: window.retro32Error, diag: window.retro32Test && window.retro32Test.diagnostics() })')) as {
      error?: string;
      diag?: { backend: string; warnings: string[] };
    };
    await page.close();
    return result;
  };
  const check = (name: string, ok: boolean, detail: string) => {
    if (!ok) failed++;
    rows.push(`| fallback | ${name} | ${ok ? 'pass' : 'FAIL'} | ${detail} |`);
  };
  const autoNoGpu = await probe('auto', true);
  check(
    'auto without WebGPU uses WebGL2 and warns',
    autoNoGpu.diag?.backend === 'webgl2' && (autoNoGpu.diag?.warnings.some((w) => w.includes('falling back to WebGL2')) ?? false),
    `backend=${autoNoGpu.diag?.backend}; warnings=${JSON.stringify(autoNoGpu.diag?.warnings)}`,
  );
  const forcedNoGpu = await probe('webgpu', true);
  check('webgpu requested without WebGPU fails loudly', typeof forcedNoGpu.error === 'string', `error=${forcedNoGpu.error}`);
  const broken = await probe('auto', false, faultUrl);
  check(
    'auto with a failing WebGPU pipeline uses WebGL2 and warns',
    broken.diag?.backend === 'webgl2' && (broken.diag?.warnings.some((w) => w.includes('pipeline setup failed')) ?? false),
    `backend=${broken.diag?.backend}; warnings=${JSON.stringify(broken.diag?.warnings?.map((w) => w.slice(0, 120)))}`,
  );
  const brokenForced = await probe('webgpu', false, faultUrl);
  check(
    'webgpu requested with a failing pipeline fails loudly',
    /pipeline setup failed/.test(brokenForced.error ?? ''),
    `error=${brokenForced.error?.slice(0, 160)}`,
  );
  for (const backend of ['webgl2', 'webgpu']) {
    const page = await browser.newPage();
    await page.goto(`${url}?test=1&backend=${backend}`);
    await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
    const cached = (await page.evaluate('window.retro32TargetCacheProbe(12)')) as number;
    await page.close();
    if (cached > 4) failed++;
    rows.push(`| resources | ${backend}: 12 resolutions keep <= 4 cached targets | ${cached <= 4 ? 'pass' : 'FAIL'} | ${cached} cached |`);
  }
  const auto = await probe('auto', false);
  check(
    'auto with WebGPU available uses WebGPU',
    auto.diag?.backend === 'webgpu',
    `backend=${auto.diag?.backend}; warnings=${JSON.stringify(auto.diag?.warnings)}`,
  );
  return { rows, failed };
}

async function main(): Promise<number> {
  const update = process.argv.includes('--update');
  const requireWebGpu = process.env.R32_REQUIRE_WEBGPU === '1';
  mkdirSync(outDir, { recursive: true });
  const site = await serveSite({ shellDir: `${root}demo/dist`, runtimeDir: `${root}dist/runtime`, games: await testGames() });
  const url = `${site.shellOrigin}/`;
  const faultServer = await serve(`${root}dist/test-pages/fault-webgpu`, 0);
  const faultAddr = faultServer.address();
  const faultUrl = `http://127.0.0.1:${typeof faultAddr === 'object' && faultAddr ? faultAddr.port : 0}/`;
  const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, args: CHROME_ARGS });
  const report: string[] = [];
  let failed = 0;
  const results = new Map<string, Map<string, Image>>();
  const toggleResults = new Map<string, Map<string, Image>>();
  const gameResults = new Map<string, Map<string, Image>>();
  const lookResults = new Map<string, Map<string, Image>>();
  try {
    console.log(`browser: ${await browser.version()}`);
    for (const backend of BACKENDS) {
      const r = await renderBackend(browser, url, backend);
      if ('error' in r) {
        const msg = `${backend}: NOT VERIFIED — initialisation failed: ${r.error}`;
        console.log(msg);
        report.push(`| ${backend} | all | not verified | ${r.error} |`);
        if (backend === 'webgl2' || requireWebGpu) failed++;
        continue;
      }
      console.log(`${backend}: ${JSON.stringify(r.diagnostics)}`);
      for (const l of r.logs.filter((x) => !x.startsWith('debug') && !x.includes('GPU stall due to ReadPixels'))) console.log(`  console ${l}`);
      for (const f of r.failures) {
        failed++;
        report.push(`| ${backend} | console | FAIL | ${f.replaceAll('|', '/')} |`);
      }
      if (r.failures.length === 0) report.push(`| ${backend} | console | pass | no errors or retro32 warnings |`);
      results.set(backend, r.images);
      mkdirSync(`${goldenDir}/${backend}`, { recursive: true });
      for (const [name, img] of r.images) {
        const goldenPath = `${goldenDir}/${backend}/${name}.png`;
        writePng(`${outDir}/${backend}-${name}.png`, img);
        if (update) {
          writePng(goldenPath, img);
          report.push(`| ${backend} | ${name} | updated | |`);
          continue;
        }
        const golden = readPng(goldenPath);
        if (!golden) {
          failed++;
          report.push(`| ${backend} | ${name} | FAIL | golden missing |`);
          continue;
        }
        const cmp = compareImages(img, golden);
        const ok = cmp.ratio <= MAX_DIFF_RATIO;
        if (!ok) {
          failed++;
          writePng(`${outDir}/${backend}-${name}-diff.png`, cmp.diff);
        }
        report.push(`| ${backend} | ${name} | ${ok ? 'pass' : 'FAIL'} | ${(cmp.ratio * 100).toFixed(4)}% pixels differ, max channel delta ${cmp.maxDelta} |`);
      }
      toggleResults.set(backend, r.toggles);
      const g = await renderGames(browser, site.runtimeOrigin, backend);
      if ('error' in g) {
        failed++;
        report.push(`| ${backend} | games page | FAIL | ${g.error} |`);
        continue;
      }
      for (const f of g.failures) {
        failed++;
        report.push(`| ${backend} | games console | FAIL | ${f.replaceAll('|', '/')} |`);
      }
      if (g.failures.length === 0) report.push(`| ${backend} | games console | pass | no errors or retro32 warnings |`);
      for (const rr of g.replays) {
        if (!rr.ok) failed++;
        report.push(`| ${backend} | replay ${rr.name} (scripts in a Worker, in Chrome) | ${rr.ok ? 'pass' : 'FAIL'} | ${rr.detail.replaceAll('|', '/')} |`);
      }
      gameResults.set(backend, g.images);
      for (const c of GAME_CASES) {
        const img = g.images.get(c.name);
        if (!img) {
          failed++;
          report.push(`| ${backend} | ${c.name} | FAIL | no capture |`);
          continue;
        }
        const goldenPath = `${goldenDir}/${backend}/${c.name}.png`;
        writePng(`${outDir}/${backend}-${c.name}.png`, img);
        if (update) {
          writePng(goldenPath, img);
          report.push(`| ${backend} | ${c.name} | updated | |`);
          continue;
        }
        const golden = readPng(goldenPath);
        if (!golden) {
          failed++;
          report.push(`| ${backend} | ${c.name} | FAIL | golden missing |`);
          continue;
        }
        const cmp = compareImages(img, golden);
        const ok = cmp.ratio <= MAX_DIFF_RATIO;
        if (!ok) {
          failed++;
          writePng(`${outDir}/${backend}-${c.name}-diff.png`, cmp.diff);
        }
        report.push(`| ${backend} | ${c.name} | ${ok ? 'pass' : 'FAIL'} | ${(cmp.ratio * 100).toFixed(4)}% pixels differ, max channel delta ${cmp.maxDelta} |`);
      }
      lookResults.set(backend, g.looks);
      for (const c of LOOK_CASES) {
        const img = g.looks.get(c.name)!;
        writePng(`${outDir}/${backend}-${c.name}.png`, img);
        const other = c.unlike ? g.looks.get(c.unlike) : undefined;
        if (other) {
          const { ratio } = compareImages(img, other);
          if (ratio < MIN_TOGGLE_RATIO) failed++;
          report.push(
            `| ${backend} | ${c.name} | ${ratio >= MIN_TOGGLE_RATIO ? 'pass' : 'FAIL'} | ${(ratio * 100).toFixed(4)}% pixels change vs ${c.unlike} (minimum ${(MIN_TOGGLE_RATIO * 100).toFixed(1)}%) |`,
          );
        }
        if (!c.kept) continue;
        const goldenPath = `${goldenDir}/${backend}/${c.name}.png`;
        if (update) {
          writePng(goldenPath, img);
          report.push(`| ${backend} | ${c.name} | updated | |`);
          continue;
        }
        const golden = readPng(goldenPath);
        const cmp = golden ? compareImages(img, golden) : undefined;
        const ok = cmp !== undefined && cmp.ratio <= MAX_DIFF_RATIO;
        if (!ok) failed++;
        if (cmp && !ok) writePng(`${outDir}/${backend}-${c.name}-diff.png`, cmp.diff);
        report.push(
          `| ${backend} | ${c.name} | ${ok ? 'pass' : 'FAIL'} | ${cmp ? `${(cmp.ratio * 100).toFixed(4)}% pixels differ, max channel delta ${cmp.maxDelta}` : 'golden missing'} |`,
        );
      }
      const base = r.images.get(TOGGLE_BASE.name);
      for (const [name, img] of r.toggles) {
        writePng(`${outDir}/${backend}-style-${name}.png`, img);
        const ratio = base ? compareImages(img, base).ratio : 0;
        const ok = ratio >= MIN_TOGGLE_RATIO;
        if (!ok) failed++;
        report.push(
          `| ${backend} | style ${name} | ${ok ? 'pass' : 'FAIL'} | ${(ratio * 100).toFixed(4)}% pixels change vs ${TOGGLE_BASE.name} (minimum ${(MIN_TOGGLE_RATIO * 100).toFixed(1)}%) |`,
        );
      }
    }
    const ia = await interactiveChecks(browser, site);
    report.push(...ia.rows);
    failed += ia.failed;
    const fb = await fallbackChecks(browser, url, faultUrl);
    report.push(...fb.rows);
    failed += fb.failed;
    // Both backends implement the same observable contract (master prompt section 13).
    const gl = results.get('webgl2');
    const gpu = results.get('webgpu');
    if (gl && gpu) {
      for (const c of CASES) {
        const cmp = compareImages(gl.get(c.name)!, gpu.get(c.name)!);
        writePng(`${outDir}/cross-${c.name}-diff.png`, cmp.diff);
        const ok = cmp.ratio <= MAX_CROSS_BACKEND_RATIO;
        if (!ok) failed++;
        report.push(
          `| webgl2 vs webgpu | ${c.name} | ${ok ? 'pass' : 'FAIL'} | ${(cmp.ratio * 100).toFixed(4)}% pixels differ, max channel delta ${cmp.maxDelta} |`,
        );
      }
    }
    const glGames = gameResults.get('webgl2');
    const gpuGames = gameResults.get('webgpu');
    if (glGames && gpuGames) {
      for (const c of GAME_CASES) {
        const a = glGames.get(c.name);
        const b = gpuGames.get(c.name);
        if (!a || !b) continue;
        const cmp = compareImages(a, b);
        writePng(`${outDir}/cross-${c.name}-diff.png`, cmp.diff);
        const ok = cmp.ratio <= crossLimit(c.name);
        if (!ok) failed++;
        report.push(
          `| webgl2 vs webgpu | ${c.name} | ${ok ? 'pass' : 'FAIL'} | ${(cmp.ratio * 100).toFixed(4)}% pixels differ, max channel delta ${cmp.maxDelta} |`,
        );
      }
    }
    const glLooks = lookResults.get('webgl2');
    const gpuLooks = lookResults.get('webgpu');
    if (glLooks && gpuLooks) {
      for (const c of LOOK_CASES) {
        const cmp = compareImages(glLooks.get(c.name)!, gpuLooks.get(c.name)!);
        writePng(`${outDir}/cross-${c.name}-diff.png`, cmp.diff);
        const ok = cmp.ratio <= crossLimit(c.name);
        if (!ok) failed++;
        report.push(
          `| webgl2 vs webgpu | ${c.name} | ${ok ? 'pass' : 'FAIL'} | ${(cmp.ratio * 100).toFixed(4)}% pixels differ, max channel delta ${cmp.maxDelta} |`,
        );
      }
    }
    const glToggles = toggleResults.get('webgl2');
    const gpuToggles = toggleResults.get('webgpu');
    if (glToggles && gpuToggles) {
      for (const t of STYLE_TOGGLES) {
        const cmp = compareImages(glToggles.get(t.name)!, gpuToggles.get(t.name)!);
        const ok = cmp.ratio <= MAX_CROSS_BACKEND_RATIO;
        if (!ok) failed++;
        report.push(
          `| webgl2 vs webgpu | style ${t.name} | ${ok ? 'pass' : 'FAIL'} | ${(cmp.ratio * 100).toFixed(4)}% pixels differ, max channel delta ${cmp.maxDelta} |`,
        );
      }
    }
  } finally {
    await browser.close();
    await site.close();
    faultServer.close();
  }
  const table = ['| backend | case | result | detail |', '|---|---|---|---|', ...report].join('\n');
  writeFileSync(`${outDir}/report.md`, `${table}\n`);
  console.log(table);
  return failed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const failed = await main();
  if (failed > 0) {
    console.error(`${failed} golden check(s) failed`);
    process.exit(1);
  }
}
