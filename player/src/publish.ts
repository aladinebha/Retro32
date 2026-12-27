/**
 * From a project to the files that somebody gives away: the same steps for the editor and the command line. They play the game each in their own way, and
 * leave the rest to this.
 */
import { artFilesOf, type Files, parseReplay, type RObject, soundFilesOf, textOf } from '@retro32/commands';
import type { ImageData8, ProjectFile, ReplayFile } from '@retro32/runtime';
import { checkFiles, checkPage } from './check-files.ts';
import { checkLanguages } from './check-languages.ts';
import { type AboutGame, type PageParts, packAsOneFile, packForWebsite } from './pack.ts';
import { type PackPicture, packPictures } from './small-pictures.ts';
import { type CoverChoice, type Finding, type Play, planPlays, usedActions } from './try-out.ts';

export interface Draft {
  project: RObject;
  files: Files;
  /** Its scripts, compiled. The maps tell in which line of a script the game broke, and are not published. */
  scripts: readonly { id: string; code: string; map?: string }[];
}

/** What the project says about the published game, and which moment is on its title page. */
export type Publish = AboutGame & { cover?: { play: string; step: number } };

const asProject = (draft: Draft): ProjectFile => draft.project as unknown as ProjectFile;
const actionsOf = (draft: Draft): string[] =>
  usedActions(
    asProject(draft),
    draft.scripts.map((s) => s.code),
  );

/** What is to be played before the game is published. */
export function playsOf(draft: Draft): Play[] {
  const recorded = new Map<string, ReplayFile>();
  for (const path of [...draft.files.keys()].sort()) {
    const name = path.match(/^replays\/(.+)\.json$/)?.[1];
    const text = name && textOf(draft.files, path);
    if (!text) continue;
    try {
      recorded.set(name, parseReplay(path, text) as unknown as ReplayFile);
    } catch {
      // The tests of the project say so.
    }
  }
  return planPlays(asProject(draft), actionsOf(draft), recorded);
}

/** The picture for the title page: the moment that was chosen, if the game still has it, and else the one with the most to see. */
export function coverOf(choices: readonly CoverChoice[], wanted: Publish['cover']): CoverChoice | undefined {
  return choices.find((c) => c.play === wanted?.play && c.step === wanted?.step) ?? choices[0];
}

/** The size that itch.io asks for. */
export const SHOP_COVER = [630, 500] as const;

export interface Published {
  /** For a website, by path. */
  files: Map<string, Uint8Array>;
  /** The same game as one page. */
  page: string;
  findings: Finding[];
}

/** The surfaces of models. What is also cut into sprites stays exact. */
function surfacesOf(project: ProjectFile): Set<string> {
  const of = (kind: string): string[] => (project.assets ?? []).filter((a) => a.kind === kind).map((a) => a.source);
  const sheets = new Set(of('atlas'));
  return new Set(of('texture').filter((source) => !sheets.has(source)));
}

/** `pack` makes the pictures smaller; without it every pixel stays as it is. */
export async function publish(draft: Draft, about: AboutGame, cover: ImageData8 | undefined, parts: PageParts, pack?: PackPicture): Promise<Published> {
  const held = [...artFilesOf(draft.project), ...soundFilesOf(draft.project)].flatMap((source): [string, Uint8Array][] => {
    const bytes = draft.files.get(source);
    return bytes instanceof Uint8Array ? [[source, bytes]] : [];
  });
  const { files: packed, small } = pack ? await packPictures(new Map(held), surfacesOf(asProject(draft)), pack) : { files: new Map(held), small: {} };
  const game = {
    project: asProject(draft),
    scripts: draft.scripts.map(({ id, code }) => ({ id, code })),
    files: packed,
    small,
    about,
    actions: actionsOf(draft),
    cover,
  };
  const [files, page] = await Promise.all([packForWebsite(game, parts), packAsOneFile(game, parts)]);
  return { files, page, findings: [...checkLanguages(draft.project), ...checkFiles(files), ...checkPage(page)] };
}
