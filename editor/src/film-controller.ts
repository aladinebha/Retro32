/**
 * The picture of the cinematic that is open: the game's own picture at the moment that the timeline shows, made by the engine's own core. It plays, with
 * its sounds, and what is dragged in it moves the camera or the thing whose track is chosen, which makes a key at this moment. Nothing goes to the project
 * before the hand lets go: until then the core is given a copy with the changed track.
 */
import type { JsonObject, RObject } from '@retro32/commands';
import type { Cinematic, MoveTrack, Track } from '@retro32/protocol/cinematic';
import { PageSound, type ProjectFile, type SoundPlayer, splitSounds } from '@retro32/runtime';
import type { Edits } from './edit.ts';
import { type CameraPlace, type Changed, cameraAt, filmOf, placeAt, projectForFilm, putCamera, putMove, shotAt } from './film-model.ts';
import { compose, localOf, rotate, type T2, toLocal, worldTransforms } from './geometry2d.ts';
import { compose3, localOf3, type T3, T3_IDENTITY, toLocal3, worldTransforms3 } from './geometry3d.ts';
import type { EditorHost } from './host.ts';
import type { Vec3 } from './math.ts';
import { add, mul, sub } from './math3d.ts';
import { entityOf, sceneOf } from './project-view.ts';
import { ScenePicture } from './scene-view.ts';
import { Store } from './store.ts';
import { toast } from './toasts.ts';
import type { EditorUi, Filming } from './ui-state.ts';
import { cameraOf, eyeOf, orbitBy, panView, pinchView, pixelSize, rayAt, type View3, viewFromEye, zoomView } from './view3d.ts';

export interface FilmState {
  ready: boolean;
  /** What the person should know about the picture. */
  note: string | undefined;
  /** The track that is dragged in the picture, as it is now. */
  changed: Track | undefined;
  /** It begins again when it is over. */
  again: boolean;
  sound: boolean;
}

interface Parts {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  area: HTMLElement;
  picture: HTMLElement;
  wasmUrl: string;
}

/** What a drag in the picture changes. */
type Grip =
  | { kind: 'flat camera'; start: CameraPlace; perPixel: number }
  | { kind: 'deep camera'; start: CameraPlace; view: View3 }
  | { kind: 'flat thing'; start: T2; parent: T2 | undefined; perPixel: number; turn: number }
  | { kind: 'deep thing'; start: T3; parent: T3 | undefined };

interface Point {
  x: number;
  y: number;
}
interface Hold {
  grip: Grip;
  track: Track;
  time: number;
  points: Map<number, Point>;
  /** Where the fingers came down, for those that are down now. */
  from: Map<number, Point>;
  /** A drag that slides or lifts, and does not turn. */
  other: boolean;
  moved: boolean;
}

/** The sound of the page: a browser gives a page only a few of these. */
let page: PageSound | undefined;
const loudspeaker = (): PageSound => {
  page ??= new PageSound((message) => toast('error', message));
  return page;
};

