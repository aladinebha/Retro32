/**
 * The project document: the project JSON plus the text files that belong to it
 * (scripts, recorded replays, test files), with a revision number, a history
 * and undo/redo.
 *
 * Every change goes through a transaction. A transaction works on a copy, so a
 * change that fails halfway leaves the document as it was. It is made of
 * operations on JSON Pointer paths, and each operation records its own inverse,
 * which is what undo applies. A commit validates the whole project (the rules
 * come from the host, so this package carries no schema library) and, if it is
 * valid, becomes a new revision. The revision number only ever grows, also
 * across `load`, so a stale `ifRevision` can never match by accident.
 */
import { bytesOfBase64 } from '@retro32/runtime';
import { PICTURE_SOURCE_PATTERN } from '@retro32/scripting/messages';
import { CommandError } from './errors.ts';
import { formatProject } from './format.ts';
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
  /** Characters in the project JSON. */
  projectChars: 8_388_608,
  /** Bytes of the project file as it is saved: the most the engine loads (`MAX_PROJECT_BYTES` in the core). */
  projectBytes: 4_194_304,
  /** Changes kept for undo, and for `history.list`. */
  historyEntries: 1000,
  /** Characters of operations kept for undo. */
  historyChars: 16_000_000,
} as const;

/** Below this many characters of compact JSON a project file cannot reach the engine's limit once formatted. */
const FORMAT_CHECK_FROM = 1_000_000;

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
}

export interface ChangeInfo {
  revision: number;
  at: number;
  kind: 'load' | 'edit' | 'undo' | 'redo';
  method: string;
  summary: string;
  ops: number;
  /** Where the change happened (pointers cut to four segments), at most ten. */
  touched: string[];
}

interface Entry {
  revision: number;
  method: string;
  summary: string;
  forward: Op[];
  /** The inverses in the order that undoes the change. */
  inverse: Op[];
  chars: number;
}

export interface DocumentOptions {
  now(): number;
  rules: Rules;
  historyEntries?: number;
  historyChars?: number;
}

export class Transaction {
  /** The operations that ran. @internal */
  readonly ops: Op[] = [];
  /** Their inverses, in the order they ran. @internal */
  readonly inverses: Op[] = [];
  readonly baseRevision: number;
  /** Highest entity id handed out per scene by this transaction. @internal */
  readonly bumps = new Map<string, number>();
  private readonly work: JsonObject;
  private readonly fileMap: Map<string, string>;
  private readonly doc: Document;
  private done = false;

  /** @internal Use `Document.begin()`. */
  constructor(doc: Document, project: RObject, files: ReadonlyMap<string, string>, revision: number) {
    this.doc = doc;
    this.work = clone(project) as JsonObject;
    this.fileMap = new Map(files);
    this.baseRevision = revision;
  }

  /** The project as it stands inside this transaction. Read it; change it only with `set`, `insert` and `remove`. */
  get project(): RObject {
    return this.work;
  }

  get files(): ReadonlyMap<string, string> {
    return this.fileMap;
  }

  get size(): number {
    return this.ops.length;
  }

  get(pointer: string): RJson | undefined {
    return getAt(this.work, this.segments(pointer));
  }

  /** Sets a value (replacing, or adding an object member). A value equal to the one already there changes nothing. */
  set(pointer: string, value: Json): void {
    this.run({ op: 'set', path: pointer, value: clone(value) });
  }

  /** Inserts into an array; `-` as the last segment appends. Returns the index used. */
  insert(pointer: string, value: Json): number {
    this.run({ op: 'insert', path: pointer, value: clone(value) });
    const last = this.ops[this.ops.length - 1] as Op;
    return Number(parsePointer(last.path).at(-1));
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
    return this.doc.check(this.work, this.fileMap);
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
    if (inverse) {
      this.ops.push(op.op === 'insert' ? { ...op, path: inverse.path } : op);
      this.inverses.push(inverse);
    }
  }

