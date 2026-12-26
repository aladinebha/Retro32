/**
 * The model files of a project: `assets/<name>.glb`, held in the document as the bytes they are, like pictures. The importer writes them; what is in
 * them is read by the game itself (`model-file.ts` of the runtime), and by nobody else, so that what is checked here is what is drawn.
 */
import { type AssetEntry, cornersOf, type ModelFile, ModelFileError, meshOf, modelProblem, readModelFile, type Shape } from '@retro32/runtime';
import type { Files } from './files.ts';
import { isRObject, type RObject } from './json.ts';
import { pictureFilesOf, pictureProblems } from './pictures.ts';

/** Whether an asset's `source` is a model of the project (and not one of the engine's own shapes). */
export const isModelFile = (source: string): boolean => source.startsWith('assets/') && source.endsWith('.glb');

/** The corners that all models of a project have together at most: about 80 MiB on the graphics card. */
export const PROJECT_CORNERS = 2_000_000;

/** What was read, by the bytes it comes from: a file that is not in any project any more is forgotten with its bytes. */
const kept = new WeakMap<Uint8Array, ModelFile | ModelFileError>();

/** The mesh in a model file. Throws a `ModelFileError` with a sentence when the file is missing or is none. */
export function modelOf(files: Files, source: string): ModelFile {
  const bytes = files.get(source);
  if (bytes === undefined) throw new ModelFileError(`There is no file ${source} in the project.`);
  if (typeof bytes === 'string') throw new ModelFileError('This is not a model file.');
  let found = kept.get(bytes);
  if (!found) {
    try {
      found = readModelFile(bytes);
    } catch (e) {
      if (!(e instanceof ModelFileError)) throw e;
      found = e;
    }
    kept.set(bytes, found);
  }
  if (found instanceof ModelFileError) throw found;
  return found;
}

/** The triangles of a mesh asset, whether the engine makes them or the project brought them along. Throws when there are none. */
export const meshIn = (files: Files, asset: { source: string; shape?: Shape }): ModelFile['mesh'] =>
  isModelFile(asset.source) ? modelOf(files, asset.source).mesh : meshOf(asset);

const models = (project: RObject): AssetEntry[] =>
  (Array.isArray(project.assets) ? project.assets : []).flatMap((a) =>
    isRObject(a) && a.kind === 'mesh' && typeof a.source === 'string' && isModelFile(a.source) ? [a as unknown as AssetEntry] : [],
  );

/** The model files that the meshes of a project name, each once. */
export const modelFilesOf = (project: RObject): string[] => [...new Set(models(project).map((a) => a.source))];

/** What is wrong with the models of a project, one sentence for each asset. */
export function modelProblems(project: RObject, files: Files): string[] {
  const out: string[] = [];
  const corners = new Map<string, number>();
  for (const a of models(project)) {
    try {
      const model = modelOf(files, a.source);
      corners.set(a.source, cornersOf(model.mesh));
      const problem = modelProblem(a, model);
      if (problem) out.push(`asset "${a.id}" (${a.source}): ${problem}`);
    } catch (e) {
      if (!(e instanceof ModelFileError)) throw e;
      out.push(`asset "${a.id}" (${a.source}): ${e.message}`);
    }
  }
  const all = [...corners.values()].reduce((sum, n) => sum + n, 0);
  if (all > PROJECT_CORNERS) out.push(tooManyCorners(all));
  return out;
}

export const tooManyCorners = (count: number): string =>
  `the models of the project have ${(count / 1e6).toFixed(1)} million corners together, and there is room for ${(PROJECT_CORNERS / 1e6).toFixed(1)} million`;

/** The files that a project is drawn with: its pictures and its models. */
export const artFilesOf = (project: RObject): string[] => [...pictureFilesOf(project), ...modelFilesOf(project)];

/** What is wrong with them. */
export const artProblems = (project: RObject, files: Files): string[] => [...pictureProblems(project, files), ...modelProblems(project, files)];
