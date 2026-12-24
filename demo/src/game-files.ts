/**
 * How the runtime page and the headless runner page read a game from their
 * own origin: the project file, and the compiled scripts with their source
 * maps, the pictures and the sounds. Paths are built from checked names only, and every file has a size cap.
 */
import { decodePng, type ImageData8, type ProjectFile, pictureFiles } from '@retro32/runtime';
import { ASSET_ID_PATTERN, GAME_ID_PATTERN, PICTURE_SOURCE_PATTERN, type ScriptBundle, SOUND_SOURCE_PATTERN } from '@retro32/scripting/messages';

export const GAME_ID = GAME_ID_PATTERN;
export const ASSET_ID = ASSET_ID_PATTERN;

/**
 * Largest text file the page reads from its own origin (project files, scripts, source maps). The command layer refuses a larger game
 * before it starts (`MAX_RUN_FILE_BYTES` in commands/src/runner.ts); a test keeps the two numbers equal.
 */
export const MAX_FILE_BYTES = 16 * 1024 * 1024;

export async function fetchBytes(path: string): Promise<ArrayBuffer> {
  const res = await fetch(path, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(`failed to fetch ${path}: ${res.status}`);
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > 16 * 1024 * 1024) throw new Error(`${path} is larger than the page accepts`);
  return bytes;
}

export async function fetchText(path: string): Promise<string> {
  const bytes = await fetchBytes(path);
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error(`${path} is larger than ${MAX_FILE_BYTES} bytes`);
  return new TextDecoder().decode(bytes);
}

/** Describes the compiled scripts of a game for the Worker. Each `version` has its own URLs, so a reload really loads the new code. */
export async function fetchScripts(id: string, project: ProjectFile, version: number): Promise<ScriptBundle[]> {
  const out: ScriptBundle[] = [];
  for (const a of project.assets ?? []) {
    if (a.kind !== 'script') continue;
    if (!ASSET_ID.test(a.id)) throw new Error(`script asset id "${a.id}" is not a plain name`);
    const base = `/game/${id}/scripts/${a.id}.js`;
    const map = await fetchText(`${base}.map`).catch(() => undefined);
    out.push({ id: a.id, url: `${base}?v=${version}`, ...(map === undefined ? {} : { map }) });
  }
  return out;
}

/** The pixels of the picture files a project uses, by their path in the project. Nothing is taken from a file that is not a sound PNG. */
export async function fetchPictures(id: string, project: ProjectFile): Promise<Map<string, ImageData8>> {
  const out = new Map<string, ImageData8>();
  await Promise.all(
    pictureFiles(project.assets).map(async (source) => {
      if (!PICTURE_SOURCE_PATTERN.test(source)) throw new Error(`"${source}" is not the name of a picture file`);
      const bytes = new Uint8Array(await fetchBytes(`/game/${id}/${source}`));
      try {
        out.set(source, decodePng(bytes));
      } catch (e) {
        throw new Error(`${source}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }),
  );
  return out;
}

/** The bytes of a sound file of a project. */
export async function fetchSound(id: string, source: string): Promise<ArrayBuffer> {
  if (!SOUND_SOURCE_PATTERN.test(source)) throw new Error(`"${source}" is not the name of a sound file`);
  return await fetchBytes(`/game/${id}/${source}`);
}
