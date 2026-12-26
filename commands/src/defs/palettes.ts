/**
 * Palettes of sprite sheets: the same picture in other colours, worn by a sprite or a tile map. Which colours a sheet has is counted here, so that
 * nobody has to guess them; what a palette does to a picture is `inPalette`, and the core only knows its name.
 */
import { colorsOf, type Sheet } from '@retro32/runtime';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import type { Json, JsonObject, RObject } from '../json.ts';
import { PROJECT_PIXELS, palettePixels, pictureFilesOf, pixelCount, tooManyPixels } from '../pictures.ts';
import type { Schema } from '../schema.ts';
import { findSheet, setOrRemove } from './sprites.ts';
import { ASSET_ID, CLIP_NAME, everyComponents, needTx, obj, pixelsOf, scriptsNaming, str } from './util.ts';

const MAX_PALETTES = 32;
const MAX_SWAPS = 64;
/** How many of a picture's colours are listed. */
const LISTED = 64;
const swapsSchema = (value: Schema, description: string): Schema => ({ type: 'object', additionalProperties: value, description });
const COLOR = S.str({ pattern: '^#[0-9a-fA-F]{6}$' });
const WEARS = ['SpriteRenderer', 'Tilemap2D'] as const;

/** Who wears a palette of a sheet (any palette when `name` is left out). */
function wearers(project: RObject, id: string, name?: string): { who: string; pointer: string; palette: string; scene?: string; entity?: number }[] {
  return WEARS.flatMap((component) =>
    [...everyComponents(project, component)].flatMap(({ components, pointer, who, scene, entity }) => {
      const c = obj(components[component]);
      const palette = str(c?.palette);
      if (c?.atlas !== id || palette === undefined || (name !== undefined && palette !== name)) return [];
      return [{ who, pointer: `${pointer}/${component}/palette`, palette, ...(scene !== undefined && entity !== undefined ? { scene, entity } : {}) }];
    }),
  );
}

export const spriteColors = defineCommand<{ id: string }>({
  name: 'sprite.colors',
  title: 'List the colours of a sprite sheet',
  description:
    `The colours that can be seen in the picture of a sprite sheet, the most used first (at most ${LISTED} are listed), and its palettes: the same picture in other colours ` +
    '(sprite.setPalette). Ask for this before making a palette, which names colours exactly as they are in the picture.',
  scope: 'read',
  params: S.obj({ id: ASSET_ID }),
  result: S.obj({
    colors: S.arr(S.obj({ color: S.str(), pixels: S.int(1) })),
    colorCount: S.int(0, undefined, 'How many different colours there are, also those that are not listed.'),
    palettes: S.arr(
      S.obj({
        name: S.str(),
        colors: swapsSchema(S.str(), 'What each colour of the picture is shown as; a colour that is not here stays as it is.'),
        wornBy: S.arr(S.obj({ who: S.str() }, { scene: S.str(), entity: S.int(1) }), { description: 'At most 100 are listed.' }),
      }),
    ),
  }),
  examples: [{ title: 'The colours of the hero', params: { id: 'hero' } }],
  handler: (ctx, p) => {
    const { asset, sheet } = findSheet(ctx.project, p.id);
    const colors = colorsOf(pixelsOf(ctx, str(asset.source) ?? ''));
    return {
      colors: [...colors].slice(0, LISTED).map(([color, pixels]) => ({ color, pixels })),
      colorCount: colors.size,
      palettes: Object.entries(sheet.palettes ?? {}).map(([name, swaps]) => ({
        name,
        colors: { ...swaps },
        wornBy: wearers(ctx.project, p.id, name)
          .slice(0, 100)
          .map(({ who, scene, entity }): JsonObject => ({ who, ...(scene !== undefined && entity !== undefined ? { scene, entity } : {}) })),
      })),
    };
  },
});

