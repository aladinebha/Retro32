/**
 * Puts a published game together, in two forms: as files for a website, and as one page that has everything in it and that somebody opens with a
 * double-click. The editor and the command line both use this, so what they make is the same.
 *
 * What goes out is a page like any other: it runs from any folder, asks nobody else for anything, and holds nothing that is only for making games.
 */
import { encodePng, type ImageData8, type ProjectFile, SceneArt, SceneMap } from '@retro32/runtime';
import { base64OfBytes } from '@retro32/runtime/base64';
import { FILES, type GameInfo, scriptFile } from './info.ts';

/** What the project says about the game when it is given to others. */
export interface AboutGame {
  key: string;
  by?: string;
  about?: string;
}

/** The parts of the page itself, as the build has made them (`tools/src/build-player.ts`). */
export interface PageParts {
  script: string;
  style: string;
  worker: string;
  core: Uint8Array;
  /** The licences of the programs in them. */
  licences: string;
}

export interface GameParts {
  /** The project as the engine reads it. */
  project: ProjectFile;
  scripts: readonly { id: string; code: string }[];
  /** Its pictures, models and sounds, by their path in the project. */
  files: ReadonlyMap<string, Uint8Array>;
  about: AboutGame;
  /** The actions that the game listens to. */
  actions?: readonly string[] | undefined;
  /** The picture of the title page, in the game's own pixels. */
  cover?: ImageData8 | undefined;
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

const inText = (text: string): string => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** JSON in a script element: only `<` can end it. */
const inScript = (value: unknown): string => JSON.stringify(value).replaceAll('<', '\\u003c');

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
}

const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/** A short text that is another one when anything in the files is. */
async function buildOf(files: ReadonlyMap<string, Uint8Array>): Promise<string> {
  const lines = await Promise.all([...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(async ([path, bytes]) => `${path} ${hex(await sha256(bytes))}`));
  return hex(await sha256(utf8(lines.join('\n')))).slice(0, 10);
}

/** The files that the page reads by itself, without those of the page. */
function gameFiles({ project, scripts, files }: GameParts, page: PageParts): Map<string, Uint8Array> {
  const { publish: _ours, ...game } = project as ProjectFile & { publish?: unknown };
  return new Map([
    [FILES.core, page.core],
    [FILES.worker, utf8(page.worker)],
    [FILES.game, utf8(JSON.stringify(game))],
    ...scripts.map((s): [string, Uint8Array] => [scriptFile(s.id), utf8(s.code)]),
    ...[...files].sort(([a], [b]) => (a < b ? -1 : 1)),
  ]);
}

/**
 * What the page may do. On most websites nobody can set headers, so the page says it itself, and the Worker, which is made in the page, has the same
 * rules: no code from anywhere else, and nothing goes out. `own` is where the page's files are.
 */
function rules(own: { script: string; style: string; connect: string; image: string }): string {
  return [
    "default-src 'none'",
    // The Worker imports the scripts of the game from a `blob:` that it has made itself.
    `script-src ${own.script} blob: 'wasm-unsafe-eval'`,
    'worker-src blob:',
    `style-src ${own.style}`,
    `connect-src ${own.connect}`,
    `img-src ${own.image}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** What somebody reads whose browser did not run the script of the page. */
const OLD =
  'This game needs JavaScript and a current version of Chrome, Edge, Firefox or Safari. If you have opened it from a folder on your computer: it only runs on a website. Ask for the single file instead.';

interface PageText {
  title: string;
  about: AboutGame;
  rules: string;
  /** Goes into the head: styles and pictures. */
  head: string;
  cover: string | undefined;
  info: GameInfo;
  /** Goes to the end of the page: the script, and what the page has in it. */
  end: string;
}

function pageText({ title, about, rules, head, cover, info, end }: PageText): string {
  const line = (id: string, text: string | undefined, before = ''): string => (text ? `\n      <p id="${id}">${before}${inText(text)}</p>` : '');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${inText(rules)}" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>${inText(title)}</title>${about.about ? `\n    <meta name="description" content="${inText(about.about)}" />` : ''}
    <meta name="theme-color" content="#060609" />
${head}
  </head>
  <body class="still">
    <div id="stage">
      <canvas id="view" tabindex="0" aria-label="${inText(title)}"></canvas>
      <div id="fingers"></div>
    </div>
    <button id="pause" type="button" hidden></button>
    <main id="title">${cover ? `\n      <img id="cover" src="${cover}" alt="" />` : ''}
      <div id="words">
      <h1>${inText(title)}</h1>${line('by', about.by, 'by ')}${line('about', about.about)}
      <div id="start"><p id="old">${OLD}</p></div>
      </div>
    </main>
    <div id="over" role="dialog" aria-modal="true" hidden></div>
    <p id="note" role="status" hidden></p>
    <script type="application/json" id="game">${inScript(info)}</script>
${end}
  </body>
</html>
`;
}

const sizesOf = (files: ReadonlyMap<string, Uint8Array>): Record<string, number> => Object.fromEntries([...files].map(([path, bytes]) => [path, bytes.length]));

/** The files that have to be there before anything can be seen. */
const firstFiles = ({ project, scripts }: GameParts): string[] =>
  SceneArt.filesOf(project, new SceneMap(project, new Map(scripts.map((s) => [s.id, s.code]))), project.entryScene);

/** The square in the middle of a picture, as the small picture of the page's tab. Every pixel stays a pixel. */
function iconOf(cover: ImageData8, side = 64): ImageData8 {
  const part = Math.min(cover.width, cover.height);
  const [left, top] = [(cover.width - part) >> 1, (cover.height - part) >> 1];
  const data = new Uint8Array(side * side * 4);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const from = ((top + Math.floor((y * part) / side)) * cover.width + left + Math.floor((x * part) / side)) * 4;
      data.set(cover.data.subarray(from, from + 4), (y * side + x) * 4);
    }
  }
  return { width: side, height: side, data };
}

