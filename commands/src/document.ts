/**
 * The project document: the project JSON plus the text files that belong to it
 * (scripts, recorded replays, test files), with a revision number, a history
 * and undo/redo.
 *
 * Every change goes through a transaction. A transaction never touches the
 * committed project: what it changes is copied first, and only that (the list
 * of things that a moved thing is in, but not the other things), so a change
 * costs what it touches and not what the project holds, and a change that fails
 * halfway leaves the document as it was. It is made of operations on JSON
 * Pointer paths, and each operation records its own inverse, which is what undo
 * applies. A commit checks the project against the rules (they come from the
 * host, so this package carries no schema library; a host may look only at what
 * is new, because the rest is the same object as before) and, if it is valid,
 * becomes a new revision. The revision number only ever grows, also across
 * `load`, so a stale `ifRevision` can never match by accident.
 */
import { toNewest } from '@retro32/project';
import { MAX_PROJECT_BYTES, MAX_PROJECT_VALUES } from '@retro32/protocol/limits';
import { bytesOfBase64 } from '@retro32/runtime';
import { PICTURE_SOURCE_PATTERN } from '@retro32/scripting/messages';
import { CommandError } from './errors.ts';
import { countValues, formattedBytes } from './format.ts';
import { type Entry, History, nameOf, touchedBy } from './history.ts';
import {
  arrayIndex,
  clone,
  deepEqual,
  deepFreeze,
  formatPointer,
  getAt,
  isRObject,
  type Json,
  type JsonObject,
  PointerError,
  parsePointer,
  type RJson,
  type RObject,
} from './json.ts';
import type { Step } from './transpose.ts';

export type Op =
  /** Replace a value, or add an object member that is not there yet: at the end, or in front of the member `before`. */
  | { op: 'set'; path: string; value: Json; before?: string }
  /** Insert into an array (index or `-` for the end). */
  | { op: 'insert'; path: string; value: Json }
  /** Remove an object member or an array item. */
  | { op: 'remove'; path: string }
  /** Write (`content` text) or delete (`null`) a project file. */
  | { op: 'file'; path: string; content: string | null };

export const DOCUMENT_LIMITS = {
  /** Files in a project. */
  files: 600,
  /** Characters in one file. */
  fileChars: 1_048_576,
  /** Characters in all files together. */
  totalFileChars: 8_388_608,
  /** Bytes of the project as one formatted text: the most the engine loads. */
  projectBytes: MAX_PROJECT_BYTES,
  /** Numbers, texts, lists and objects in the project: the most the engine loads. */
  projectValues: MAX_PROJECT_VALUES,
  /** Changes kept for undo, and for `history.list`. */
  historyEntries: 1000,
  /** Characters of operations kept for undo. */
  historyChars: 16_000_000,
} as const;

const SCRIPT_FILE = /^scripts\/[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,5}\.ts$/;
const REPLAY_FILE = /^replays\/[a-z0-9][a-z0-9_-]{0,63}\.json$/;
const TEST_FILE = /^tests\/[a-z0-9][a-z0-9_-]{0,63}\.test\.json$/;

export type FileKind = 'script' | 'replay' | 'test' | 'picture';

/** Names Windows treats as devices, with or without an extension (`con.ts` is the console): a project that holds one cannot be saved there. */
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

/** Which kind of project file a path names, or `undefined` if it is not a path a project may hold. */
export function fileKind(path: string): FileKind | undefined {
  const kind = SCRIPT_FILE.test(path)
    ? 'script'
    : REPLAY_FILE.test(path)
      ? 'replay'
      : TEST_FILE.test(path)
        ? 'test'
        : path.length <= 128 && PICTURE_SOURCE_PATTERN.test(path)
          ? 'picture'
          : undefined;
  if (kind === undefined) return undefined;
  for (const part of path.split('/')) if (WINDOWS_DEVICE.test(part.split('.')[0] ?? '')) return undefined;
  return kind;
}

