/**
 * What a game is drawn with, as much of it as is needed now. Everything that the scene names is there before it is drawn; what the next scenes need
 * comes while the game goes on, the nearest first, as far as there is room; and what is furthest away goes when something nearer needs its room. So
 * a small game is there as a whole soon after it began, and a long one takes no more memory at its end than at its beginning.
 * What was drawn a moment ago never goes.
 *
 * Which assets a scene names is only an advice (`SceneMap`). What has to be there is said by the pictures of the game themselves: a renderer that
 * misses something draws nothing and says what it misses, and `fetch` gets it.
 */
import type { Renderer } from '@retro32/renderer';
import type { ImageData8, ResourceKind } from '@retro32/renderer/resources';
import { bindOne, detailOf, handlesOf, isArt } from './assets.ts';
import { readModelFile } from './model-file.ts';
import { decodingPng, pngSize } from './png.ts';
import { inPortions } from './portions.ts';
import type { AssetEntry, ProjectFile } from './project.ts';
import type { SceneMap } from './scene-map.ts';
import type { Art } from './screen.ts';

/** A picture in a form that the page itself can read, with its size. */
export interface PackedPicture {
  width: number;
  height: number;
  picture(): Promise<ImageData8>;
}

export interface SceneArtOptions {
  /** Reads a file of the project: `assets/hero.png`. */
  read(path: string): Promise<Uint8Array>;
  /** For files that are not as they are in the project: how to read them. Nothing for a file that is. */
  unpack?(path: string, bytes: Uint8Array): PackedPicture | undefined;
  /** Bytes for what the scene does not need yet, unpacked. */
  ahead?: number;
  /** Something that was to be loaded before it is needed could not be. It is tried again when it is needed. */
  onProblem?(message: string): void;
}

/** Enough for the whole of a small game, and little for a phone. */
export const AHEAD = 64 * 1024 * 1024;
/** A scene can name more than fits: all the pictures of a story, say. What is over this comes as if it belonged to the scenes after it. */
const MOST_NEEDED = 192 * 1024 * 1024;
/** Milliseconds for which something has not been drawn when it may go. */
const IDLE_MS = 5000;
/** Files that are asked for at the same time: the way to a website is long, and what comes back is mostly small. */
const READS = 4;

