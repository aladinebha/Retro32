/**
 * How a project is spread over files (format 2, ADR 0032). The editor, the commands and the engine know one project; only reading and writing
 * know that a scene, a dialogue, a prefab, a cinematic and a translation each have a file of their own:
 *
 *   project.json          everything else; where the project has a list of scenes, this has a list of their ids
 *   scenes/<id>.json      one scene
 *   dialogues/<id>.json   one dialogue
 *   prefabs/<id>.json     one prefab
 *   cinematics/<id>.json  one cinematic
 *   translations/<id>.json  the texts in another language
 *
 * An item may also stand in `project.json` itself. That is how a project of version 1 looks, a project that somebody wrote by hand, and an item
 * whose id cannot be the name of a file on every system.
 */
import type { ProjectParts } from './variables.ts';

export const PROJECT_FILE = 'project.json';

interface PartKind {
  readonly folder: string;
  /** Where the list of them is in a project. */
  readonly list: readonly string[];
  /** What the project schema calls one of them, for the order of its keys. */
  readonly schema: string;
  readonly noun: string;
}

const KINDS: readonly PartKind[] = [
  { folder: 'scenes', list: ['scenes'], schema: 'scene', noun: 'scene' },
  { folder: 'dialogues', list: ['story', 'dialogues'], schema: 'storyDialogue', noun: 'dialogue' },
  { folder: 'prefabs', list: ['prefabs'], schema: 'prefab', noun: 'prefab' },
  { folder: 'cinematics', list: ['cinematics'], schema: 'cinematic', noun: 'cinematic' },
  { folder: 'translations', list: ['translations'], schema: 'translation', noun: 'translation' },
];

/** The folders of the parts. */
export const PART_FOLDERS: readonly string[] = KINDS.map((k) => k.folder);

const PART_PATH = /^(?:scenes|dialogues|prefabs|cinematics|translations)\/([a-z0-9][a-z0-9_-]{0,63})\.json$/;
const PART_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** Windows takes these names for devices, also with an extension. */
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

/** Whether a path is that of a part. */
export const isPartPath = (path: string): boolean => PART_PATH.test(path) && !DEVICE.test(PART_PATH.exec(path)?.[1] ?? '');

type Value = ProjectParts[string];

const isObject = (v: unknown): v is ProjectParts => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The project with another list at a place. What is on the way there is copied, and nothing is added that was not there. */
function withList(node: ProjectParts, [key, ...rest]: readonly string[], change: (list: readonly Value[]) => readonly Value[]): ProjectParts {
  const old = key === undefined ? undefined : node[key];
  if (key === undefined || old === undefined) return node;
  if (rest.length > 0) return isObject(old) ? { ...node, [key]: withList(old, rest, change) } : node;
  return Array.isArray(old) ? { ...node, [key]: change(old as readonly Value[]) } : node;
}

export interface Part {
  path: string;
  /** What the project schema calls it. */
  schema: string;
  value: ProjectParts;
}

/** What goes into `project.json`, and the parts that have their own files. The parts are the objects of the project themselves. */
export function splitProject(project: ProjectParts): { main: ProjectParts; parts: Part[] } {
  const parts: Part[] = [];
  let main = project;
  for (const kind of KINDS) {
    const seen = new Set<string>();
    main = withList(main, kind.list, (list) =>
      list.map((item) => {
        const id = isObject(item) ? item.id : undefined;
        if (typeof id !== 'string' || !PART_ID.test(id) || DEVICE.test(id) || seen.has(id)) return item;
        seen.add(id);
        parts.push({ path: `${kind.folder}/${id}.json`, schema: kind.schema, value: item as ProjectParts });
        return id;
      }),
    );
  }
  return { main, parts };
}

/** Something is wrong with how a project is spread over its files. The message is a sentence for a person. */
export class LayoutError extends Error {
  override readonly name = 'LayoutError';
}

/** The project again, from `project.json` and what `part` gives for the path of a part (`undefined` when there is no such file). */
export function joinProject(main: ProjectParts, part: (path: string) => ProjectParts | undefined): ProjectParts {
  let project = main;
  for (const kind of KINDS)
    project = withList(project, kind.list, (list) =>
      list.map((item) => {
        if (typeof item !== 'string') return item;
        const path = `${kind.folder}/${item}.json`;
        if (!isPartPath(path))
          throw new LayoutError(`${PROJECT_FILE} names the ${kind.noun} ${JSON.stringify(item.slice(0, 80))}, which cannot be the name of a file`);
        const found = part(path);
        if (!found) throw new LayoutError(`${PROJECT_FILE} names the ${kind.noun} "${item}", but the file ${path} is not there`);
        if (found.id !== item)
          throw new LayoutError(
            `${path} holds the ${kind.noun} ${JSON.stringify(found.id)?.slice(0, 80) ?? 'without an id'}: its "id" has to be "${item}", like the name of the file`,
          );
        return found;
      }),
    );
  return project;
}
