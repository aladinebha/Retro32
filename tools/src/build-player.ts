/**
 * Builds the parts of the page of a published game into `dist/player/`: what `player/src/pack.ts` puts a game together with, in the editor and on
 * the command line.
 *
 *   player.js, player.css   the page
 *   worker.js               the script Worker, the same as everywhere, as a plain script: Chrome starts no module from a text in a page that was
 *                           opened from a folder
 *   measure.js, measure.css for the measuring copy of a game only (`retro32 publish --measure`)
 *   core.wasm               the core
 *   effekseer.js            Effekseer, which only a game with effects takes along
 *   jolt.js                 Jolt Physics, which only a game with loose things takes along
 *   LICENSES.txt            the licences of what is in these files
 *
 * No source maps: they are for making games.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, transform } from 'esbuild';
import { buildEffekseer } from './effekseer-build.ts';
import { pageParts } from './headless/publish-cli.ts';
import { buildJolt } from './jolt-build.ts';
import { writeNotices } from './notices.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
export { pageParts };
const PLAYER_DIR = `${root}dist/player`;

export async function buildPlayer(out = PLAYER_DIR): Promise<Record<string, number>> {
  const wasm = `${root}dist/wasm/retro32_ffi.wasm`;
  if (!existsSync(wasm)) throw new Error('dist/wasm/retro32_ffi.wasm is missing; run `pnpm build:wasm` first');
  mkdirSync(out, { recursive: true });
  const sizes: Record<string, number> = {};
  const built = [];
  for (const [name, entry] of Object.entries({ player: 'player/src/main.ts', worker: 'scripting/src/worker.ts', measure: 'player/src/measure.ts' })) {
    const result = await build({
      entryPoints: [`${root}${entry}`],
      bundle: true,
      format: 'iife',
      target: 'es2022',
      minify: true,
      legalComments: 'none',
      loader: { '.wgsl': 'text', '.vert': 'text', '.frag': 'text' },
      metafile: true,
      write: false,
      logLevel: 'warning',
      define: { R32_TEST_NO_LOCKDOWN: 'false' },
    });
    const text = result.outputFiles[0]?.text ?? '';
    // In a game that is one page, this text stands inside a script element.
    if (/<\/script|<!--/i.test(text)) throw new Error(`${entry} has a text in it that would end the script element of a page`);
    writeFileSync(`${out}/${name}.js`, text);
    sizes[`${name}.js`] = Buffer.byteLength(text);
    built.push(result.metafile);
  }
  for (const [name, from] of Object.entries({ player: 'page.css', measure: 'measure.css' })) {
    const { code } = await transform(readFileSync(`${root}player/src/${from}`, 'utf8'), { loader: 'css', minify: true, target: 'es2022' });
    if (/<\/style/i.test(code)) throw new Error('the styles of the page have a text in them that would end their element');
    writeFileSync(`${out}/${name}.css`, code);
    sizes[`${name}.css`] = Buffer.byteLength(code);
  }
  const jolt = await buildJolt(out);
  sizes['jolt.js'] = jolt.sizes['jolt'] ?? 0;
  built.push(...jolt.built);
  const effekseer = await buildEffekseer(out);
  sizes['effekseer.js'] = effekseer.sizes['effekseer'] ?? 0;
  built.push(...effekseer.built);
  copyFileSync(wasm, `${out}/core.wasm`);
  writeNotices(out, built);
  return sizes;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const sizes = await buildPlayer();
  console.log(
    `player: ${PLAYER_DIR} (${Object.entries(sizes)
      .map(([name, size]) => `${name} ${size} bytes`)
      .join(', ')})`,
  );
}
