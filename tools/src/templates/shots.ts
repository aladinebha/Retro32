/** Pictures of a running template: the real runtime page plays a replay in Chrome, and what it draws after some steps is kept. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ImageData8, ReplayFile } from '@retro32/runtime';
import puppeteer from 'puppeteer-core';
import { CHROME_ARGS, chromePath } from '../chrome.ts';
import { compileExample, root, writeGame } from '../runtime-build.ts';
import { serveSite } from '../site.ts';

interface Shot {
  width: number;
  height: number;
  rgba: string;
}

/** What the game looks like after each of these steps. Needs `pnpm build:demo`. */
export async function shoot(id: string, replay: Omit<ReplayFile, 'project'>, steps: readonly number[]): Promise<Map<number, ImageData8>> {
  const out = mkdtempSync(join(tmpdir(), 'r32-shots-'));
  writeGame(out, await compileExample(id));
  const site = await serveSite({ shellDir: `${root}demo/dist`, runtimeDir: `${root}dist/runtime`, games: { [id]: `${out}/game/${id}` } });
  const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, args: CHROME_ARGS });
  try {
    const page = await browser.newPage();
    await page.goto(`${site.runtimeOrigin}/run.html?test=1&backend=webgl2`);
    await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
    // Its hashes are not asked for: this is for pictures of a game that is still being made, too.
    const wanted = { ...replay, project: `examples/${id}/project.json`, hashes: [], checks: [] };
    const args = [id, wanted, steps].map((a) => JSON.stringify(a)).join(', ');
    const { captures } = (await page.evaluate(`window.retro32Play.replay(${args})`)) as { captures: Record<string, Shot> };
    return new Map(
      Object.entries(captures).map(([step, c]) => [
        Number(step),
        { width: c.width, height: c.height, data: new Uint8Array(Buffer.from(c.rgba, 'base64')) } as ImageData8,
      ]),
    );
  } finally {
    await browser.close();
    await site.close();
  }
}
