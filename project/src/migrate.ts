/**
 * Older projects, brought to the newest version one step at a time. A step gets the project as the version before it wrote it, and returns it as
 * the next one expects it; nothing else in the program has to know the older versions. What a project does when it is played stays the same, down to
 * the hash of its state: the tests play every recorded game before and after.
 */
import { madeByNewer, SCHEMA_VERSION } from '@retro32/protocol/project-validate';
import type { Story } from '@retro32/protocol/story';
import { lacksIds, nameStory } from './lines.ts';
import { declarationsFor, type ProjectParts, usesInProject, usesInScript } from './variables.ts';

export interface OpenedProject {
  project: ProjectParts;
  /** The version that the file had, when it was an older one. */
  from?: number;
}

type Step = (project: ProjectParts, files: ReadonlyMap<string, string>) => ProjectParts;

/** Version 2 declares its variables, and its lines and choices have ids. */
const toVersion2: Step = (project, files) => {
  const story = structuredClone(project.story) as Story | undefined;
  if (story?.dialogues) nameStory(story.dialogues);
  const scripts = [...files].filter(([path]) => path.startsWith('scripts/')).map(([path, text]) => usesInScript(text, path));
  const variables = declarationsFor(
    [...usesInProject(project), ...scripts.flatMap((s) => s.uses)],
    scripts.flatMap((s) => s.madeUp),
  );
  // The new members stand where a reader looks for them.
  const { schemaVersion: _, engineVersion, id, name, kind, settings, assets, story: __, ...rest } = project;
  const head = { schemaVersion: 2, engineVersion, id, name, kind, settings };
  return { ...head, ...(variables.length > 0 ? { variables } : {}), ...(assets === undefined ? {} : { assets }), ...(story ? { story } : {}), ...rest };
};

/** A project that somebody wrote by hand may have lines without ids. They are made from the words, so they are the same ones every time it is opened. */
function withLineIds(project: ProjectParts): ProjectParts {
  const story = project.story as Story | undefined;
  if (!story?.dialogues?.some((d) => lacksIds(d.passages))) return project;
  const named = structuredClone(story);
  nameStory(named.dialogues ?? []);
  return { ...project, story: named };
}

/** What leads from each version to the next one. */
const STEPS: Readonly<Record<number, Step>> = { 1: toVersion2 };

/**
 * A valid project of any version as one of the newest version. `files` are its other files by path, of which the scripts are read. One of a version
 * that this program does not know yet is refused.
 */
export function toNewest(project: ProjectParts, files: ReadonlyMap<string, string>): OpenedProject {
  const from = project.schemaVersion;
  if (typeof from !== 'number') return { project };
  if (from === SCHEMA_VERSION) return { project: withLineIds(project) };
  if (from > SCHEMA_VERSION) throw new RangeError(`This project's schemaVersion ${madeByNewer(from)}`);
  let now = project;
  for (let v = from; v < SCHEMA_VERSION; v++) {
    const step = STEPS[v];
    if (!step) throw new RangeError(`there is no way from version ${v} of the project format to version ${v + 1}`);
    now = step(now, files);
  }
  return { project: now, from };
}