/** The folders of a project: every file but `project.json` is in one of them, or in a folder inside. */
export const PROJECT_FOLDERS = ['scripts', 'assets', 'replays', 'tests'] as const;

/** What a file of a project is outside of the document, on a disk or in a ZIP file: text as UTF-8, a picture as the PNG file it is. */
export function fileBytes(path: string, content: string): Uint8Array {
  if (fileKind(path) !== 'picture') return new TextEncoder().encode(content);
  const bytes = bytesOfBase64(content);
  if (!bytes) throw new CommandError('INTERNAL', `the picture ${path} is not base64 text, so it cannot be written as a file`);
  return bytes;
}

/** What a project file path may look like, for messages. */
export const FILE_PATH_HELP =
  'scripts/<name>.ts, assets/<name>.png, replays/<name>.json or tests/<name>.test.json (lower-case letters, digits, "-" and "_"; not con, prn, aux, nul, com0-com9 or lpt0-lpt9, which Windows treats as devices)';

export interface Rules {
  /** Problems with the project JSON (schema and semantic rules) as sentences; empty when it is valid. */
  validate(project: RObject): string[];
  /**
   * The same answer, worked out faster: parts of the project that are the very objects of an earlier, valid project need no second look.
   * Used for every change; a project that is opened gets the full check. Left out, `validate` is used for both.
   */
  recheck?(project: RObject): string[];
}

export interface ChangeInfo {
  revision: number;
  at: number;
  kind: 'load' | 'edit' | 'undo' | 'redo';
  /** Who did it: the id of a session, and what it calls itself. */
  by: string;
  name?: string;
  method: string;
  summary: string;
  ops: number;
  /** Where the change happened (pointers cut to four segments), at most ten. */
  touched: string[];
}

export interface DocumentOptions {
  now(): number;
  rules: Rules;
  historyEntries?: number;
  historyChars?: number;
}

export class Transaction {
  /** What was done, each operation with its inverse, in the order they ran. @internal */
  readonly steps: Step[] = [];
  readonly baseRevision: number;
  /** Highest entity id handed out per scene by this transaction. @internal */
  readonly bumps = new Map<string, number>();
  private work: RObject;
  private fileMap: ReadonlyMap<string, string>;
  /** The objects and lists that this transaction has made, and so may change. Everything else belongs to a committed project and is frozen. */
  private readonly own = new Set<object>();
  private ownFiles: Map<string, string> | undefined;
  private readonly doc: Document;
  private done = false;

  /** @internal Use `Document.begin()`. */
  constructor(doc: Document, project: RObject, files: ReadonlyMap<string, string>, revision: number) {
    this.doc = doc;
    this.work = project;
    this.fileMap = files;
    this.baseRevision = revision;
  }

  /**
   * The project as it stands inside this transaction. Read it; change it only with `set`, `insert` and `remove`. A part that was read before a
   * change may be the part as it was: read again (from `project` or `get`) to see what the transaction has done.
   */
  get project(): RObject {
    return this.work;
  }

  get files(): ReadonlyMap<string, string> {
    return this.fileMap;
  }

  get size(): number {
    return this.steps.length;
  }

  get(pointer: string): RJson | undefined {
    return getAt(this.work, this.segments(pointer));
  }

  /** Sets a value (replacing, or adding an object member). A value equal to the one already there changes nothing. */
  set(pointer: string, value: Json): void {
    this.run({ op: 'set', path: pointer, value: settled(value) });
  }

  /** Inserts into an array; `-` as the last segment appends. Returns the index used. */
  insert(pointer: string, value: Json): number {
    this.run({ op: 'insert', path: pointer, value: settled(value) });
    const last = this.steps[this.steps.length - 1] as Step;
    return Number(parsePointer(last.do.path).at(-1));
  }

  remove(pointer: string): RJson {
    const old = this.get(pointer);
    this.run({ op: 'remove', path: pointer });
    return old as RJson;
  }

  writeFile(path: string, content: string): void {
    this.run({ op: 'file', path, content });
  }

  deleteFile(path: string): void {
    this.run({ op: 'file', path, content: null });
  }

