/**
 * The texts of a language as a table for a spreadsheet, and back; and the files of a recording session, which say by their names which line they are.
 * Nothing here touches the project.
 */
import type { TranslatedText } from '@retro32/protocol/texts';

/** What the columns are called, in the order in which they are written. They are found by these names, so nobody has to keep the order. */
const COLUMNS = ['key', 'where', 'who', 'text', 'translation'] as const;

export interface TableLine {
  key: string;
  where: string;
  who?: string | undefined;
  text: string;
  translation?: string | undefined;
}

/** A spreadsheet takes a cell that begins like this for a formula: a mark in front says that it is words. Somebody's own mark gets a second one. */
const LIKE_A_FORMULA = /^'*[=+\-@\t\r]/;
const guarded = (cell: string): string => (LIKE_A_FORMULA.test(cell) ? `'${cell}` : cell);
const bare = (cell: string): string => (cell.startsWith("'") && LIKE_A_FORMULA.test(cell) ? cell.slice(1) : cell);

/** What a spreadsheet of this language expects between two cells: where a number has a comma, it is a semicolon. */
export const separatorFor = (locale?: string): string => (new Intl.NumberFormat(locale).format(1.5).includes(',') ? ';' : ',');

/** Rows as a file that a spreadsheet opens, with the mark at the beginning that says how its letters are written. */
export function csvOf(rows: readonly (readonly string[])[], separator: string): string {
  const cell = (text: string): string => {
    const safe = guarded(text);
    return /[",;\t\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return `\uFEFF${rows.map((row) => row.map(cell).join(separator)).join('\r\n')}\r\n`;
}

export const tableOf = (lines: readonly TableLine[], separator: string): string =>
  csvOf([COLUMNS, ...lines.map((l) => COLUMNS.map((c) => l[c] ?? ''))], separator);

/** The cells of a file, whatever stands between them. */
export function rowsOf(text: string): string[][] {
  const from = text.startsWith('\uFEFF') ? 1 : 0;
  const head = text.slice(from, text.indexOf('\n', from) < 0 ? undefined : text.indexOf('\n', from));
  const many = (s: string): number => head.split(s).length;
  const separator = [';', '\t'].reduce((best, s) => (many(s) > many(best) ? s : best), ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = (): void => {
    row.push(bare(cell));
    cell = '';
    if (row.some((c) => c !== '')) rows.push(row);
    row = [];
  };
  for (let i = from; i < text.length; i++) {
    const c = text[i] as string;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === separator) {
      row.push(bare(cell));
      cell = '';
    } else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  endRow();
  return rows;
}

/** The words of a file. A spreadsheet may save them in the old way of Windows: then letters that Western Europe does not have are lost already. */
export function wordsOf(bytes: Uint8Array): { text: string; old: boolean } {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes), old: false };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), old: false };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), old: true };
  }
}

export interface Brought {
  /** What to write, by the keys of the texts. */
  lines: { [key: string]: { text: string; of: string } };
  /** Made from words that the game does not have any more. */
  changed: number;
  /** Rows whose text is not in the game. */
  unknown: string[];
  /** Texts for which there is no room, with how many characters there are. */
  long: string[];
}

/** What a table says that the language does not have yet. Throws when it is another table. */
export function fromTable(
  rows: readonly (readonly string[])[],
  texts: ReadonlyMap<string, { text: string; most: number }>,
  has: Readonly<Record<string, TranslatedText>>,
): Brought {
  const names = (rows[0] ?? []).map((c) => c.trim().toLowerCase());
  const [key, text, translation] = (['key', 'text', 'translation'] as const).map((c) => names.indexOf(c)) as [number, number, number];
  if (key < 0 || translation < 0) throw new Error('The first row has to name the columns "key" and "translation", as it does in a table that was saved here.');
  const out: Brought = { lines: {}, changed: 0, unknown: [], long: [] };
  for (const row of rows.slice(1)) {
    const id = (row[key] ?? '').trim();
    const words = (row[translation] ?? '').replace(/\s+$/, '');
    if (id === '' || words.trim() === '') continue;
    const now = texts.get(id);
    if (!now) {
      out.unknown.push(id);
      continue;
    }
    if (words.length > now.most) {
      out.long.push(id);
      continue;
    }
    // A cell loses the spaces at its end in some spreadsheets: that is no other text.
    const was = text < 0 ? now.text : (row[text] ?? '');
    const of = was.trim() === now.text.trim() || was === '' ? now.text : was;
    const old = Object.hasOwn(has, id) ? has[id] : undefined;
    if (old?.text === words && old.of === of) continue;
    if (of !== now.text) out.changed++;
    out.lines[id] = { text: words, of };
  }
  return out;
}

/** Which line a file is the recording of: its name is the id of the line, and what programs put behind it does not matter ("hello.a3f2k (2).wav"). */
export function lineOfFile(name: string, lines: ReadonlySet<string>): string | undefined {
  let id = name.toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '');
  if (lines.has(id)) return id;
  id = id.replace(/^([a-z0-9_-]+\.[0-9a-z]{5})[^0-9a-z].*$/, '$1');
  return lines.has(id) ? id : undefined;
}

/** What the recording of a line is called among the assets: "fr-hello-a3f2k". */
export function recordingId(line: string, language: string | undefined, taken: ReadonlySet<string>): string {
  const [dialogue = '', own = ''] = line.toLowerCase().split('.');
  const front = language === undefined ? '' : `${language}-`;
  const base = `${front}${dialogue.replace(/[^a-z0-9_-]+/g, '-')}`.slice(0, 63 - own.length - 4);
  let id = `${base}-${own}`;
  for (let n = 2; taken.has(id); n++) id = `${base}-${own}-${n}`;
  return id;
}