const SLOP = 3;
/** A turn of the wheel is one change when so long nothing more comes. */
const WHEEL_MS = 350;
/** So long a cinematic waits for its sounds at most. */
const SOUNDS_MS = 1000;
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export class FilmController {
  readonly state = new Store<FilmState>({ ready: false, note: undefined, changed: undefined, again: false, sound: true });
  private readonly p: Parts;
  private readonly picture: ScenePicture;
  private readonly stops: (() => void)[] = [];
  private film: Cinematic | undefined;
  private shownProject: RObject | undefined;
  private request = 0;
  private stale = true;
  private hold: Hold | undefined;
  private wheel: { track: Track; time: number; timer: ReturnType<typeof setTimeout> } | undefined;
  private running: { step: number; last: number; over: number; player: SoundPlayer | undefined } | undefined;
  private heardProject: ProjectFile | undefined;
  /** Counts the beginnings: one that was waiting for its sounds is not wanted any more when there was another one, or a stop. */
  private starts = 0;
  private closed = false;

  private constructor(p: Parts, picture: ScenePicture) {
    this.p = p;
    this.picture = picture;
    this.film = this.opened();
    const { area, ui, host } = p;
    let was = ui.film.get();
    this.stops.push(
      ui.film.subscribe(() => {
        const now = ui.film.get();
        if (now?.id !== was?.id) {
          this.film = this.opened();
          this.stale = true;
          this.set({ changed: undefined });
        }
        const jumped = now?.time !== was?.time && !(this.running && now?.playing && now.time === this.timeOf(this.running.step));
        const turned = now?.playing !== was?.playing;
        was = now;
        if (turned || (jumped && now?.playing)) this.run(now);
        this.ask();
      }),
      host.state.subscribe(() => {
        const next = this.opened();
        if (host.project === this.shownProject) return;
        this.film = next;
        this.stale = true;
        this.set({ changed: undefined });
        this.ask();
      }),
    );
    const size = new ResizeObserver(() => {
      this.picture.fit();
      this.ask();
    });
    size.observe(area);
    this.stops.push(() => size.disconnect());
    const on = <K extends keyof HTMLElementEventMap>(type: K, run: (e: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions): void => {
      area.addEventListener(type, run, options);
      this.stops.push(() => area.removeEventListener(type, run, options));
    };
    on('pointerdown', (e) => this.down(e));
    on('pointermove', (e) => this.move(e));
    on('pointerup', (e) => this.up(e, true));
    on('pointercancel', (e) => this.up(e, false));
    on('wheel', (e) => this.turn(e), { passive: false });
    on('keydown', (e) => this.key(e));
    on('contextmenu', (e) => e.preventDefault());
    this.picture.fit();
    this.ask();
  }

  static async start(p: Parts): Promise<FilmController> {
    let made: FilmController | undefined;
    const warnings: string[] = [];
    const picture = await ScenePicture.create(p.picture, p.wasmUrl, {
      onWarning: (m) => warnings.push(m),
      onChange: () => {
        if (!made) return;
        made.stale = true;
        made.set({ note: made.picture.loss });
        made.ask();
      },
    });
    made = new FilmController(p, picture);
    return made;
  }

  dispose(): void {
    this.closed = true;
    for (const stop of this.stops) stop();
    cancelAnimationFrame(this.request);
    clearTimeout(this.wheel?.timer);
    this.hush();
    this.picture.destroy();
  }

  setAgain(again: boolean): void {
    this.set({ again });
  }

  setSound(sound: boolean): void {
    this.set({ sound });
    loudspeaker().volume = sound ? 1 : 0;
  }

  /** Where the camera of the picture is now, in the names of the keys of a shot, for the view that a track shows. */
  cameraNow(view: '2d' | '3d'): CameraPlace | undefined {
    const { frame, game3d } = this.picture.cameras();
    if (view === '2d') return frame && { centre: [frame.cx, frame.cy], zoom: frame.zoom };
    if (!game3d) return undefined;
    const { eye, forward, fovY } = game3d;
    // What it looks at is where it meets the ground, when that is not far away.
    const ground = forward[1] < -0.02 ? -eye[1] / forward[1] : Number.POSITIVE_INFINITY;
    const far = ground > 1 && ground < 40 ? ground : 10;
    return { eye: [...eye], target: [...add(eye, mul(forward, far))], fovY: Math.round((fovY * 1800) / Math.PI) / 10 };
  }

  private set(change: Partial<FilmState>): void {
    this.state.update((s) => (Object.entries(change).every(([k, v]) => s[k as keyof FilmState] === v) ? s : { ...s, ...change }));
  }

  private opened(): Cinematic | undefined {
    const at = this.p.ui.film.get();
    return at && filmOf(this.p.host.project, at.id);
  }

  private viewOf(track: Track): '2d' | '3d' {
    const { kind } = this.p.host.project;
    return track.type === 'camera' && track.view ? track.view : kind === '2d' ? '2d' : '3d';
  }

  // -- showing ------------------------------------------------------------------------------------------------------

  private ask(): void {
    if (this.request === 0 && !this.closed && !this.running) this.request = requestAnimationFrame(() => this.show());
  }

  /** Gives the core the project as it is now, when it does not have it. */
  private load(): boolean {
    const { host } = this.p;
    if (!this.film) return false;
    if (!this.stale) return true;
    const loaded = this.picture.load(projectForFilm(host.project, this.film, this.state.get().changed), host.files, 'film');
    if (!loaded.ok) {
      this.set({ note: loaded.error, ready: true });
      return false;
    }
    this.shownProject = host.project;
    this.stale = false;
    return true;
  }

  private show(): void {
    this.request = 0;
    const at = this.p.ui.film.get();
    if (!at || !this.load()) return;
    this.picture.moment(at.time);
    void this.draw(at.time);
  }

  private async draw(time: number): Promise<void> {
    const drawn = await this.picture.drawGame();
    if (this.closed) return;
    this.p.area.dataset.shown = String(time);
    this.set({ ready: true, note: drawn.ok ? this.picture.artProblem : drawn.lost ? this.picture.loss : drawn.error });
  }

  // -- playing ------------------------------------------------------------------------------------------------------

  private timeOf(step: number): number {
    return Math.min(this.film?.seconds ?? 0, Math.round((step / this.picture.stepHz) * 1e4) / 1e4);
  }

  /** Begins to play from the moment that is shown, or stands still. */
  private run(at: Filming | undefined): void {
    this.hush();
    if (!at?.playing) return;
    if (!this.load()) {
      this.p.ui.setFilm({ playing: false });
      return;
    }
    const { seconds } = this.film as Cinematic;
    // At its end it begins anew: the change of the moment comes back here.
    if (at.time >= seconds - 1e-6) this.p.ui.setFilm({ time: 0 });
    else void this.begin(at.time);
  }

  private async begin(from: number): Promise<void> {
    const start = ++this.starts;
    const { host } = this.p;
    const { project } = host;
    if (this.heardProject?.assets !== (project.assets as unknown)) this.heardProject = project as unknown as ProjectFile;
    const player = loudspeaker().open(this.heardProject as ProjectFile, async (source) => {
      const file = host.files.get(source);
      if (!(file instanceof Uint8Array)) throw new Error(`there is no file ${source} in the project`);
      // The browser takes the bytes away when it decodes them.
      return file.slice().buffer;
    });
    loudspeaker().volume = this.state.get().sound ? 1 : 0;
    loudspeaker().wake();
    await Promise.race([this.soundsMade(), sleep(SOUNDS_MS)]);
    if (start !== this.starts || this.closed || !this.load()) return;
    // The step that leads to this moment is played too, so that a sound that begins here is heard.
    const step = Math.max(0, Math.round(from * this.picture.stepHz) - 1);
    this.picture.moment(this.timeOf(step));
    this.running = { step, last: performance.now(), over: 0, player };
    this.hear();
    cancelAnimationFrame(this.request);
    this.request = requestAnimationFrame((now) => this.tick(now));
  }

  /** Making a short sound, and waking the loudspeaker, take longer than a sound may be late. So both are done before the cinematic begins. */
  private async soundsMade(): Promise<void> {
    const { bank, context } = loudspeaker();
    if (context?.state === 'suspended') await context.resume();
    const { assets = [] } = this.heardProject ?? {};
    const used = new Set(this.film?.tracks.flatMap((t) => (t.type === 'sound' ? t.items.map((i) => i.sound) : [])));
    await Promise.all(assets.map((a, i) => (used.has(a.id) && bank && !bank.long(i + 1) ? bank.load(i + 1) : undefined)));
  }

  private hear(): void {
    const heard = this.picture.sounds();
    if (heard) this.running?.player?.hear(splitSounds(heard).heard);
  }

  private tick(now: number): void {
    this.request = 0;
    const r = this.running;
    const film = this.film;
    if (!r || !film || this.closed) return;
    const hz = this.picture.stepHz;
    // The project was changed while it plays: it goes on where it is.
    if (this.stale) {
      if (!this.load()) {
        this.p.ui.setFilm({ playing: false });
        return;
      }
      this.picture.moment(this.timeOf(r.step));
    }
    const due = r.over + Math.min(0.25, Math.max(0, (now - r.last) / 1000)) * hz;
    r.last = now;
    const steps = Math.min(Math.floor(due), Math.max(0, Math.round(film.seconds * hz) - r.step));
    r.over = due - Math.floor(due);
    if (steps > 0) {
      this.picture.advance(steps);
      this.hear();
      r.step += steps;
      void this.draw(this.timeOf(r.step));
    }
    const time = this.timeOf(r.step);
    if (time >= film.seconds) {
      if (this.state.get().again) {
        this.hush();
        this.p.ui.setFilm({ time: 0 });
      } else this.p.ui.setFilm({ time: film.seconds, playing: false });
      return;
    }
    this.p.ui.setFilm({ time });
    if (this.running === r) this.request = requestAnimationFrame((at) => this.tick(at));
  }

  private hush(): void {
    this.starts++;
    const r = this.running;
    this.running = undefined;
    r?.player?.setPaused(true);
    cancelAnimationFrame(this.request);
    this.request = 0;
  }

  // -- the hand in the picture ----------------------------------------------------------------------------------------

  /** The size of the game's picture on the page, and where it begins, in CSS pixels. */
  private room(): { x: number; y: number; width: number; height: number } {
    const { canvas } = this.picture;
    const rect = this.picture.rect ?? { x: 0, y: 0, width: canvas.width, height: canvas.height };
    const box = canvas.getBoundingClientRect();
    const k = box.width / Math.max(1, canvas.width);
    return { x: box.left + rect.x * k, y: box.top + rect.y * k, width: Math.max(1, rect.width * k), height: Math.max(1, rect.height * k) };
  }

  /** What a drag would change now, if anything. */
  private gripOf(track: Track | undefined, time: number): Grip | undefined {
    const { frame, game3d } = this.picture.cameras();
    if (!track || !this.film) return undefined;
    const room = this.room();
    const flat = frame && frame.vw / room.width;
    if (track.type === 'camera') {
      const view = this.viewOf(track);
      const shot = track.shots[shotAt(track, time)];
      const own = this.cameraNow(view);
      if (!own) return undefined;
      const start = { ...own, ...(shot ? cameraAt(shot, time) : {}) };
      if (view === '2d') return flat === undefined ? undefined : { kind: 'flat camera', start, perPixel: flat / (start.zoom ?? 1) };
      return {
        kind: 'deep camera',
        start,
        view: viewFromEye(start.eye as unknown as Vec3, start.target as unknown as Vec3, ((start.fovY ?? 60) * Math.PI) / 180),
      };
    }
    if (track.type !== 'move') return undefined;
    const scene = sceneOf(this.p.host.project, this.film.scene);
    const thing = entityOf(scene, track.entity);
    if (!scene || !thing) return undefined;
    const place = placeAt(track, thing, time);
    const deep = localOf3(thing.components);
    if (deep) {
      const parent = thing.parent === undefined ? undefined : worldTransforms3(scene).get(thing.parent);
      return game3d && { kind: 'deep thing', start: { ...deep, position: place.position as unknown as Vec3 }, parent };
    }
    const local = localOf(thing.components);
    if (!local || !frame || flat === undefined) return undefined;
    const parent = thing.parent === undefined ? undefined : worldTransforms(scene).get(thing.parent);
    const hud = ['SpriteRenderer', 'Text2D'].some((n) => (thing.components[n] as { space?: string } | undefined)?.space === 'screen');
    const [x = 0, y = 0] = place.position ?? [];
    return { kind: 'flat thing', start: { ...local, x, y }, parent, perPixel: hud ? flat : flat / frame.zoom, turn: 0 };
  }

  private chosen(): Track | undefined {
    const at = this.p.ui.film.get();
    return this.film?.tracks.find((t) => t.id === at?.track);
  }

  private down(e: PointerEvent): void {
    if (e.button > 2) return;
    this.p.area.focus({ preventScroll: true });
    const point = { x: e.clientX, y: e.clientY };
    const at = this.p.ui.film.get();
    if (this.hold) {
      // Another finger: what the fingers do begins here, from where the first one has brought it.
      this.hold.points.set(e.pointerId, point);
      this.regrip();
      this.p.area.setPointerCapture(e.pointerId);
      return;
    }
    const track = this.chosen();
    if (!at || !track) return;
    this.endWheel();
    this.p.ui.setFilm({ playing: false });
    const grip = this.gripOf(track, at.time);
    if (!grip) return;
    const points = new Map([[e.pointerId, point]]);
    this.hold = { grip, track, time: at.time, points, from: new Map(points), other: e.shiftKey || e.button !== 0, moved: false };
    this.p.area.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  private regrip(): void {
    const { hold } = this;
    if (!hold) return;
    const track = this.state.get().changed ?? hold.track;
    const grip = this.gripOf(track, hold.time);
    if (!grip) return;
    hold.track = track;
    hold.grip = grip;
    hold.from = new Map(hold.points);
  }

  private move(e: PointerEvent): void {
    const { hold } = this;
    if (!hold?.points.has(e.pointerId)) return;
    hold.points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!hold.moved && [...hold.points].every(([id, p]) => Math.hypot(p.x - (hold.from.get(id)?.x ?? 0), p.y - (hold.from.get(id)?.y ?? 0)) <= SLOP)) return;
    hold.moved = true;
    this.preview(this.dragged(hold)?.track);
  }

  private up(e: PointerEvent, done: boolean): void {
    const { hold } = this;
    if (!hold?.points.delete(e.pointerId)) return;
    if (hold.points.size > 0) {
      this.regrip();
      return;
    }
    this.hold = undefined;
    const { changed } = this.state.get();
    if (!done || !hold.moved || !changed) {
      this.preview(undefined);
      return;
    }
    void this.keep(changed, hold.time);
  }

  /** The track as it is with what the fingers have done since they came down. */
  private dragged(hold: Hold): Changed | undefined {
    const ends = [...hold.points].flatMap(([id, to]) => {
      const from = hold.from.get(id);
      return from ? [{ from, to }] : [];
    });
    const [one, two] = ends;
    if (!one) return undefined;
    if (two) {
      const [a0, b0, a1, b1] = [one.from, two.from, one.to, two.to].map((p) => [p.x, p.y] as const) as [Pair, Pair, Pair, Pair];
      const spread = Math.hypot(a1[0] - b1[0], a1[1] - b1[1]) / Math.max(1, Math.hypot(a0[0] - b0[0], a0[1] - b0[1]));
      const shift = { x: (a1[0] + b1[0] - a0[0] - b0[0]) / 2, y: (a1[1] + b1[1] - a0[1] - b0[1]) / 2 };
      return this.shifted(hold, shift, true, spread, { a0, b0, a1, b1 });
    }
    return this.shifted(hold, { x: one.to.x - one.from.x, y: one.to.y - one.from.y }, hold.other, 1, undefined, one);
  }

  private shifted(
    hold: Pick<Hold, 'grip' | 'track' | 'time'>,
    by: Point,
    other: boolean,
    spread = 1,
    pinch?: { a0: Pair; b0: Pair; a1: Pair; b1: Pair },
    ray?: { from: Point; to: Point },
  ): Changed | undefined {
    const { grip, track, time } = hold;
    if (track.type === 'camera') {
      if (grip.kind === 'flat camera') {
        const [x = 0, y = 0] = grip.start.centre ?? [];
        // The picture is turned, so the world goes another way than the hand.
        const to = rotate({ x: by.x * grip.perPixel, y: by.y * grip.perPixel }, -(grip.start.rotation ?? 0));
        const zoom = Math.min(64, Math.max(0.05, (grip.start.zoom ?? 1) * spread));
        return putCamera(track, time, { centre: [x - to.x, y - to.y], ...(spread === 1 ? {} : { zoom }) });
      }
      if (grip.kind !== 'deep camera') return undefined;
      const size = this.room();
      const view = pinch
        ? pinchView({ view: grip.view, a: pinch.a0, b: pinch.b0 }, { a: pinch.a1, b: pinch.b1 }, size)
        : other
          ? panView(grip.view, size, by.x, by.y)
          : orbitBy(grip.view, by.x, by.y);
      return putCamera(track, time, { eye: [...eyeOf(view)], target: [...view.target] });
    }
    if (track.type !== 'move') return undefined;
    if (grip.kind === 'flat thing') {
      const world = grip.parent ? compose(grip.parent, grip.start) : grip.start;
      const to = toLocal(grip.parent, { ...world, x: world.x + by.x * grip.perPixel, y: world.y + by.y * grip.perPixel });
      return putMove(track, time, { position: [to.x, to.y] });
    }
    if (grip.kind !== 'deep thing') return undefined;
    const world = compose3(grip.parent ?? T3_IDENTITY, grip.start);
    const moved = this.onGround(world.position, by, other, ray);
    return putMove(track, time, { position: [...toLocal3(grip.parent, { ...world, position: moved }).position] });
  }

  /** Where a thing in 3D goes with the hand: over the ground, or up and down. */
  private onGround(at: Vec3, by: Point, lift: boolean, ray: { from: Point; to: Point } | undefined): Vec3 {
    const { game3d } = this.picture.cameras();
    if (!game3d) return at;
    const room = this.room();
    const { eye, forward, fovY, aspect } = game3d;
    const cam = cameraOf(viewFromEye(eye, add(eye, mul(forward, 10)), fovY), room, aspect);
    const depth = Math.max(
      0.1,
      sub(at, eye).reduce((n, v, i) => n + v * (forward[i] ?? 0), 0),
    );
    const unit = pixelSize(cam, depth);
    if (lift) return [at[0], at[1] - by.y * unit, at[2]];
    const meets = (p: Point): Vec3 | undefined => {
      const { origin, dir } = rayAt(cam, p.x - room.x, p.y - room.y);
      const t = dir[1] === 0 ? -1 : (at[1] - origin[1]) / dir[1];
      return t > 0 && t < 400 ? add(origin, mul(dir, t)) : undefined;
    };
    const [a, b] = [ray && meets(ray.from), ray && meets(ray.to)];
    if (a && b && Math.hypot(b[0] - a[0], b[2] - a[2]) < 60) return [at[0] + b[0] - a[0], at[1], at[2] + b[2] - a[2]];
    // Seen from low down the ground is a line: the hand moves it as if it were in front of it.
    const flat = Math.hypot(forward[0], forward[2]) || 1;
    const [ax, az] = [forward[0] / flat, forward[2] / flat];
    return [at[0] - az * by.x * unit - ax * by.y * unit, at[1], at[2] + ax * by.x * unit - az * by.y * unit];
  }

  private preview(track: Track | undefined): void {
    this.set({ changed: track });
    this.stale = true;
    this.ask();
  }

  /** Sends the track to the project, and works on the key that was made. */
  private async keep(track: Track, time: number): Promise<void> {
    const { edits, ui } = this.p;
    const film = this.film;
    if (!film) return;
    const ok = await edits.does('cinematic.setTrack', { id: film.id, track: track as unknown as JsonObject });
    if (!ok) {
      this.preview(undefined);
      return;
    }
    const spot = track.type === 'camera' ? putCamera(track, time, {}).spot : track.type === 'move' ? putMove(track as MoveTrack, time, {}).spot : {};
    ui.setFilm(spot);
  }

  private turn(e: WheelEvent): void {
    e.preventDefault();
    const at = this.p.ui.film.get();
    const track = this.wheel?.track ?? this.chosen();
    if (!at || track?.type !== 'camera' || this.hold) return;
    const grip = this.gripOf(track, at.time);
    if (!grip) return;
    // Lines and pages, where the browser counts in those.
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    this.zoomed(track, at.time, grip, Math.exp(-Math.max(-400, Math.min(400, delta)) * 0.0015));
  }

  /** The camera goes nearer (more than 1) or away. One change for as long as it goes on. */
  private zoomed(track: Track, time: number, grip: Grip, factor: number): void {
    if (track.type !== 'camera') return;
    let place: CameraPlace;
    if (grip.kind === 'deep camera') {
      place = { eye: [...eyeOf(zoomView(grip.view, 1 / factor))], target: [...grip.view.target] };
    } else if (grip.kind === 'flat camera') {
      const { centre, zoom = 1 } = grip.start;
      place = { zoom: Math.min(64, Math.max(0.05, zoom * factor)), ...(centre ? { centre } : {}) };
    } else return;
    this.soon(putCamera(track, time, place).track, time);
  }

  private soon(track: Track, time: number): void {
    this.p.ui.setFilm({ playing: false });
    clearTimeout(this.wheel?.timer);
    this.wheel = { track, time, timer: setTimeout(() => this.endWheel(), WHEEL_MS) };
    this.preview(track);
  }

  private endWheel(): void {
    const { wheel } = this;
    if (!wheel) return;
    clearTimeout(wheel.timer);
    this.wheel = undefined;
    void this.keep(wheel.track, wheel.time);
  }

  /** The same with the keys: arrows drag, + and - go nearer and away. */
  private key(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const at = this.p.ui.film.get();
    if (!at) return;
    if (e.key === ' ') {
      e.preventDefault();
      this.p.ui.setFilm({ playing: !at.playing });
      return;
    }
    const way = ARROWS[e.key];
    const zoom = e.key === '+' || e.key === '=' ? 1.1 : e.key === '-' ? 1 / 1.1 : undefined;
    const track = this.wheel?.track ?? this.chosen();
    if ((!way && zoom === undefined) || !track) return;
    const grip = this.gripOf(track, at.time);
    if (!grip) return;
    e.preventDefault();
    if (zoom !== undefined) {
      this.zoomed(track, at.time, grip, zoom);
      return;
    }
    const [x = 0, y = 0] = way ?? [];
    const far = 8;
    const changed = this.shifted({ grip, track, time: at.time }, { x: x * far, y: y * far }, e.shiftKey);
    if (changed) this.soon(changed.track, at.time);
  }
}

type Pair = readonly [number, number];
const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