  /** The next entity id of a scene: above every id the scene has or ever had. */
  allocEntityId(sceneId: string): number {
    const next = Math.max(this.doc.highWater(sceneId, this.work), this.bumps.get(sceneId) ?? 0) + 1;
    if (next > 4_294_967_295) throw new CommandError('LIMIT_EXCEEDED', `scene "${sceneId}" has used all of its entity ids`);
    this.bumps.set(sceneId, next);
    return next;
  }

  /** Problems the project would have if this transaction were committed now. */
  check(): string[] {
    return this.doc.check(this.work, this.fileMap, true);
  }

  /** @internal Applies an operation that undo or redo replays: nothing is recorded. */
  replay(op: Op): void {
    this.apply(op);
  }

  private segments(pointer: string): string[] {
    try {
      return parsePointer(pointer);
    } catch (e) {
      if (e instanceof PointerError) throw new CommandError('INVALID_PARAMS', e.message);
      throw e;
    }
  }

  private run(op: Op): void {
    if (this.done) throw new CommandError('INTERNAL', 'the transaction is already finished');
    const inverse = this.apply(op);
    if (inverse) this.steps.push({ do: op.op === 'insert' ? { ...op, path: inverse.path } : op, undo: inverse });
  }

  /** Applies one operation. Returns its inverse, or `undefined` if it changed nothing. */
  private apply(op: Op): Op | undefined {
    try {
      switch (op.op) {
        case 'file':
          return this.applyFile(op.path, op.content);
        // The value of an operation is frozen, so the project and the history can hold the same one: who changes it later makes a copy.
        case 'set':
          return this.applySet(op.path, op.value, op.before);
        case 'insert':
          return this.applyInsert(op.path, op.value);
        case 'remove':
          return this.applyRemove(op.path);
      }
    } catch (e) {
      if (e instanceof PointerError) throw new CommandError('INVALID_PARAMS', `cannot ${op.op} "${op.path}": ${e.message}`);
      throw e;
    }
  }

  private applyFile(path: string, content: string | null): Op | undefined {
    const kind = fileKind(path);
    if (kind === undefined) throw new PointerError(`"${path}" is not a project file path; use ${FILE_PATH_HELP}`);
    if (kind === 'picture' && content !== null && bytesOfBase64(content) === undefined)
      throw new PointerError(`"${path}" is a picture, so its content has to be a PNG file as base64 text`);
    const old = this.fileMap.get(path);
    if ((old ?? null) === content) return undefined;
    if (!this.ownFiles) {
      this.ownFiles = new Map(this.fileMap);
      this.fileMap = this.ownFiles;
    }
    if (content === null) this.ownFiles.delete(path);
    else this.ownFiles.set(path, content);
    return { op: 'file', path, content: old ?? null };
  }

  /** The object or list that a place is in, to look at. `opened` gives the one that may be changed. */
  private parentOf(pointer: string): { parent: readonly RJson[] | RObject; key: string; segs: string[] } {
    const segs = this.segments(pointer);
    if (segs.length === 0) throw new PointerError('the root of the project cannot be replaced; give a path inside it');
    const parent = getAt(this.work, segs.slice(0, -1));
    if (parent === undefined || parent === null || typeof parent !== 'object') {
      throw new PointerError(`"${formatPointer(segs.slice(0, -1))}" does not exist`);
    }
    return { parent, key: segs[segs.length - 1] as string, segs };
  }

  /** The object or list that a place is in, ready to be changed: it and everything it is in are copied, once in a transaction. */
  private opened(segs: readonly string[]): Json[] | JsonObject {
    const mine = (v: RJson): Json[] | JsonObject => {
      if (this.own.has(v as object)) return v as Json[] | JsonObject;
      const copy = Array.isArray(v) ? [...(v as Json[])] : { ...(v as JsonObject) };
      this.own.add(copy);
      return copy;
    };
    let cur = mine(this.work);
    this.work = cur as RObject;
    for (const s of segs.slice(0, -1)) {
      const child = mine((cur as JsonObject)[s] as RJson);
      (cur as JsonObject)[s] = child;
      cur = child;
    }
    return cur;
  }

