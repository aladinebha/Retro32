/**
 * The game the editor is playing, as files of the runtime origin.
 *
 * A project that is being edited is not on a server: it is in the editor's storage, on another origin, and its
 * scripts have just been compiled in the page. The editor hands it to the runtime page with `putGame`; the page keeps
 * the files in a Cache of its own origin, and the service worker (`sw.ts`) answers requests for
 * `/game/edit-<name>/...` from that cache. The runtime page and its script Worker then load the game like any other
 * (ADR 0013).
 *
 * This file is what the page and the service worker agree on: which paths exist, how a stored file is keyed, and
 * what an answer looks like. Nothing here touches the network or the DOM, so the tests run it in Node.
 */

import { runtimeCommonHeaders, workerCsp } from '@retro32/scripting/policy';
import { ASSET_ID_PATTERN, EDIT_GAME_ID_PATTERN, MODEL_SOURCE_PATTERN, PICTURE_SOURCE_PATTERN, SOUND_SOURCE_PATTERN } from '@retro32/scripting/shell-messages';

/** The Cache that holds the one edited game. */
export const EDIT_CACHE = 'retro32-edit-game';

/** Where the page registers the service worker. */
export const EDIT_SW_URL = '/sw.js';

/** Every path of an edited game starts like this; anything under it that is not a file of a game is refused, never fetched. */
export const EDIT_PATH_PREFIX = '/game/edit-';

/** A file of an edited game: the project, a compiled script or its source map, a picture, a model, or a sound. */
export interface EditFile {
  /** The game's id, `edit-` and a name. */
  id: string;
  /** The path below the game's folder: `project.json`, `scripts/<script>.js`, `scripts/<script>.js.map`, `assets/<name>.png`, `assets/<name>.glb` or `assets/<name>.ogg`. */
  name: string;
  contentType: string;
}

/** What a model is. */
export const MODEL_TYPE = 'model/gltf-binary';

/** What a picture or a model is, by its ending. */
export const artType = (source: string): string => (source.endsWith('.glb') ? MODEL_TYPE : 'image/png');

/** What a sound file is, by its ending. */
export function soundType(source: string): string {
  return source.endsWith('.mp3') ? 'audio/mpeg' : source.endsWith('.ogg') ? 'audio/ogg' : 'audio/wav';
}

/**
 * The file a URL path names, or `undefined` when it names none. The path is taken as written (the URL parser has
 * already resolved `.` and `..`): an encoded slash, a different case, an extra segment or any other spelling is not a
 * file of a game, so there is one name for each file and nothing a policy chosen by the path could miss.
 */
export function parseEditPath(pathname: string): EditFile | undefined {
  const parts = pathname.split('/');
  if (parts.length < 4 || parts[0] !== '' || parts[1] !== 'game') return undefined;
  const id = parts[2] as string;
  if (!EDIT_GAME_ID_PATTERN.test(id)) return undefined;
  if (parts.length === 4 && parts[3] === 'project.json') return { id, name: 'project.json', contentType: 'application/json' };
  if (parts[3] === 'assets') {
    const name = parts.slice(3).join('/');
    if (name.length > 128) return undefined;
    if (PICTURE_SOURCE_PATTERN.test(name)) return { id, name, contentType: 'image/png' };
    if (MODEL_SOURCE_PATTERN.test(name)) return { id, name, contentType: MODEL_TYPE };
    return SOUND_SOURCE_PATTERN.test(name) ? { id, name, contentType: soundType(name) } : undefined;
  }
  if (parts.length === 5 && parts[3] === 'scripts') {
    const file = parts[4] as string;
    const map = file.endsWith('.js.map');
    if (!map && !file.endsWith('.js')) return undefined;
    const script = file.slice(0, file.length - (map ? '.js.map'.length : '.js'.length));
    if (!ASSET_ID_PATTERN.test(script)) return undefined;
    return { id, name: `scripts/${file}`, contentType: map ? 'application/json' : 'text/javascript; charset=utf-8' };
  }
  return undefined;
}

/** The key of a stored file: its absolute URL without a query, so the service worker finds it however the page asks (`?v=2` for a reload). */
export function editKey(origin: string, id: string, name: string): string {
  return `${origin}/game/${id}/${name}`;
}

/** What the service worker needs of the cache. */
export interface EditCache {
  match(key: string): Promise<Response | undefined>;
}

/** The headers of an answer: what a server would send for a file under `/game/`, including the Worker's policy. */
export function editHeaders(origin: string, contentType: string): Record<string, string> {
  return { ...runtimeCommonHeaders(), 'content-security-policy': workerCsp(origin), 'cache-control': 'no-store', 'content-type': contentType };
}

const TEXT = 'text/plain; charset=utf-8';

/**
 * The service worker's answer to a request for a path that starts with `EDIT_PATH_PREFIX`: the stored file, 404 when
 * the game (or that file) is not there, 400 for a path that is not the name of a file, 405 for a method other than GET
 * and HEAD. It never goes to the network: what is not stored does not exist.
 */
export async function answerEdit(method: string, pathname: string, origin: string, cache: EditCache): Promise<Response> {
  const plain = (status: number, body: string, extra: Record<string, string> = {}): Response =>
    new Response(method === 'HEAD' ? null : body, { status, headers: { ...editHeaders(origin, TEXT), ...extra } });
  if (method !== 'GET' && method !== 'HEAD') return plain(405, 'method not allowed', { allow: 'GET, HEAD' });
  const file = parseEditPath(pathname);
  if (!file) return plain(400, 'bad request');
  const stored = await cache.match(editKey(origin, file.id, file.name));
  if (!stored) return plain(404, 'not found');
  const body = await stored.arrayBuffer();
  return new Response(method === 'HEAD' ? null : body, { status: 200, headers: editHeaders(origin, file.contentType) });
}
