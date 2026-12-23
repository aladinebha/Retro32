/**
 * Which pictures a dialogue names that the project does not have, and drawing plain ones for them (`plain-pictures.ts`). A plain picture
 * that nobody has touched gets the faces and the times of day that the story needs later; one that somebody painted on is left alone.
 */
import type { StoryCharacter, StoryPassage } from '@retro32/protocol/story';
import { base64OfBytes, encodePng, type Sheet } from '@retro32/runtime';
import { list, obj, str } from './defs/util.ts';
import { layOutDialogue } from './dialogue-look.ts';
import type { RObject } from './json.ts';
import { drawPerson, drawPlace, type PlainSheet } from './plain-pictures.ts';
import { everyStep, storyOf } from './story-check.ts';

export interface MissingPicture {
  /** The sheet that is missing, or lacks some clips. */
  id: string;
  /** Whose picture it is; undefined for a place. */
  character?: StoryCharacter;
  /** All faces, or kinds of light, that the sheet should have, besides the usual one. */
  clips: string[];
  /** The sheet is there, and only lacks clips. */
  exists: boolean;
}

/** The size that plain pictures have in this game: a place fills its picture, a person stands on the box of the dialogue. */
export function plainSizes(project: RObject): { place: { width: number; height: number }; person: number } {
  const screen = obj(obj(project.settings)?.render2d);
  const [width, height] = [Number(screen?.virtualWidth ?? 320), Number(screen?.virtualHeight ?? 240)];
  const { unit, box } = layOutDialogue({ width, height, lineHeight: 12 });
  return { place: { width: Math.floor(width / unit), height: Math.floor(height / unit) }, person: Math.max(48, Math.round(box.at[1] * 0.88)) };
}

/** The clips of a sheet in the order of their frames, without the usual one and without those for moving mouths. */
const clipsInOrder = (sheet: Sheet): string[] =>
  Object.entries(sheet.clips ?? {})
    .sort(([, a], [, b]) => (a.frames[0] ?? 0) - (b.frames[0] ?? 0))
    .map(([name]) => name)
    .filter((name) => name !== 'normal' && !name.endsWith('-talk'));

/** Draws what is missing. */
export function drawMissing(project: RObject, m: Pick<MissingPicture, 'id' | 'character' | 'clips'>): PlainSheet {
  const { place, person } = plainSizes(project);
  return m.character ? drawPerson(m.character.id, { height: person, color: m.character.color, faces: m.clips }) : drawPlace(m.id, { ...place, clips: m.clips });
}

/** Whether a sheet is what would be drawn for it, to the last pixel: then nobody has painted on it, and it can be drawn again with more clips. */
function isPlain(project: RObject, files: ReadonlyMap<string, string>, sheet: RObject, character: StoryCharacter | undefined): boolean {
  const file = files.get(str(sheet.source) ?? '');
  if (file === undefined) return false;
  const drawn = drawMissing(project, { id: str(sheet.id) ?? '', ...(character ? { character } : {}), clips: clipsInOrder(sheet as unknown as Sheet) });
  return base64OfBytes(encodePng(drawn.picture)) === file;
}

/** The pictures that these passages name and that could be drawn plainly: places first, then the people who are shown (or everybody who speaks, when nobody is). */
export function missingPictures(
  project: RObject,
  files: ReadonlyMap<string, string>,
  passages: readonly StoryPassage[],
  newCharacters: readonly StoryCharacter[],
): MissingPicture[] {
  const assets = new Map(list(project.assets).map((a) => [str(obj(a)?.id) ?? '', obj(a) as RObject]));
  const steps = passages.flatMap((p) => [...everyStep(p.steps)].map((s) => s.step));
  const cast = new Map([...(storyOf(project).characters ?? []), ...newCharacters].map((c) => [c.id, c]));
  const places = new Map<string, Set<string>>();
  const people = new Map<string, Set<string>>();
  const note = (to: Map<string, Set<string>>, id: string, clip: string | undefined): void => {
    const clips = to.get(id) ?? new Set();
    if (clip !== undefined) clips.add(clip);
    to.set(id, clips);
  };
  const shown = new Set(steps.flatMap((s) => (s.type === 'show' ? [s.who] : [])));
  for (const s of steps) {
    if (s.type === 'background' && s.atlas !== undefined) note(places, s.atlas, s.clip);
    if ((s.type === 'say' || s.type === 'show') && s.who !== undefined && (shown.size === 0 || shown.has(s.who))) note(people, s.who, s.face);
  }

  const missing: MissingPicture[] = [];
  const add = (id: string, wanted: ReadonlySet<string>, character?: StoryCharacter): void => {
    const sheet = assets.get(id);
    const who = character ? { character } : {};
    if (!sheet) {
      missing.push({ id, ...who, clips: [...wanted], exists: false });
      return;
    }
    if (sheet.kind !== 'atlas') return;
    const has = Object.keys(obj(sheet.clips) ?? {});
    const more = [...wanted].filter((c) => !has.includes(c));
    if (more.length > 0 && isPlain(project, files, sheet, character))
      missing.push({ id, ...who, clips: [...clipsInOrder(sheet as unknown as Sheet), ...more], exists: true });
  };
  for (const [id, clips] of places) add(id, clips);
  for (const [id, clips] of people) {
    const c = cast.get(id);
    if (c) add(c.atlas ?? c.id, clips, c);
  }
  return missing;
}