  private applySet(pointer: string, value: Json, before?: string): Op | undefined {
    const { parent, key, segs } = this.parentOf(pointer);
    if (Array.isArray(parent)) {
      const i = arrayIndex(key, parent.length, false);
      const old = parent[i] as Json;
      if (deepEqual(old, value)) return undefined;
      (this.opened(segs) as Json[])[i] = value;
      return { op: 'set', path: pointer, value: this.closed(old) };
    }
    const members = parent as RObject;
    if (Object.hasOwn(members, key)) {
      const old = members[key] as Json;
      if (deepEqual(old, value)) return undefined;
      (this.opened(segs) as JsonObject)[key] = value;
      return { op: 'set', path: pointer, value: this.closed(old) };
    }
    const own = this.opened(segs) as JsonObject;
    // The members behind the place are taken out and put back, because a new member always goes to the end.
    const names = Object.keys(own);
    const behind =
      before === undefined || !Object.hasOwn(own, before) ? [] : names.slice(names.indexOf(before)).map((n): [string, Json] => [n, own[n] as Json]);
    for (const [n] of behind) delete own[n];
    own[key] = value;
    for (const [n, v] of behind) own[n] = v;
    return { op: 'remove', path: pointer };
  }

  private applyInsert(pointer: string, value: Json): Op {
    const { parent, key, segs } = this.parentOf(pointer);
    if (!Array.isArray(parent)) throw new PointerError('only an array takes an insert (use set for an object member)');
    const i = arrayIndex(key, parent.length, true);
    (this.opened(segs) as Json[]).splice(i, 0, value);
    return { op: 'remove', path: formatPointer([...segs.slice(0, -1), String(i)]) };
  }

  private applyRemove(pointer: string): Op {
    const { parent, key, segs } = this.parentOf(pointer);
    if (Array.isArray(parent)) {
      const i = arrayIndex(key, parent.length, false);
      const [old] = (this.opened(segs) as Json[]).splice(i, 1);
      return { op: 'insert', path: pointer, value: this.closed(old as Json) };
    }
    if (!Object.hasOwn(parent, key)) throw new PointerError('there is nothing at this path');
    // The core reads the members in their order (which clip is which number), so undo has to put this one back where it was.
    const names = Object.keys(parent);
    const next = names[names.indexOf(key) + 1];
    const old = (parent as RObject)[key] as Json;
    delete (this.opened(segs) as JsonObject)[key];
    return { op: 'set', path: pointer, value: this.closed(old), ...(next === undefined ? {} : { before: next }) };
  }

  /** A part that has left the project is not changed any more: the history can hold it as it is. */
  private closed(old: Json): Json {
    return deepFreeze(old);
  }

  /** @internal Freezes what this transaction made, which is all of the project that is not frozen yet. */
  settle(): { project: RObject; files: ReadonlyMap<string, string> } {
    for (const o of this.own) Object.freeze(o);
    return { project: this.work, files: this.fileMap };
  }

  /** @internal */
  finish(): void {
    this.done = true;
  }
}

export interface CommitInfo {
  method: string;
  summary: string;
  /** Who does it: the id of a session. Everybody undoes their own changes. */
  by?: string;
  /** What the session calls itself, for messages. Nobody vouches for it, so it never stands without the id. */
  name?: string;
}

export interface CommitResult {
  revision: number;
  changed: boolean;
}

const list = (v: RJson | undefined): readonly RJson[] => (Array.isArray(v) ? (v as readonly RJson[]) : []);

/** A value of its own that nobody can change any more: a copy, unless it is frozen through and through because it comes out of a project. */
const settled = (value: Json): Json => deepFreeze(clone(value));

/** The highest id of the entities of a scene, remembered for lists that cannot change any more. */
const highest = new WeakMap<object, number>();

