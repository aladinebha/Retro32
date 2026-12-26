/** The look of the editor comes from `tokens.css` (ADR 0039): nothing else in the editor writes a colour, letters, a corner or a time of its own. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { INK, LETTERS } from './ink.ts';

const src = fileURLToPath(new URL('../', import.meta.url));
const read = (file: string): string => readFileSync(src + file, 'utf8');
const files = readdirSync(src, { recursive: true }).map((f) => String(f).replaceAll('\\', '/'));
const tokens = read('ui/tokens.css');
/** Without comments, which may say what they like; the lines stay where they are. */
const bare = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));

interface Declaration {
  where: string;
  name: string;
  value: string;
}
const sheets = files.filter((f) => f.endsWith('.css') && f !== 'ui/tokens.css');
const declarations: Declaration[] = sheets.flatMap((file) =>
  [...bare(read(file)).matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)].map((m) => ({
    where: `${file}:${bare(read(file)).slice(0, m.index).split('\n').length}`,
    name: m[1] as string,
    value: (m[2] as string).trim(),
  })),
);
const bad = (names: RegExp, wrong: (value: string) => boolean): string[] =>
  declarations.filter((d) => names.test(d.name) && wrong(d.value)).map((d) => `${d.where} ${d.name}: ${d.value}`);
/** The value without what it takes from the tokens. */
const own = (value: string): string => value.replace(/var\(--[a-z0-9-]+\)/g, '');

test('there are style sheets to look at', () => {
  assert.ok(sheets.length >= 3 && declarations.length > 800, `${declarations.length} declarations in ${sheets.join(', ')}`);
});