export const spriteSetPalette = defineCommand<{ id: string; name: string; colors: Record<string, string> | null }>({
  name: 'sprite.setPalette',
  title: 'Give a sprite sheet a palette',
  description:
    'Makes (or replaces) a palette of a sprite sheet: which colours of the picture are shown as which others. A sprite or a tile map then wears it with `palette` (component.set), and a script with `entity.sprite.palette = "red"`; ' +
    'one picture gives a hero in blue and one in red. Colours have to be named exactly as they are in the picture (sprite.colors lists them); those that are not in it are listed in `unused`. ' +
    `\`colors\` null deletes the palette (refused while something wears it). A sheet has at most ${MAX_PALETTES} palettes with ${MAX_SWAPS} colours each, and each palette takes as much graphics memory as the picture.`,
  scope: 'edit',
  transactional: true,
  params: S.obj({
    id: ASSET_ID,
    name: CLIP_NAME,
    colors: S.oneOf(swapsSchema(COLOR, 'From a colour of the picture to the one shown, both as #rrggbb.'), { type: 'null' }),
  }),
  result: S.obj({
    unused: S.arr(S.str(), { description: 'Colours of the palette that the picture does not have.' }),
    scripts: S.arr(S.str(), { description: 'After deleting: scripts that have the name in quotes and may ask for it.' }),
  }),
  examples: [{ title: 'A hero in red', params: { id: 'hero', name: 'red', colors: { '#3a6ea5': '#a53a3a' } } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, asset, sheet } = findSheet(ctx.project, p.id);
    const had = sheet.palettes ?? {};
    const known = Object.hasOwn(had, p.name);
    const at = `/assets/${index}/palettes`;
    if (p.colors === null) {
      if (!known) throw noPalette(p.id, p.name, sheet);
      const worn = wearers(ctx.project, p.id, p.name).map((w) => w.who);
      if (worn.length > 0)
        throw new CommandError(
          'INVALID_STATE',
          `palette "${p.name}" is worn by ${worn.slice(0, 5).join(', ')}${worn.length > 5 ? ` and ${worn.length - 5} more` : ''}: give ${worn.length === 1 ? 'it' : 'them'} another one first`,
        );
      const { [p.name]: _gone, ...left } = had;
      setOrRemove(ctx, at, Object.keys(left).length > 0 ? (left as unknown as Json) : undefined);
      ctx.describe(`delete palette "${p.name}" of "${p.id}"`);
      return { unused: [], scripts: scriptsNaming(ctx, p.name) };
    }
    const swaps: Record<string, string> = {};
    for (const [from, to] of Object.entries(p.colors)) {
      if (!/^#[0-9a-f]{6}$/i.test(from)) throw new CommandError('INVALID_PARAMS', `"${from}" is not a colour: write it as #rrggbb`);
      swaps[from.toLowerCase()] = to.toLowerCase();
    }
    const n = Object.keys(swaps).length;
    if (n < 1 || n > MAX_SWAPS) throw new CommandError('INVALID_PARAMS', `a palette changes 1 to ${MAX_SWAPS} colours, and this one has ${n}`);
    if (!known && Object.keys(had).length >= MAX_PALETTES)
      throw new CommandError('LIMIT_EXCEEDED', `sprite sheet "${p.id}" already has ${MAX_PALETTES} palettes, which is the most`);
    const colors = colorsOf(pixelsOf(ctx, str(asset.source) ?? ''));
    if (sheet.palettes) tx.set(`${at}/${p.name}`, swaps);
    else tx.set(at, { [p.name]: swaps });
    const pixels = pixelCount(ctx.files, pictureFilesOf(ctx.project)) + palettePixels(ctx.project, ctx.files);
    if (!known && pixels > PROJECT_PIXELS) throw new CommandError('LIMIT_EXCEEDED', `with this palette ${tooManyPixels(pixels)}`);
    ctx.describe(`${known ? 'change' : 'add'} palette "${p.name}" of "${p.id}"`);
    return { unused: Object.keys(swaps).filter((c) => !colors.has(c)), scripts: [] };
  },
});

export const spriteRenamePalette = defineCommand<{ id: string; name: string; to: string }>({
  name: 'sprite.renamePalette',
  title: 'Rename a palette',
  description:
    'Gives a palette of a sprite sheet another name, also in every sprite and tile map that wears it. Scripts are not changed; the result lists those that may name it.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: ASSET_ID, name: CLIP_NAME, to: CLIP_NAME }),
  result: S.obj({ updated: S.int(0), scripts: S.arr(S.str(), { description: 'Scripts that have the old name in quotes.' }) }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, sheet } = findSheet(ctx.project, p.id);
    const had = sheet.palettes ?? {};
    if (!Object.hasOwn(had, p.name)) throw noPalette(p.id, p.name, sheet);
    if (p.to === p.name) return { updated: 0, scripts: [] };
    if (Object.hasOwn(had, p.to)) throw new CommandError('INVALID_STATE', `sprite sheet "${p.id}" already has a palette "${p.to}"`);
    const worn = wearers(ctx.project, p.id, p.name);
    // Written as a whole, so that the palette keeps its place in the list.
    tx.set(`/assets/${index}/palettes`, Object.fromEntries(Object.entries(had).map(([n, c]) => [n === p.name ? p.to : n, c])) as unknown as Json);
    for (const w of worn) tx.set(w.pointer, p.to);
    ctx.describe(`rename palette "${p.name}" of "${p.id}" to "${p.to}"`);
    return { updated: worn.length, scripts: scriptsNaming(ctx, p.name) };
  },
});

function noPalette(id: string, name: string, sheet: Sheet): CommandError {
  const names = Object.keys(sheet.palettes ?? {});
  return new CommandError(
    'NOT_FOUND',
    `sprite sheet "${id}" has no palette "${name}"; ${names.length > 0 ? `its palettes are: ${names.join(', ')}` : 'it has no palettes yet'}`,
  );
}

export const paletteCommands = [spriteColors, spriteSetPalette, spriteRenamePalette];