function highestId(entities: readonly RJson[]): number {
  const known = highest.get(entities);
  if (known !== undefined) return known;
  let high = 0;
  for (const e of entities) if (isRObject(e) && typeof e.id === 'number' && e.id > high) high = e.id;
  if (Object.isFrozen(entities)) highest.set(entities, high);
  return high;
}

/** Who is meant when nobody is named. */
const NOBODY = 'somebody';

export class Document {
  private state: { project: RObject; files: ReadonlyMap<string, string>; valid: boolean } | undefined;
  private counter = 0;
  private current = 0;
  private readonly past: History;
  private entries: ChangeInfo[] = [];
  private readonly marks = new Map<string, number>();
  private open: Transaction | undefined;
  private readonly opts: DocumentOptions;
  /** What the document believes is on disk: set by project.open and project.save, `undefined` if it was never read from or written to disk. */
  disk: { fingerprint: string } | undefined;

  constructor(opts: DocumentOptions) {
    this.opts = opts;
    this.past = new History({
      entries: opts.historyEntries ?? DOCUMENT_LIMITS.historyEntries,
      chars: opts.historyChars ?? DOCUMENT_LIMITS.historyChars,
    });
  }

  get isOpen(): boolean {
    return this.state !== undefined;
  }

  get revision(): number {
    return this.current;
  }

  /** The committed project (deeply frozen). */
  get project(): RObject {
    return this.need().project;
  }

  get files(): ReadonlyMap<string, string> {
    return this.need().files;
  }

  /** True if the project has changed since it was loaded or last saved. */
  get dirty(): boolean {
    return this.state !== undefined && !this.past.asSaved;
  }

  get undoDepth(): number {
    return this.past.depth();
  }

  /** How many changes of one session can be undone. */
  undoDepthOf(by: string): number {
    return this.past.depth(by);
  }

  /** How many undone changes can be repeated: by the one who undid them. */
  redoDepthOf(by: string): number {
    return this.past.waitingFor(by).length;
  }

  get redoDepth(): number {
    return this.redoDepthOf(NOBODY);
  }

  /** The change an undo would revert, if any: the last one, or the last one of `by`. */
  nextUndoOf(by?: string): Entry | undefined {
    return this.past.next(by);
  }

  /** The change that a redo of `by` would repeat, if any. */
  nextRedoOf(by: string): Entry | undefined {
    return this.past.waitingFor(by).at(-1);
  }

  get nextUndo(): string | undefined {
    return this.nextUndoOf()?.summary;
  }

  get nextRedo(): string | undefined {
    return this.nextRedoOf(NOBODY)?.summary;
  }

  private need(): { project: RObject; files: ReadonlyMap<string, string>; valid: boolean } {
    if (!this.state) throw new CommandError('INVALID_STATE', 'no project is open: call project.create or project.open first');
    return this.state;
  }

  /** Whether the project is without problems, known without a look: it was checked when it was opened, and only a change that leaves it valid is taken. */
  get valid(): boolean {
    return this.need().valid;
  }

  /** Problems in the project and files as they are now. Everything is looked at. */
  validate(): string[] {
    const s = this.need();
    return this.check(s.project, s.files);
  }