/** The files of a game for a website, by their path. They run from any folder of it. */
export async function packForWebsite(game: GameParts, page: PageParts): Promise<Map<string, Uint8Array>> {
  const files = gameFiles(game, page);
  const beside = new Map([
    ['player.js', utf8(page.script)],
    ['player.css', utf8(page.style)],
    ...(game.cover
      ? ([
          ['cover.png', encodePng(game.cover)],
          ['icon.png', encodePng(iconOf(game.cover))],
        ] as const)
      : []),
  ]);
  const build = await buildOf(new Map([...files, ...beside]));
  const at = (path: string): string => `${path}?v=${build}`;
  const html = pageText({
    title: game.project.name,
    about: game.about,
    rules: rules({ script: "'self'", style: "'self'", connect: "'self'", image: "'self'" }),
    head: `${game.cover ? `    <link rel="icon" href="${at('icon.png')}" />\n` : ''}    <link rel="stylesheet" href="${at('player.css')}" />`,
    cover: game.cover && at('cover.png'),
    info: { key: game.about.key, build, files: sizesOf(files), first: firstFiles(game), ...(game.actions ? { actions: game.actions } : {}) },
    end: `    <script src="${at('player.js')}" defer></script>`,
  });
  return new Map([['index.html', utf8(html)], ...beside, ...files, ['LICENSES.txt', utf8(page.licences)]]);
}

/** A game as one page with everything in it. */
export async function packAsOneFile(game: GameParts, page: PageParts): Promise<string> {
  const files = gameFiles(game, page);
  const build = await buildOf(files);
  const hash = async (text: string): Promise<string> => `'sha256-${base64OfBytes(await sha256(utf8(text)))}'`;
  const picture = (image: ImageData8): string => `data:image/png;base64,${base64OfBytes(encodePng(image))}`;
  // Neither can end its element: the build has checked it.
  const [script, style] = [`\n${page.script}\n`, `\n${page.style}\n`];
  return pageText({
    title: game.project.name,
    about: game.about,
    rules: rules({ script: await hash(script), style: await hash(style), connect: "'none'", image: 'data:' }),
    head: `${game.cover ? `    <link rel="icon" href="${picture(iconOf(game.cover))}" />\n` : ''}    <style>${style}</style>`,
    cover: game.cover && picture(game.cover),
    info: { key: game.about.key, build, files: sizesOf(files), inPage: true, ...(game.actions ? { actions: game.actions } : {}) },
    end: [
      `    <!--\n${page.licences.replaceAll('--', '- -')}\n    -->`,
      ...[...files].map(([path, bytes]) => `    <script type="text/plain" data-file="${inText(path)}">${base64OfBytes(bytes)}</script>`),
      `    <script>${script}</script>`,
    ].join('\n'),
  });
}