/** What the renderer has to do for it. */
type Draws = Pick<Renderer, 'createAtlas' | 'createTexture' | 'createMesh' | 'letGo' | 'idle' | 'fit'>;

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class SceneArt implements Art {
  private readonly assets: readonly AssetEntry[];
  private readonly handles: readonly number[][];
  private readonly places: ReadonlyMap<string, number>;
  private readonly map: SceneMap;
  private readonly opts: SceneArtOptions;
  private readonly fit: boolean;
  private renderer: Draws | undefined;
  /** By the place of the asset in the project. */
  private readonly here = new Set<number>();
  /** The files of what is in the renderer, for the day on which the browser takes the graphics away, and those that are on their way. */
  private readonly files = new Map<string, Promise<Uint8Array>>();
  /** Everything that can be drawn, by how soon it is needed. */
  private order: readonly number[] = [];
  /** How many of them, from the first one, the scene has to have. */
  private needed = 0;
  /** Asked for by a picture that cannot be drawn without it. */
  private readonly asked = new Set<number>();
  private readonly failed = new Map<number, Error>();
  /** What an asset takes, for those that were here or whose file was. */
  private readonly sizes = new Map<number, number>();
  /** There is no room for more until something may go that was drawn a moment ago. */
  private full = false;
  private working = false;
  /** Looks again for what may go: it was drawn a moment ago. */
  private later: ReturnType<typeof setTimeout> | undefined;
  private waiting: { places: readonly number[]; ok(): void; fail(e: Error): void }[] = [];
  scene: string;

  constructor(project: ProjectFile, map: SceneMap, scene: string, opts: SceneArtOptions) {
    this.assets = project.assets ?? [];
    this.handles = handlesOf(this.assets);
    this.places = new Map(this.assets.map((a, i) => [a.id, i]));
    this.fit = project.settings.render2d?.scaling === 'fit';
    this.map = map;
    this.opts = opts;
    this.scene = scene;
    this.plan();
  }

  /** The files that the scene cannot be drawn without. */
  static filesOf(project: ProjectFile, map: SceneMap, scene: string): string[] {
    const needs = map.needs(scene);
    return [...new Set((project.assets ?? []).flatMap((a) => (needs.has(a.id) && isArt(a) && isFile(a) ? [a.source] : [])))];
  }

  /** Bytes of everything that is here. */
  get bytes(): number {
    return [...this.here].reduce((sum, place) => sum + this.size(place), 0);
  }

  /** Ids of the assets that are here. */
  get held(): string[] {
    return [...this.here].map((i) => (this.assets[i] as AssetEntry).id);
  }

  /** Puts what the scene needs into a new renderer. The rest follows by itself. */
  async into(renderer: Draws): Promise<void> {
    this.renderer = renderer;
    this.here.clear();
    this.failed.clear();
    this.full = false;
    renderer.fit = this.fit;
    await this.wait(this.order.slice(0, this.needed));
  }

  /** The game is in this scene now. */
  enter(scene: string): void {
    if (scene === this.scene) return;
    this.scene = scene;
    this.plan();
    this.failed.clear();
    this.full = false;
    this.makeRoom(0, this.needed);
    void this.work();
  }

  /** Loads no more, and forgets what is here. (What is in the renderer goes with that.) */
  close(): void {
    clearTimeout(this.later);
    this.renderer = undefined;
    this.here.clear();
    this.files.clear();
    for (const { fail } of this.waiting.splice(0)) fail(new Error('the game was closed'));
  }

  /** Gets what a picture could not be drawn without. */
  async fetch(missing: { kind: ResourceKind; id: number }): Promise<void> {
    const place = this.handles.findIndex((h) => h.includes(missing.id));
    const asset = this.assets[place];
    if (!asset) throw new Error(`the picture has ${missing.kind} ${missing.id}, which is no asset of the project`);
    this.asked.add(place);
    this.failed.delete(place);
    await this.wait([place]);
  }

  private plan(): void {
    const placesOf = (ids: Iterable<string>): number[] =>
      [...ids].flatMap((id) => {
        const place = this.places.get(id);
        const asset = place === undefined ? undefined : this.assets[place];
        return place === undefined || !asset || !isArt(asset) ? [] : [place];
      });
    const needed = placesOf(this.map.needs(this.scene));
    this.needed = needed.length;
    this.order = [...needed, ...placesOf(this.map.after(this.scene))];
    this.asked.clear();
  }

  private wait(places: readonly number[]): Promise<void> {
    return new Promise((ok, fail) => {
      this.waiting.push({ places, ok, fail });
      this.answer();
      void this.work();
    });
  }

  /** Tells whoever waits that everything is here, or that it will not be. */
  private answer(done = this.full): void {
    this.waiting = this.waiting.filter(({ places, ok, fail }) => {
      const broken = places.map((p) => this.failed.get(p)).find((e) => e !== undefined);
      if (broken) fail(broken);
      else if (places.every((p) => this.here.has(p) || (done && !this.isUrgent(p)))) ok();
      else return true;
      return false;
    });
  }

  /** What is to be made next: up to `count` assets, the most urgent first, and no further than there is room for. */
  private next(count: number, full = this.full): number[] {
    const out: number[] = [];
    const take = (place: number): void => {
      if (!this.here.has(place) && !this.failed.has(place) && !out.includes(place)) out.push(place);
    };
    for (const place of [...this.asked, ...this.order.slice(0, this.needed)]) take(place);
    let room = full ? 0 : this.most;
    // What was not seen yet is taken to be like the others, so that hardly a file is read before its time.
    const known = [...this.sizes.values()];
    const usual = known.reduce((a, b) => a + b, 0) / Math.max(1, known.length);
    for (let i = this.needed; i < this.order.length && out.length < count && room > 0; i++) {
      const place = this.order[i] as number;
      room -= this.sizes.get(place) ?? usual;
      if (room >= 0) take(place);
    }
    return out.slice(0, count);
  }

  private get most(): number {
    return this.opts.ahead ?? AHEAD;
  }

  /** The picture that is shown, or the scene, cannot do without it. */
  private isUrgent(place: number): boolean {
    return this.asked.has(place) || this.order.indexOf(place) < this.needed;
  }

  private async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    for (;;) {
      const places = this.next(READS);
      const [place] = places;
      const { renderer } = this;
      if (place === undefined || !renderer) break;
      for (const p of places) void this.file(this.assets[p] as AssetEntry)?.catch(() => {});
      try {
        await this.make(renderer, place);
      } catch (e) {
        if (renderer !== this.renderer) continue;
        const why = e instanceof Error ? e : new Error(String(e));
        this.failed.set(place, why);
        if (!this.isUrgent(place)) this.opts.onProblem?.(messageOf(e));
      }
      this.answer();
    }
    this.working = false;
    // A scene can name more than there is room for. What did not come now comes when a picture asks for it: nobody waits for it.
    if (this.renderer) this.answer(true);
    this.forgetFiles();
  }

  /** The bytes of an asset's own file, asked for once. */
  private file(a: AssetEntry): Promise<Uint8Array> | undefined {
    if (!isFile(a)) return undefined;
    let file = this.files.get(a.source);
    if (!file) {
      file = this.opts.read(a.source);
      this.files.set(a.source, file);
      file.catch(() => this.files.delete(a.source));
    }
    return file;
  }

  private async make(renderer: Draws, place: number): Promise<void> {
    const a = this.assets[place] as AssetEntry;
    const file = await this.file(a);
    const has = (): boolean => renderer === this.renderer && !this.here.has(place);
    if (!has()) return;
    const packed = file && this.opts.unpack?.(a.source, file);
    const size = file ? sizeOf(a, file, packed) : 0;
    this.sizes.set(place, size);
    const rank = this.order.indexOf(place);
    if (rank < this.needed && !this.asked.has(place) && this.sum(0, this.needed) + size > MOST_NEEDED) this.needed = rank;
    if (!this.makeRoom(size, rank) && !this.isUrgent(place)) {
      // The next round leaves it out, unless something is in its place that has to stay a little longer.
      this.full = this.later !== undefined;
      return;
    }
    const inFile = file && (await this.unpack(a, file, has, packed));
    if (!has()) return;
    // A picture may use it while its other colours are still to come: they are made in one go.
    const detail = detailOf(a, (id) => this.handles[this.places.get(id) ?? -1]?.[0]);
    const bytes = bindOne(renderer, a, this.handles[place] as number[], { ...inFile, detail });
    this.sizes.set(place, bytes + (file?.length ?? 0));
    this.here.add(place);
  }

  private async unpack(a: AssetEntry, file: Uint8Array, goOn: () => boolean, packed?: PackedPicture) {
    try {
      if (packed) return { picture: await packed.picture() };
      return a.source.endsWith('.glb') ? { model: readModelFile(file) } : { picture: await inPortions(decodingPng(file), goOn) };
    } catch (e) {
      throw new Error(`${a.source}: ${messageOf(e)}`);
    }
  }

  /** Bytes of what is here, from one place in the order to another. */
  private sum(from: number, to?: number): number {
    return this.order.slice(from, to).reduce((n, place) => n + this.size(place), 0);
  }

  /** Bytes that an asset takes now, in the renderer and as a file. */
  private size(place: number): number {
    return this.here.has(place) ? (this.sizes.get(place) ?? 0) : 0;
  }

  /**
   * Lets go of what is needed later than the asset at `rank`, the furthest first, until there is room for `bytes` more. Says whether there is. What the
   * scene needs does not count.
   */
  private makeRoom(bytes: number, rank: number): boolean {
    const { most } = this;
    let sum = this.sum(this.needed) + (rank < this.needed ? 0 : bytes);
    for (let i = this.order.length - 1; sum > most && i >= Math.max(rank + 1, this.needed); i--) {
      const place = this.order[i] as number;
      if (!this.here.has(place)) continue;
      if (this.idle(place) < IDLE_MS) {
        this.lookAgain();
        continue;
      }
      sum -= this.size(place);
      this.letGo(place);
    }
    return sum <= most;
  }

  private lookAgain(): void {
    this.later ??= setTimeout(() => {
      this.later = undefined;
      this.full = false;
      this.makeRoom(0, this.needed);
      void this.work();
    }, IDLE_MS + 100);
  }

  /** Milliseconds since something of it was drawn last. */
  private idle(place: number): number {
    const { kind } = this.assets[place] as AssetEntry;
    return Math.min(...(this.handles[place] as number[]).map((id) => this.renderer?.idle(kind as ResourceKind, id) ?? 0));
  }

  private letGo(place: number): void {
    const { kind } = this.assets[place] as AssetEntry;
    for (const id of this.handles[place] as number[]) this.renderer?.letGo(kind as ResourceKind, id);
    this.here.delete(place);
    this.forgetFiles();
  }

  /** Keeps the files of what is here or comes next, and no others. */
  private forgetFiles(): void {
    if (this.working) return;
    const used = new Set([...this.here, ...this.next(READS, false)].map((p) => (this.assets[p] as AssetEntry).source));
    for (const source of this.files.keys()) if (!used.has(source)) this.files.delete(source);
  }
}

const isFile = (a: AssetEntry): boolean => a.source.startsWith('assets/');

/** What an asset will take, seen from its file before it is unpacked. */
function sizeOf(a: AssetEntry, file: Uint8Array, packed?: PackedPicture): number {
  if (a.source.endsWith('.glb')) return file.length * 2;
  const { width, height } = packed ?? pngSize(file);
  const pixels = width * height * 4;
  return file.length + (a.kind === 'atlas' ? pixels * (1 + Object.keys(a.palettes ?? {}).length) : Math.ceil((pixels * 4) / 3));
}