  /**
   * Problems a project and its files would have: the rules of the host plus the consistency of files and limits. `quick` leaves out a second
   * look at parts that an earlier, valid project had; the answer is the same.
   */
  check(project: RObject, files: ReadonlyMap<string, string>, quick = false): string[] {
    const { rules } = this.opts;
    const issues = [...(quick && rules.recheck ? rules.recheck(project) : rules.validate(project))];
    const assets = list(project.assets);
    assets.forEach((a, i) => {
      if (isRObject(a) && a.kind === 'script' && typeof a.source === 'string' && !files.has(a.source)) {
        issues.push(`/assets/${i}/source: the script file "${a.source}" does not exist (write it with script.write)`);
      }
    });
    if (files.size > DOCUMENT_LIMITS.files) issues.push(`the project has ${files.size} files; the limit is ${DOCUMENT_LIMITS.files}`);
    let total = 0;
    for (const [path, text] of files) {
      total += text.length;
      if (text.length > DOCUMENT_LIMITS.fileChars) issues.push(`${path}: ${text.length} characters; the limit is ${DOCUMENT_LIMITS.fileChars}`);
    }
    if (total > DOCUMENT_LIMITS.totalFileChars) issues.push(`the files hold ${total} characters; the limit is ${DOCUMENT_LIMITS.totalFileChars}`);
    // The engine refuses a project file over its limit, and the file is the formatted text: spread over lines, a story of many small steps is
    // more than six times as long as its compact JSON. So the size that is checked is the size of the file, always, and never a guess from the JSON.
    const bytes = formattedBytes(project);
    if (bytes > DOCUMENT_LIMITS.projectBytes)
      issues.push(`the project file would be ${bytes} bytes long; the engine loads at most ${DOCUMENT_LIMITS.projectBytes}`);
    const values = countValues(project);
    if (values > DOCUMENT_LIMITS.projectValues)
      issues.push(`the project would hold ${values} numbers, texts, lists and objects; the engine loads at most ${DOCUMENT_LIMITS.projectValues}`);
    return issues;
  }

  /** The highest entity id a scene has or has ever had. */
  highWater(sceneId: string, project: RObject): number {
    let high = this.marks.get(sceneId) ?? 0;
    for (const sc of list(project.scenes)) if (isRObject(sc) && sc.id === sceneId) high = Math.max(high, highestId(list(sc.entities)));
    return high;
  }

  /** Remembers the highest entity id of every scene (ids are never handed out again). */
  private remember(project: RObject): void {
    for (const sc of list(project.scenes)) {
      if (isRObject(sc) && typeof sc.id === 'string') this.marks.set(sc.id, Math.max(this.marks.get(sc.id) ?? 0, highestId(list(sc.entities))));
    }
  }

  /**
   * Replaces the document with a project and its files. The result may be an invalid project (a person's hand-edited
   * file): the problems are returned and the next change has to fix them all. A valid project of an older version is converted to the newest one;
   * nothing is lost when that is not saved, because it comes out the same every time. History starts again, the revision keeps counting.
   */
  load(project: JsonObject, files: ReadonlyMap<string, string>, info: CommitInfo): { revision: number; issues: string[]; convertedFrom?: number } {
    if (this.open) throw new CommandError('INTERNAL', 'a transaction is open');
    let frozen = deepFreeze(clone(project)) as RObject;
    const fileCopy = new Map(files);
    let issues = this.check(frozen, fileCopy);
    const { project: newest, from } = issues.length === 0 ? toNewest(frozen, fileCopy) : { project: frozen };
    if (newest !== frozen) {
      frozen = deepFreeze(newest as JsonObject);
      issues = this.check(frozen, fileCopy);
    }
    this.past.clear();
    this.disk = undefined;
    this.marks.clear();
    this.remember(frozen);
    this.entries = [];
    this.current = ++this.counter;
    this.log({ revision: this.current, kind: 'load', info, steps: [] });
    this.state = { project: frozen, files: fileCopy, valid: issues.length === 0 };
    // The parts are looked at once for `recheck` to know them, so that the first change is as quick as the ones after it.
    if (issues.length === 0) this.check(frozen, fileCopy, true);
    return { revision: this.current, issues, ...(from === undefined ? {} : { convertedFrom: from }) };
  }

  /** Marks the current state as saved (what `dirty` compares with). */
  markSaved(): void {
    this.past.markSaved();
  }

  begin(): Transaction {
    const s = this.need();
    if (this.open) throw new CommandError('INTERNAL', 'a transaction is already open');
    this.open = new Transaction(this, s.project, s.files, this.current);
    return this.open;
  }

  abort(tx: Transaction): void {
    if (this.open === tx) this.open = undefined;
    tx.finish();
  }