  /** Applies one operation. Returns its inverse, or `undefined` if it changed nothing. */
  private apply(op: Op): Op | undefined {
    try {
      switch (op.op) {
        case 'file':
          return this.applyFile(op.path, op.content);
        // The project gets its own copy: the operation keeps its value for undo and redo, and no object is ever in both places.
        case 'set':
          return this.applySet(op.path, clone(op.value), op.before);
        case 'insert':
          return this.applyInsert(op.path, clone(op.value));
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
    if (content === null) this.fileMap.delete(path);
    else this.fileMap.set(path, content);
    return { op: 'file', path, content: old ?? null };
  }

  private parentOf(pointer: string): { parent: Json[] | JsonObject; key: string; segs: string[] } {
    const segs = this.segments(pointer);
    if (segs.length === 0) throw new PointerError('the root of the project cannot be replaced; give a path inside it');
    const parent = getAt(this.work, segs.slice(0, -1)) as Json | undefined;
    if (parent === undefined || parent === null || typeof parent !== 'object') {
      throw new PointerError(`"${formatPointer(segs.slice(0, -1))}" does not exist`);
    }
    return { parent, key: segs[segs.length - 1] as string, segs };
  }

  private applySet(pointer: string, value: Json, before?: string): Op | undefined {
    const { parent, key } = this.parentOf(pointer);
    if (Array.isArray(parent)) {
      const i = arrayIndex(key, parent.length, false);
      const old = parent[i] as Json;
      if (deepEqual(old, value)) return undefined;
      parent[i] = value;
      return { op: 'set', path: pointer, value: old };
    }
    if (Object.hasOwn(parent, key)) {
      const old = parent[key] as Json;
      if (deepEqual(old, value)) return undefined;
      parent[key] = value;
      return { op: 'set', path: pointer, value: old };
    }
    // The members behind the place are taken out and put back, because a new member always goes to the end.
    const names = Object.keys(parent);
    const behind =
      before === undefined || !Object.hasOwn(parent, before) ? [] : names.slice(names.indexOf(before)).map((n): [string, Json] => [n, parent[n] as Json]);
    for (const [n] of behind) delete parent[n];
    parent[key] = value;
    for (const [n, v] of behind) parent[n] = v;
    return { op: 'remove', path: pointer };
  }

  private applyInsert(pointer: string, value: Json): Op {
    const { parent, key, segs } = this.parentOf(pointer);
    if (!Array.isArray(parent)) throw new PointerError('only an array takes an insert (use set for an object member)');
    const i = arrayIndex(key, parent.length, true);
    parent.splice(i, 0, value);
    return { op: 'remove', path: formatPointer([...segs.slice(0, -1), String(i)]) };
  }

  private applyRemove(pointer: string): Op {
    const { parent, key } = this.parentOf(pointer);
    if (Array.isArray(parent)) {
      const i = arrayIndex(key, parent.length, false);
      const [old] = parent.splice(i, 1);
      return { op: 'insert', path: pointer, value: old as Json };
    }
    if (!Object.hasOwn(parent, key)) throw new PointerError('there is nothing at this path');
    // The core reads the members in their order (which clip is which number), so undo has to put this one back where it was.
    const names = Object.keys(parent);
    const next = names[names.indexOf(key) + 1];
    const old = parent[key] as Json;
    delete parent[key];
    return { op: 'set', path: pointer, value: old, ...(next === undefined ? {} : { before: next }) };
  }

  /** @internal */
  finish(): void {
    this.done = true;
  }
}

export interface CommitInfo {
  method: string;
  summary: string;
}

export interface CommitResult {
  revision: number;
  changed: boolean;
}

const touchedOf = (ops: readonly Op[]): string[] => {
  const seen = new Set<string>();
  for (const op of ops) {
    const segs = parsePointerLoose(op.path);
    seen.add(op.op === 'file' ? op.path : formatPointer(segs.slice(0, 4)));
    if (seen.size >= 10) break;
  }
  return [...seen];
};

const list = (v: RJson | undefined): readonly RJson[] => (Array.isArray(v) ? (v as readonly RJson[]) : []);

function parsePointerLoose(path: string): string[] {
  try {
    return parsePointer(path);
  } catch {
    return [];
  }
}

const charsOf = (ops: readonly Op[]): number =>
  ops.reduce((n, op) => n + 40 + op.path.length + (op.op === 'remove' ? 0 : op.op === 'file' ? (op.content?.length ?? 0) : JSON.stringify(op.value).length), 0);

export class Document {
  private state: { project: RObject; files: ReadonlyMap<string, string> } | undefined;
  private counter = 0;
  private current = 0;
  private undoStack: Entry[] = [];
  private redoStack: Entry[] = [];
  private entries: ChangeInfo[] = [];
  private readonly marks = new Map<string, number>();
  private open: Transaction | undefined;
  private savedAt: number | null = 0;
  private historyChars = 0;
  private readonly opts: DocumentOptions;
  /** What the document believes is on disk: set by project.open and project.save, `undefined` if it was never read from or written to disk. */
  disk: { fingerprint: string } | undefined;

  constructor(opts: DocumentOptions) {
    this.opts = opts;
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
    return this.state !== undefined && this.savedAt !== this.undoStack.length;
  }

  get undoDepth(): number {
    return this.undoStack.length;
  }

  get redoDepth(): number {
    return this.redoStack.length;
  }

  /** The label of the change an undo would revert, if any. */
  get nextUndo(): string | undefined {
    return this.undoStack.at(-1)?.summary;
  }

  get nextRedo(): string | undefined {
    return this.redoStack.at(-1)?.summary;
  }

  private need(): { project: RObject; files: ReadonlyMap<string, string> } {
    if (!this.state) throw new CommandError('INVALID_STATE', 'no project is open: call project.create or project.open first');
    return this.state;
  }

  /** Problems in the project and files as they are now. */
  validate(): string[] {
    const s = this.need();
    return this.check(s.project, s.files);
  }

  /** Problems a project and its files would have: the rules of the host plus the consistency of files and limits. */
  check(project: RObject, files: ReadonlyMap<string, string>): string[] {
    const issues = [...this.opts.rules.validate(project)];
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
    const size = JSON.stringify(project).length;
    if (size > DOCUMENT_LIMITS.projectChars) issues.push(`the project is ${size} characters long; the limit is ${DOCUMENT_LIMITS.projectChars}`);
    // The engine refuses a project file of more than 4 MiB, and the file is the formatted text, which is longer than the compact JSON. The
    // formatted text is made only when the compact one is big enough for that to matter (the format adds a few tenths, not a multiple).
    else if (size > FORMAT_CHECK_FROM) {
      const bytes = new TextEncoder().encode(formatProject(project, undefined)).length;
      if (bytes > DOCUMENT_LIMITS.projectBytes)
        issues.push(`the project file would be ${bytes} bytes long; the engine loads at most ${DOCUMENT_LIMITS.projectBytes}`);
    }
    return issues;
  }

  /** The highest entity id a scene has or has ever had. */
  highWater(sceneId: string, project: RObject): number {
    let high = this.marks.get(sceneId) ?? 0;
    for (const sc of list(project.scenes)) {
      if (isRObject(sc) && sc.id === sceneId) for (const e of list(sc.entities)) if (isRObject(e) && typeof e.id === 'number' && e.id > high) high = e.id;
    }
    return high;
  }

  /** Remembers the highest entity id of every scene (ids are never handed out again). */
  private remember(project: RObject): void {
    for (const sc of list(project.scenes)) {
      if (isRObject(sc) && typeof sc.id === 'string') this.marks.set(sc.id, this.highWater(sc.id, project));
    }
  }

  /**
   * Replaces the document with a project and its files. The result may be an invalid project (a person's hand-edited
   * file): the problems are returned and the next change has to fix them all. History starts again, the revision keeps counting.
   */
  load(project: JsonObject, files: ReadonlyMap<string, string>, info: CommitInfo): { revision: number; issues: string[] } {
    if (this.open) throw new CommandError('INTERNAL', 'a transaction is open');
    const frozen = deepFreeze(clone(project)) as RObject;
    const fileCopy = new Map(files);
    this.state = { project: frozen, files: fileCopy };
    this.undoStack = [];
    this.redoStack = [];
    this.historyChars = 0;
    this.savedAt = 0;
    this.disk = undefined;
    this.marks.clear();
    this.remember(frozen);
    this.entries = [];
    this.current = ++this.counter;
    this.log({ revision: this.current, at: this.opts.now(), kind: 'load', method: info.method, summary: info.summary, ops: 0, touched: [] });
    return { revision: this.current, issues: this.check(frozen, fileCopy) };
  }

  /** Marks the current state as saved (what `dirty` compares with). */
  markSaved(): void {
    this.savedAt = this.undoStack.length;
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
    const issues = this.check(tx.project, tx.files);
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
    this.install(tx.project as JsonObject, tx.files, 'edit', info, tx.size, touchedOf(tx.ops));
    for (const [scene, id] of tx.bumps) this.marks.set(scene, Math.max(this.marks.get(scene) ?? 0, id));
    this.remember(this.state?.project as RObject);
    const entry: Entry = {
      revision: this.current,
      method: info.method,
      summary: info.summary,
      forward: tx.ops,
      inverse: [...tx.inverses].reverse(),
      chars: 0,
    };
    entry.chars = charsOf(entry.forward) + charsOf(entry.inverse);
    this.pushUndo(entry);
    this.redoStack = [];
    return { revision: this.current, changed: true };
  }

  /** Reverts the last `steps` changes in one new revision. */
  undo(steps: number, info: CommitInfo): { revision: number; undone: string[] } {
    if (this.undoStack.length === 0) throw new CommandError('INVALID_STATE', 'there is nothing to undo');
    const n = Math.min(Math.max(1, steps), this.undoStack.length);
    const taken = this.undoStack.slice(-n).reverse();
    const ops = taken.flatMap((e) => e.inverse);
    this.replayAs('undo', ops, info, `undoing would leave the project invalid`);
    this.undoStack.length -= n;
    for (const e of taken) {
      this.historyChars -= e.chars;
      this.redoStack.push(e);
    }
    return { revision: this.current, undone: taken.map((e) => e.summary) };
  }

  /** Repeats the last `steps` undone changes in one new revision. */
  redo(steps: number, info: CommitInfo): { revision: number; redone: string[] } {
    if (this.redoStack.length === 0) throw new CommandError('INVALID_STATE', 'there is nothing to redo');
    const n = Math.min(Math.max(1, steps), this.redoStack.length);
    const taken = this.redoStack.slice(-n).reverse();
    const ops = taken.flatMap((e) => e.forward);
    this.replayAs('redo', ops, info, `redoing would leave the project invalid`);
    this.redoStack.length -= n;
    for (const e of taken) {
      this.undoStack.push(e);
      this.historyChars += e.chars;
    }
    return { revision: this.current, redone: taken.map((e) => e.summary) };
  }

  /** The changes so far, newest last. */
  history(): readonly ChangeInfo[] {
    return this.entries;
  }

  private replayAs(kind: 'undo' | 'redo', ops: readonly Op[], info: CommitInfo, failure: string): void {
    const tx = this.begin();
    try {
      for (const op of ops) tx.replay(op);
      const issues = tx.check();
      if (issues.length > 0) {
        throw new CommandError('VALIDATION_FAILED', `${failure}: ${issues[0]}`, { issues: issues.slice(0, 20), total: issues.length });
      }
    } catch (e) {
      this.abort(tx);
      throw e;
    }
    this.abort(tx);
    this.install(tx.project as JsonObject, tx.files, kind, info, ops.length, touchedOf(ops));
  }

  private install(project: JsonObject, files: ReadonlyMap<string, string>, kind: ChangeInfo['kind'], info: CommitInfo, ops: number, touched: string[]): void {
    this.state = { project: deepFreeze(project) as RObject, files: new Map(files) };
    this.current = ++this.counter;
    this.log({ revision: this.current, at: this.opts.now(), kind, method: info.method, summary: info.summary, ops, touched });
  }

  private pushUndo(entry: Entry): void {
    if (this.savedAt !== null && this.savedAt > this.undoStack.length) this.savedAt = null;
    this.undoStack.push(entry);
    this.historyChars += entry.chars;
    const maxEntries = this.opts.historyEntries ?? DOCUMENT_LIMITS.historyEntries;
    const maxChars = this.opts.historyChars ?? DOCUMENT_LIMITS.historyChars;
    let dropped = 0;
    while (this.undoStack.length > 1 && (this.undoStack.length > maxEntries || this.historyChars > maxChars)) {
      const e = this.undoStack.shift() as Entry;
      this.historyChars -= e.chars;
      dropped++;
    }
    if (dropped > 0 && this.savedAt !== null) this.savedAt = this.savedAt >= dropped ? this.savedAt - dropped : null;
  }

  private log(info: ChangeInfo): void {
    this.entries.push(info);
    const max = this.opts.historyEntries ?? DOCUMENT_LIMITS.historyEntries;
    if (this.entries.length > max) this.entries.splice(0, this.entries.length - max);
  }
}