test('no style sheet writes a colour of its own', () => {
  const words = /\b(white|black|red|green|blue|gr[ae]y|yellow|orange|pink|purple)\b/;
  assert.deepEqual(
    bad(/./, (v) => /#[0-9a-f]{3,8}\b|\b(rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\(/i.test(own(v))),
    [],
  );
  assert.deepEqual(
    bad(/color|background|border|outline|shadow|fill|stroke/, (v) => words.test(own(v))),
    [],
  );
});

test('letters have one of the sizes, fonts and weights of the tokens', () => {
  assert.deepEqual(
    bad(/^font-size$/, (v) => !/^(var\(--type-[a-z-]+\)|inherit)$/.test(v)),
    [],
  );
  assert.deepEqual(
    bad(/^font-family$/, (v) => !/^(var\(--(font|mono)\)|inherit)$/.test(v)),
    [],
  );
  assert.deepEqual(
    bad(/^font-weight$/, (v) => !/^var\(--(regular|medium|semibold)\)$/.test(v)),
    [],
  );
  assert.deepEqual(
    bad(/^font$/, (v) => v !== 'inherit' && !/^(var\(--(regular|medium|semibold)\) )?var\(--type-[a-z-]+\)( ?\/ ?[\d.]+)? var\(--(font|mono)\)$/.test(v)),
    [],
  );
});

test('spaces, corners and times are those of the tokens', () => {
  // What is one pixel is a line and not a space; 100% and auto measure something else.
  const spaces = (v: string): boolean => [...own(v).matchAll(/(-?[\d.]+)(px|rem|em)\b/g)].some((m) => Math.abs(Number(m[1])) > 1);
  assert.deepEqual(
    bad(/^((row-|column-)?gap|(padding|margin)(-[a-z-]+)?)$/, (v) => spaces(v.replace(/(calc|clamp|min|max)\(.*\)/g, ''))),
    [],
  );
  assert.deepEqual(
    bad(/radius$/, (v) => !/^(0|50%|inherit)$/.test(own(v).trim()) && own(v).replace(/\b0\b/g, '').trim() !== ''),
    [],
  );
  assert.deepEqual(
    bad(/^(transition|animation)(-duration)?$/, (v) => /[\d.]+m?s\b/.test(own(v))),
    [],
  );
});

test('every token that is used exists', () => {
  const known = new Set([...tokens.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const unknown = files
    .filter((f) => /\.(css|tsx?)$/.test(f) && !/\.test\./.test(f))
    .flatMap((f) => {
      const text = bare(read(f));
      const here = new Set([...text.matchAll(/(--[a-z0-9-]+)['"]?\s*:/g)].map((m) => m[1]));
      return [...text.matchAll(/var\((--[a-z0-9-]+)/g)].filter((m) => !known.has(m[1]) && !here.has(m[1])).map((m) => `${f} ${m[1]}`);
    })
    .filter((u) => !SET_IN_CODE.has(u.split(' ')[1] as string));
  assert.deepEqual(unknown, []);
});
/** Set on an element by the code, which knows the number. */
const SET_IN_CODE = new Set(['--all', '--step']);

/** What is data of the game and not the look of the editor: white, the tint that changes nothing, and the colours a thing or a person begins with. */
const DATA = new Set(['schema-form.tsx', 'story.tsx', 'character-model.ts', 'character-panel.tsx', 'presets.ts', 'sheet-colors.ts']);

test('the code writes no colour and no size of letters of its own, but for the colours that a game begins with', () => {
  const found = files
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|test-kit/.test(f) && f !== 'ui/ink.ts' && !DATA.has(f))
    .flatMap((f) =>
      bare(read(f))
        .split('\n')
        .flatMap((line, i) => {
          const code = line.replace(/(^|\s)\/\/.*$/, '');
          return /['"`]#[0-9a-f]{3,8}['"`]|\brgba?\(\d|\bhsla?\(|font(Size)?\s*[:=]\s*['"`][^'"`$]*\d+px/i.test(code) ? [`${f}:${i + 1} ${code.trim()}`] : [];
        }),
    );
  assert.deepEqual(found, []);
});

test('what is drawn on a canvas has the colours and sizes that the page has', () => {
  const value = (name: string): string | undefined => new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)?.[1];
  const same: [keyof typeof INK, string][] = [
    ['stage', 'stage'],
    ['field', 'field'],
    ['text', 'text'],
    ['second', 'second'],
    ['berry', 'berry'],
    ['ice', 'ice'],
    ['onLight', 'on-light'],
    ['good', 'good'],
    ['look', 'look'],
    ['broken', 'broken'],
  ];
  for (const [ink, name] of same) assert.equal(INK[ink], value(name), name);
  assert.equal(`${LETTERS.small}px`, value('type-small'));
  assert.equal(`${LETTERS.key}px`, value('type-key'));
});

/** The contrast of two colours, as WCAG 2 has it. */
function contrast(a: string, b: string): number {
  const light = (hex: string): number => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test('letters can be read on every surface they stand on, and what shows a control can be seen', () => {
  const of = (name: string): string => new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`).exec(tokens)?.[1] as string;
  const surfaces = ['stage', 'ground', 'panel', 'field', 'raised'];
  for (const s of surfaces)
    for (const t of ['text', 'second', 'quiet', 'light-berry', 'good', 'look', 'broken']) assert.ok(contrast(of(t), of(s)) >= 4.5, `${t} on ${s}`);
  for (const t of ['text', 'second']) assert.ok(contrast(of(t), of('chosen')) >= 4.5, `${t} on chosen`);
  for (const b of ['berry', 'berry-hover']) assert.ok(contrast(of('on-berry'), of(b)) >= 4.5, b);
  for (const track of ['camera', 'people', 'words', 'sound', 'world', 'events']) assert.ok(contrast(of('text'), of(`track-${track}`)) >= 4.5, track);
  for (const c of ['code-word', 'code-text', 'code-type', 'quiet']) assert.ok(contrast(of(c), of('panel')) >= 4.5, c);
  for (const s of ['ground', 'panel', 'field']) assert.ok(contrast(of('edge'), of(s)) >= 3, `edge on ${s}`);
  for (const s of surfaces) assert.ok(contrast(of('light-berry'), of(s)) >= 3, `the frame of what has the keyboard, on ${s}`);
});