  commit(tx: Transaction, info: CommitInfo): CommitResult {
    if (this.open !== tx) throw new CommandError('INTERNAL', 'this transaction is not the open one');
    this.abort(tx);
    if (tx.size === 0) return { revision: this.current, changed: false };
    const issues = tx.check();
    if (issues.length > 0) {
      throw new CommandError(
        'VALIDATION_FAILED',
        `nothing was changed: the project would be invalid (${issues.length} problem${issues.length === 1 ? '' : 's'}), first: ${issues[0]}`,
        {
          issues: issues.slice(0, 20),
          total: issues.length,
        },
      );
    }
    this.install(tx, 'edit', info, tx.steps);
    for (const [scene, id] of tx.bumps) this.marks.set(scene, Math.max(this.marks.get(scene) ?? 0, id));
    this.remember(this.state?.project as RObject);
    this.past.add({ by: info.by ?? NOBODY, ...(info.name ? { name: info.name } : {}), method: info.method, summary: info.summary, steps: tx.steps });
    return { revision: this.current, changed: true };
  }

  /**
   * Reverts the last `steps` changes in one new revision: of everybody, or with `own` only those of `info.by`, also when others have changed
   * the project since. A change on a place where somebody else has worked afterwards is not undone.
   */
  undo(steps: number, info: CommitInfo, scope: { own?: boolean } = {}): { revision: number; undone: string[] } {
    const by = info.by ?? NOBODY;
    const own = scope.own ? by : undefined;
    if (this.past.depth(own) === 0) {
      const last = this.past.next();
      throw new CommandError(
        'INVALID_STATE',
        last ? `there is nothing of yours to undo (the last change, "${last.summary}", was made by ${nameOf(last)})` : 'there is nothing to undo',
      );
    }
    const plan = this.past.planUndo(Math.max(1, steps), own);
    this.replayAs('undo', plan.steps, info, 'undoing would leave the project invalid');
    this.past.undone(plan, by);
    return { revision: this.current, undone: plan.entries.map((e) => e.summary) };
  }

  /** Repeats the last `steps` changes that `info.by` has undone, in one new revision. */
  redo(steps: number, info: CommitInfo): { revision: number; redone: string[] } {
    const by = info.by ?? NOBODY;
    if (this.past.waitingFor(by).length === 0) throw new CommandError('INVALID_STATE', 'there is nothing to redo');
    const plan = this.past.planRedo(Math.max(1, steps), by);
    this.replayAs('redo', plan.steps, info, 'redoing would leave the project invalid');
    this.past.redone(plan, by);
    return { revision: this.current, redone: plan.entries.map((e) => e.summary) };
  }

  /** The changes so far, newest last. */
  history(): readonly ChangeInfo[] {
    return this.entries;
  }

  private replayAs(kind: 'undo' | 'redo', steps: readonly Step[], info: CommitInfo, failure: string): void {
    const tx = this.begin();
    try {
      for (const s of steps) tx.replay(s.do);
      const issues = tx.check();
      if (issues.length > 0) {
        throw new CommandError('VALIDATION_FAILED', `${failure}: ${issues[0]}`, { issues: issues.slice(0, 20), total: issues.length });
      }
    } catch (e) {
      this.abort(tx);
      throw e;
    }
    this.abort(tx);
    this.install(tx, kind, info, steps);
  }

  private install(tx: Transaction, kind: ChangeInfo['kind'], info: CommitInfo, steps: readonly Step[]): void {
    this.state = { ...tx.settle(), valid: true };
    this.current = ++this.counter;
    this.log({ revision: this.current, kind, info, steps });
  }

  private log(change: { revision: number; kind: ChangeInfo['kind']; info: CommitInfo; steps: readonly Step[] }): void {
    const { revision, kind, info, steps } = change;
    this.entries.push({
      revision,
      at: this.opts.now(),
      kind,
      by: info.by ?? NOBODY,
      ...(info.name ? { name: info.name } : {}),
      method: info.method,
      summary: info.summary,
      ops: steps.length,
      touched: touchedBy(steps),
    });
    const max = this.opts.historyEntries ?? DOCUMENT_LIMITS.historyEntries;
    if (this.entries.length > max) this.entries.splice(0, this.entries.length - max);
  }
}
