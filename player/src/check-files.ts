/**
 * A last look at the files of a published game, whoever made them: is everything there that is asked for, is something in it that has no business there, and do
 * the places that host games take it.
 */
import { type ProjectFile, resolveBindings } from '@retro32/runtime';
import type { GameInfo } from './info.ts';
import { FILES } from './info.ts';
import { smallPath } from './small-pictures.ts';
import type { Finding } from './try-out.ts';

const MB = 1024 * 1024;
/** What itch.io takes for a game that is played in the browser. */
export const HOST_LIMITS = { files: 1000, bytes: 500 * MB, file: 200 * MB, path: 240 };
/** From here on somebody on a slow line waits for long. */
const HEAVY = { file: 4 * MB, start: 20 * MB, page: 40 * MB };

const size = (bytes: number): string => `${(bytes / MB).toFixed(1)} MB`;
const utf8 = new TextDecoder();
const base = (path: string): string => path.split('?')[0] ?? path;

/** Addresses of other websites in the code of a page. Names of XML languages look like addresses and are none. */
const outside = (text: string): string[] =>
  [...text.matchAll(/(?:\b(?:https?|wss?):|["'(=]\s*)\/\/([\w-]+(?:\.[\w-]+)+)/gi)].map((m) => m[1] as string).filter((host) => host !== 'www.w3.org');

function info(html: string): GameInfo | undefined {
  const text = html.match(/<script type="application\/json" id="game">(.*?)<\/script>/s)?.[1];
  return text === undefined ? undefined : (JSON.parse(text) as GameInfo);
}

export function checkFiles(files: ReadonlyMap<string, Uint8Array>): Finding[] {
  const out: Finding[] = [];
  const say = (code: string, level: Finding['level'], text: string, where?: string): void => void out.push({ code, level, text, ...(where ? { where } : {}) });
  const read = (path: string): string => utf8.decode(files.get(path));

  // -- Is everything there?
  const index = files.has('index.html') ? read('index.html') : '';
  if (!index) say('NO_PAGE', 'stop', 'There is no index.html, which a website opens first.', 'index.html');
  const own = info(index);
  const asked = new Set([...index.matchAll(/\b(?:src|href)="([^"#]+)"/g)].map((m) => base(m[1] as string)).filter((p) => !p.startsWith('data:')));
  for (const path of [...Object.keys(own?.files ?? {}), FILES.core, FILES.worker, FILES.game]) asked.add(path);
  if (files.has(FILES.game)) {
    const project = JSON.parse(read(FILES.game)) as ProjectFile;
    for (const text of resolveBindings(project.settings?.input).warnings) say('KEYS', 'look', `A key or button does nothing. ${text}.`, 'settings.input');
    for (const a of project.assets ?? []) {
      const source = (a as { source?: string }).source;
      if (source?.startsWith('assets/')) asked.add(own?.small && Object.hasOwn(own.small, source) ? smallPath(source) : source);
    }
  }
  for (const path of asked) if (!files.has(path)) say('MISSING', 'stop', `The game asks for ${path}, and it is not there.`, path);
  for (const [path, bytes] of Object.entries(own?.files ?? {}))
    if (files.has(path) && files.get(path)?.length !== bytes) say('CHANGED', 'stop', `${path} is not the file that the page expects.`, path);

  // -- Is something there that should not be?
  for (const [path, bytes] of files) {
    if (path.endsWith('.map')) say('SOURCE_MAP', 'stop', `${path} is only for making games.`, path);
    if (!/\.(html|js|css)$/.test(path)) continue;
    const text = utf8.decode(bytes);
    if (text.includes('sourceMappingURL=')) say('SOURCE_MAP', 'stop', `${path} points to a file that is only for making games.`, path);
    if (text.includes('retro32Play')) say('TEST_SWITCH', 'stop', `${path} has switches for tests in it.`, path);
    const hosts = [...new Set(outside(text))];
    if (hosts.length === 0) continue;
    const script = path.match(/^scripts\/(.+)\.js$/)?.[1];
    if (script)
      say('OUTSIDE', 'look', `The script ${script} names another website (${hosts.join(', ')}). A published game cannot reach it.`, `script:${script}`);
    else say('OUTSIDE', 'stop', `${path} names another website (${hosts.join(', ')}).`, path);
  }

  // -- Do the hosts take it, and does it load in time?
  const total = [...files.values()].reduce((sum, b) => sum + b.length, 0);
  if (files.size > HOST_LIMITS.files) say('TOO_MANY', 'stop', `There are ${files.size} files, and itch.io takes at most ${HOST_LIMITS.files}.`);
  if (total > HOST_LIMITS.bytes) say('TOO_LARGE', 'stop', `The files are ${size(total)} together, and itch.io takes at most ${size(HOST_LIMITS.bytes)}.`);
  for (const [path, bytes] of files) {
    if (path.length > HOST_LIMITS.path)
      say('LONG_NAME', 'stop', `The name of ${path.slice(0, 40)}… is longer than the ${HOST_LIMITS.path} characters that itch.io takes.`, path);
    if (bytes.length > HOST_LIMITS.file)
      say('TOO_LARGE', 'stop', `${path} is ${size(bytes.length)}, and itch.io takes at most ${size(HOST_LIMITS.file)} for one file.`, path);
    else if (bytes.length > HEAVY.file) say('HEAVY', 'look', `${path} is ${size(bytes.length)}. On a slow line it takes long until it is there.`, path);
  }
  if (total > HEAVY.start && total <= HOST_LIMITS.bytes)
    say('HEAVY', 'look', `The game is ${size(total)}. Many players do not wait for more than ${size(HEAVY.start)}.`);
  if (!out.some((f) => f.level === 'stop'))
    say('FILES', 'good', `${files.size} files, ${size(total)}: nothing is missing, and nothing is asked from another website.`);
  return out;
}

/** The same for a game as one page. */
export function checkPage(html: string): Finding[] {
  const out: Finding[] = [];
  const own = info(html);
  const held = new Set([...html.matchAll(/<script type="text\/plain" data-file="([^"]+)">/g)].map((m) => m[1]));
  for (const path of Object.keys(own?.files ?? {}))
    if (!held.has(path.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)))
      out.push({ code: 'MISSING', level: 'stop', text: `${path} is not in the page.`, where: path });
  if (html.length > HEAVY.page)
    out.push({ code: 'HEAVY', level: 'look', text: `The page is ${size(html.length)}. Many mail programs do not take a file of that size.` });
  return out;
}
