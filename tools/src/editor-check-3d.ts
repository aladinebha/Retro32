/**
 * Checks of the 3D viewport in a real browser (the `viewport3d` group of `editor-check.ts`): headless Chrome, the real build, the real
 * engine picture. A scripted person selects, moves, turns and scales things in Gem Garden with a mouse and with a finger, turns the view
 * around, and the checks read the project from the browser's own storage and the screen from its pixels. Where a number is predicted (where
 * something is on the screen, what a drag amounts to) it is worked out here from the textbook formulas, not taken from the editor.
 */
import type { Browser } from 'puppeteer-core';
import {
  componentOf,
  type Ed,
  openEditor,
  PHONE,
  type Pixels,
  projectWith,
  type Report,
  type SavedProject,
  shotPath,
  sleep,
  type Vp3Geometry,
} from './editor-kit.ts';

type V3 = [number, number, number];
type Pt = { x: number; y: number };

const near = (a: number, b: number, eps: number): boolean => Math.abs(a - b) <= eps;
const nearAll = (a: readonly number[] | undefined, b: readonly number[], eps: number): boolean =>
  a !== undefined && a.length === b.length && a.every((v, i) => near(v, b[i] as number, eps));
const fix = (n: number, p = 3): string => String(Math.round(n * 10 ** p) / 10 ** p);
const wrap = (a: number): number => ((((a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;

/** The width of one CSS pixel in the world, at `depth` in front of the camera. */
const pixelAt = (g: Vp3Geometry, depth: number): number => (2 * depth * Math.tan(g.fovY / 2)) / g.height;

/** The ground axes (signed unit vectors) that the arrow keys move along for a camera turned by `yaw`: right and away, as a person would say them. */
function groundKeys(yaw: number): { right: V3; away: V3 } {
  const f: [number, number] = [-Math.sin(yaw), -Math.cos(yaw)];
  const r: [number, number] = [-f[1], f[0]];
  const sign = (n: number): number => (n < 0 ? -1 : 1);
  const right: V3 = Math.abs(r[0]) >= Math.abs(r[1]) ? [sign(r[0]), 0, 0] : [0, 0, sign(r[1])];
  const away: V3 = right[0] !== 0 ? [0, 0, sign(f[1])] : [sign(f[0]), 0, 0];
  return { right, away };
}

async function openGemGarden(browser: Browser, base: string, template = 'Gem Garden', viewport?: typeof PHONE, before?: string) {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, { ...(viewport ? { viewport } : {}), ...(before ? { before } : {}) });
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await ed.press('.dialog button.choice', template);
  await ed.wait('.editor .workspace');
  return { context, ed };
}

/** Waits until the viewport stops drawing: the count of pictures drawn is the same after a few frames and a short rest, twice. */
async function settle(ed: Ed): Promise<void> {
  let last = -1;
  let same = 0;
  const end = Date.now() + 6000;
  while (same < 2 && Date.now() < end) {
    await ed.frames(3);
    await sleep(90);
    const n = await ed.drawn();
    same = n === last ? same + 1 : 0;
    last = n;
  }
}

const selectedName = (ed: Ed): Promise<string> =>
  ed.page.evaluate(() => document.querySelector('.tree [role=treeitem][aria-selected=true] .name')?.textContent ?? '');

/** Everything the checks do to the page, as a person would. */
function hands(ed: Ed) {
  const { mouse, keyboard } = ed.page;
  const api = {
    async drag(from: Pt, to: Pt, o: { button?: 'left' | 'right' | 'middle'; shift?: boolean; keep?: boolean } = {}): Promise<void> {
      if (o.shift) await keyboard.down('Shift');
      await mouse.move(from.x, from.y);
      await mouse.down(o.button ? { button: o.button } : {});
      await mouse.move(from.x + (to.x - from.x) * 0.25, from.y + (to.y - from.y) * 0.25);
      await mouse.move(to.x, to.y, { steps: 6 });
      if (o.keep) return;
      await mouse.up(o.button ? { button: o.button } : {});
      if (o.shift) await keyboard.up('Shift');
      await settle(ed);
    },
    async click(p: Pt): Promise<void> {
      await mouse.click(p.x, p.y);
      await settle(ed);
    },
    async tool(label: 'Move' | 'Rotate' | 'Scale' | 'Hand'): Promise<void> {
      await ed.page.click(`button[aria-label="${label}"]`);
      await settle(ed);
    },
    async menuOpen(): Promise<boolean> {
      return (await ed.page.$('.vp-menu')) !== null;
    },
    /** Presses an item of the View menu (opening the menu first, and closing it again after the item that does not close it). */
    async view(item: string): Promise<void> {
      if (!(await api.menuOpen())) await ed.page.click('.vp-view button.vp-zoom');
      await ed.wait('.vp-menu');
      await ed.press('.vp-menu button', item);
      if (await api.menuOpen()) await ed.page.click('.vp-view button.vp-zoom');
      await settle(ed);
    },
    async undo(): Promise<void> {
      await ed.page.click('button[aria-label^="Undo"]');
      await settle(ed);
    },
    undoLabel: (): Promise<string> => ed.page.$eval('button[aria-label^="Undo"]', (e) => e.getAttribute('aria-label') ?? ''),
    /** The project as stored, once `ok` holds of it. */
    stored: (ok: (p: SavedProject) => boolean = () => true) => ed.savedUntil(ok),
    async position(name: string): Promise<number[] | undefined> {
      return componentOf(await ed.saved(), name, 'Transform3D')?.position as number[] | undefined;
    },
    focus: (): Promise<void> => ed.page.focus('.vp-area'),
  };
  return api;
}

export async function viewport3d(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const A = 'viewport 3D';
  const { context, ed } = await openGemGarden(browser, base);
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
  await settle(ed);
  const h = hands(ed);
  const { mouse, keyboard } = ed.page;
  const stored0 = await h.stored((p) => p.scenes.length > 0);
  const crate1 = componentOf(stored0, 'Crate 1', 'Transform3D')?.position as V3;
  const crateAt = async (position: readonly number[] = crate1): Promise<Pt> => ed.vp3Point(position[0] as number, position[1] as number, position[2] as number);

  // -- the picture ---------------------------------------------------------------------------------------
  const info = await ed.page.evaluate(() => {
    const a = document.querySelector<HTMLElement>('.vp-area');
    const c = document.querySelector<HTMLCanvasElement>('.vp-picture');
    return { draws: a?.dataset.draws, picture: a?.dataset.picture, w: c?.width ?? 0, h: c?.height ?? 0, drawn: a?.dataset.drawn };
  });
  const [pw, ph] = (info.picture ?? '0x0').split('x').map(Number) as [number, number];
  const k = info.w / pw;
  report.check(
    A,
    "the viewport draws the engine's own picture of Gem Garden: all 21 of its meshes, in a picture whose pixels are a whole number of canvas pixels (so the renderer fills the canvas exactly)",
    info.draws === '21' && Number.isInteger(k) && k >= 2 && info.h === ph * k,
    `${info.draws} draws; picture ${info.picture} on a ${info.w}x${info.h} canvas (${k} canvas pixels to a picture pixel); ${info.drawn} picture(s) drawn`,
  );
  await ed.page.screenshot({ path: shotPath('viewport3d-open.png') });

  // -- the picture and the overlay agree (the game's look off: a clean picture, one pixel is one pixel) -----------
  await h.view('Game look');
  const clear = await ed.page.evaluate(() => {
    const a = document.querySelector<HTMLElement>('.vp-area');
    const c = document.querySelector<HTMLCanvasElement>('.vp-picture');
    return { picture: a?.dataset.picture, w: c?.width ?? 0, h: c?.height ?? 0, look: a?.dataset.look };
  });
  report.check(
    A,
    'the Game look button switches the low-resolution picture off: the picture is then as large as the canvas, one pixel to a pixel',
    clear.picture === `${clear.w}x${clear.h}` && clear.look === 'off',
    `picture ${clear.picture} on a ${clear.w}x${clear.h} canvas; the viewport reports the game look ${clear.look}`,
  );
  await h.view('Side view');
  const sg = await ed.vp3();
  const pillar = stored0?.scenes.flatMap((s) => s.entities).find((e) => e.name === 'Pillar 2')?.components.Transform3D as { position: V3; scale: V3 };
  const corners: V3[] = [];
  for (const dx of [-0.5, 0.5])
    for (const dy of [-0.5, 0.5])
      for (const dz of [-0.5, 0.5])
        corners.push([pillar.position[0] + dx * pillar.scale[0], pillar.position[1] + dy * pillar.scale[1], pillar.position[2] + dz * pillar.scale[2]]);
  const proj = corners.map((c) => projectWith(sg, c));
  const topY = Math.min(...proj.map((p) => p.y));
  const leftX = Math.min(...proj.map((p) => p.x));
  const rightX = Math.max(...proj.map((p) => p.x));
  const shot: Pixels = await ed.pixels({ x: sg.left, y: sg.top, width: sg.width, height: sg.height });
  const SKY = [0x70, 0x88, 0xc8];
  const isSky = (p: readonly number[]): boolean => p.every((v, i) => Math.abs(v - (SKY[i] as number)) <= 8);
  // What the picture shows, with the places where the overlay has drawn something left out (a helper's line may cross the pillar).
  const firstOther = async (points: Pt[]): Promise<number> => {
    const over = await ed.overlayAt(points.map((p) => [p.x, p.y]));
    for (const [i, p] of points.entries()) {
      if ((over[i]?.[3] ?? 0) > 0) continue;
      if (!isSky(shot.at(p.x, p.y))) return i;
    }
    return -1;
  };
  const midX = (leftX + rightX) / 2 - sg.left;
  const topScan = Array.from({ length: 90 }, (_, i): Pt => ({ x: midX, y: topY - sg.top - 40 + i }));
  const topHit = await firstOther(topScan);
  const rowY = topY - sg.top + 18;
  const leftScan = Array.from({ length: 80 }, (_, i): Pt => ({ x: leftX - sg.left - 40 + i, y: rowY }));
  const rightScan = Array.from({ length: 80 }, (_, i): Pt => ({ x: rightX - sg.left + 40 - i, y: rowY }));
  const leftHit = await firstOther(leftScan);
  const rightHit = await firstOther(rightScan);
  const seenTop = topHit < 0 ? Number.NaN : (topScan[topHit] as Pt).y;
  const seenLeft = leftHit < 0 ? Number.NaN : (leftScan[leftHit] as Pt).x;
  const seenRight = rightHit < 0 ? Number.NaN : (rightScan[rightHit] as Pt).x;
  const t = 2.5;
  report.check(
    A,
    `the overlay and the picture agree: seen from the side against the sky, the top and the two sides of a pillar are where the camera maths puts the corners of its box (within ${t} pixels)`,
    near(seenTop, topY - sg.top, t) && near(seenLeft, leftX - sg.left, t) && near(seenRight, rightX - sg.left, t),
    `top ${fix(seenTop, 1)} vs ${fix(topY - sg.top, 1)}; left ${fix(seenLeft, 1)} vs ${fix(leftX - sg.left, 1)}; right ${fix(seenRight, 1)} vs ${fix(rightX - sg.left, 1)} (pixels from the viewport's corner)`,
  );
  await h.view('Game look');
  await h.view('Reset view');
  const overview = await ed.vp3();

  // -- selecting ------------------------------------------------------------------------------------------
  await h.click(await crateAt());
  const first = await selectedName(ed);
  await h.click(await crateAt());
  const second = await selectedName(ed);
  // A place on the floor with nothing else near it: the picture is floor-coloured around it (green) and the overlay has drawn nothing there.
  const looking = await ed.pixels({ x: overview.left, y: overview.top, width: overview.width, height: overview.height });
  let floorPoint: Pt | undefined;
  for (const x of [-6, -4.5, 5.5, 4, -1.5, 1.5, 6, -6]) {
    for (const z of [-3, 1, 3.5, -5, 6]) {
      const at = await ed.vp3Point(x, 0, z);
      const around: [number, number][] = [];
      for (let dx = -10; dx <= 10; dx += 5) for (let dy = -10; dy <= 10; dy += 5) around.push([at.x - overview.left + dx, at.y - overview.top + dy]);
      const overlay = await ed.overlayAt(around);
      const green = around.every(([px, py]) => {
        const c = looking.at(px, py);
        return c[1] > c[0] + 20 && c[1] > c[2] + 10;
      });
      if (green && overlay.every((c) => (c[3] ?? 0) === 0)) {
        floorPoint = at;
        break;
      }
    }
    if (floorPoint) break;
  }
  if (floorPoint) await h.click(floorPoint);
  const third = await selectedName(ed);
  await h.click({ x: overview.left + 60, y: overview.top + 70 });
  const fourth = await selectedName(ed);
  report.check(
    A,
    'a click selects what is in front under the pointer (a crate, not the floor behind it); a second click on it passes to the one below; a click on the floor selects the floor; a click on empty sky clears the selection',
    first === 'Crate 1' && second === 'Floor' && third === 'Floor' && fourth === '',
    `crate: "${first}"; again: "${second}"; the floor ${floorPoint ? `at ${fix(floorPoint.x, 0)},${fix(floorPoint.y, 0)}` : '(no clear place found)'}: "${third}"; the sky: "${fourth}"`,
  );

  // -- moving along an axis ------------------------------------------------------------------------------
  await h.click(await crateAt());
  const sel = await selectedName(ed);
  const snapButton = 'button[aria-label="Snap to the grid"]';
  await ed.page.click(snapButton);
  const stepText = (await ed.page.$eval(snapButton, (e) => e.getAttribute('title') ?? '')).match(/steps of ([\d.]+)/)?.[1];
  const step = Number(stepText);
  const o0 = crate1;
  const along = async (axis: 0 | 1 | 2, from: number, to: number): Promise<void> => {
    const a = [...o0] as V3;
    const b = [...o0] as V3;
    a[axis] += from;
    b[axis] += to;
    await h.drag(await crateAt(a), await crateAt(b));
  };
  /** Undoes the last change and waits until the stored project has the crate back where it began. */
  const back = async (): Promise<void> => {
    await h.undo();
    await h.stored((p) => nearAll(componentOf(p, 'Crate 1', 'Transform3D')?.position as number[] | undefined, o0, 1e-9));
  };
  await along(0, 0.5, 2.5);
  const moved = await h.stored((p) => (componentOf(p, 'Crate 1', 'Transform3D')?.position as number[] | undefined)?.[0] !== o0[0]);
  const movedAt = componentOf(moved, 'Crate 1', 'Transform3D')?.position as number[] | undefined;
  const label = await h.undoLabel();
  report.check(
    A,
    `with snapping on (steps of ${step}) a drag along the red arrow from half a unit out to two and a half units out moves the crate by exactly 2: its stored position is [${o0[0] + 2}, ${o0[1]}, ${o0[2]}]`,
    sel === 'Crate 1' && step > 0 && nearAll(movedAt, [o0[0] + Math.round(2 / step) * step, o0[1], o0[2]], 1e-9) && /^Undo/.test(label),
    `selected "${sel}"; stored ${JSON.stringify(movedAt)}; the undo button says "${label}"`,
  );
  await h.undo();
  const restored = await h.stored((p) => nearAll(componentOf(p, 'Crate 1', 'Transform3D')?.position as number[] | undefined, o0, 1e-9));
  report.check(
    A,
    'one drag is one change: a single Undo puts the crate back exactly where it was',
    nearAll(componentOf(restored, 'Crate 1', 'Transform3D')?.position as number[] | undefined, o0, 1e-9),
    `stored after Undo: ${JSON.stringify(componentOf(restored, 'Crate 1', 'Transform3D')?.position)}`,
  );

  // Without snapping a drag is as exact as the pointer: within a pixel or two of the world.
  await ed.page.click(snapButton);
  await along(2, 0.5, 2.5);
  const free = await h.stored((p) => (componentOf(p, 'Crate 1', 'Transform3D')?.position as number[] | undefined)?.[2] !== o0[2]);
  const freeAt = componentOf(free, 'Crate 1', 'Transform3D')?.position as number[] | undefined;
  report.check(
    A,
    'without snapping a drag along the blue arrow of two units moves the crate by two units to within a few hundredths, and by nothing along the other two axes',
    freeAt !== undefined && near(freeAt[2] as number, o0[2] + 2, 0.08) && freeAt[0] === o0[0] && freeAt[1] === o0[1],
    `stored ${JSON.stringify(freeAt)}; wanted [${o0[0]}, ${o0[1]}, ${o0[2] + 2}]`,
  );
  await back();

  // -- moving over the ground ------------------------------------------------------------------------------
  const c0 = await crateAt();
  await h.drag(c0, { x: c0.x + 50, y: c0.y + 30 });
  const slid = await h.stored((p) => !nearAll(componentOf(p, 'Crate 1', 'Transform3D')?.position as number[] | undefined, o0, 1e-9));
  const slidAt = componentOf(slid, 'Crate 1', 'Transform3D')?.position as number[] | undefined;
  report.check(
    A,
    'dragging the selected crate itself slides it over the floor: it moves in x and z, never in height, in one change',
    slidAt !== undefined &&
      slidAt[1] === o0[1] &&
      (slidAt[0] !== o0[0] || slidAt[2] !== o0[2]) &&
      Math.hypot((slidAt[0] as number) - o0[0], (slidAt[2] as number) - o0[2]) > 0.3,
    `stored ${JSON.stringify(slidAt)}, from ${JSON.stringify(o0)}`,
  );
  await back();

  // -- turning ------------------------------------------------------------------------------------------
  await h.tool('Rotate');
  await ed.page.click(snapButton);
  const g = await ed.vp3();
  const depth = (await ed.vp3Point(...o0)).depth;
  const ringR = 80 * pixelAt(g, depth);
  const ringAt = (a: number): V3 => [o0[0] + ringR * Math.cos(a), o0[1], o0[2] + ringR * Math.sin(a)];
  const a0 = Math.PI / 4;
  const p0 = await ed.vp3Point(...ringAt(a0));
  const p1 = await ed.vp3Point(...ringAt(a0 + 0.02));
  const tl = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const dir = { x: (p1.x - p0.x) / tl, y: (p1.y - p0.y) / tl };
  // Turning the other way round the axis is the way the ring runs when its angle falls: a positive turn about +y takes (cos a, 0, sin a) toward (sin a, 0, -cos a).
  const turn = Math.PI / 2;
  const length = 80 * turn;
  await h.drag(p0, { x: p0.x - dir.x * length, y: p0.y - dir.y * length });
  const turned = await h.stored((p) => componentOf(p, 'Crate 1', 'Transform3D')?.rotation !== undefined);
  const turnedAt = componentOf(turned, 'Crate 1', 'Transform3D');
  const q = turnedAt?.rotation as number[] | undefined;
  const s2 = Math.SQRT1_2;
  report.check(
    A,
    'with snapping on, dragging the green ring a quarter of its circumference turns the crate by exactly 90 degrees about the vertical axis: rotation [0, 0.707107, 0, 0.707107], and its place and size are not touched',
    nearAll(q, [0, s2, 0, s2], 2e-6) && nearAll(turnedAt?.position as number[] | undefined, o0, 1e-9) && turnedAt?.scale === undefined,
    `stored ${JSON.stringify(turnedAt)}`,
  );
  await back();

  // -- scaling ----------------------------------------------------------------------------------------------
  await h.tool('Scale');
  const g2 = await ed.vp3();
  const o2 = await ed.vp3Point(...o0);
  const unit = 96 * pixelAt(g2, o2.depth);
  const tip = await ed.vp3Point(o0[0] + unit, o0[1], o0[2]);
  const len = Math.hypot(tip.x - o2.x, tip.y - o2.y);
  const ux = (tip.x - o2.x) / len;
  const uy = (tip.y - o2.y) / len;
  await h.drag(tip, { x: o2.x + ux * len * 1.5, y: o2.y + uy * len * 1.5 });
  const grown = await h.stored((p) => componentOf(p, 'Crate 1', 'Transform3D')?.scale !== undefined);
  const grownAt = componentOf(grown, 'Crate 1', 'Transform3D')?.scale as number[] | undefined;
  report.check(
    A,
    'with snapping on, dragging the red scale handle out to one and a half times its length makes the crate exactly 1.5 wide and leaves its height and depth alone: scale [1.5, 1, 1]',
    nearAll(grownAt, [1.5, 1, 1], 1e-9),
    `stored scale ${JSON.stringify(grownAt)}`,
  );
  await back();
  await ed.page.click(snapButton);
  await h.tool('Move');

  // -- the keyboard --------------------------------------------------------------------------------------------
  await h.focus();
  const keys = groundKeys(overview.yaw);
  const want = (v: V3, n: number): number[] => [o0[0] + v[0] * n, o0[1] + v[1] * n, o0[2] + v[2] * n];
  await keyboard.press('ArrowRight');
  const right1 = await h.stored((p) => !nearAll(componentOf(p, 'Crate 1', 'Transform3D')?.position as number[] | undefined, o0, 1e-9));
  const right1At = componentOf(right1, 'Crate 1', 'Transform3D')?.position as number[] | undefined;
  await back();
  await h.focus();
  await keyboard.down('Shift');
  await keyboard.press('ArrowUp');
  await keyboard.up('Shift');
  const up10 = await h.stored((p) => !nearAll(componentOf(p, 'Crate 1', 'Transform3D')?.position as number[] | undefined, o0, 1e-9));
  const up10At = componentOf(up10, 'Crate 1', 'Transform3D')?.position as number[] | undefined;
  await back();
  await h.focus();
  await keyboard.press('PageUp');
  const lift = await h.stored((p) => !nearAll(componentOf(p, 'Crate 1', 'Transform3D')?.position as number[] | undefined, o0, 1e-9));
  const liftAt = componentOf(lift, 'Crate 1', 'Transform3D')?.position as number[] | undefined;
  await back();
  await h.focus();
  for (let i = 0; i < 3; i++) await keyboard.down('ArrowLeft');
  await keyboard.up('ArrowLeft');
  const held = await h.stored((p) => !nearAll(componentOf(p, 'Crate 1', 'Transform3D')?.position as number[] | undefined, o0, 1e-9));
  const heldAt = componentOf(held, 'Crate 1', 'Transform3D')?.position as number[] | undefined;
  await back();
  const backAt = await h.stored((p) => nearAll(componentOf(p, 'Crate 1', 'Transform3D')?.position as number[] | undefined, o0, 1e-9));
  report.check(
    A,
    'the arrow keys move the selected crate along the floor the way the screen reads (Right is to the right of the screen, Up is away from the viewer): a quarter of a unit a press, ten times that with Shift, Page Up lifts it; a held key is one change, and one Undo undoes it',
    nearAll(right1At, want(keys.right, 0.25), 1e-9) &&
      nearAll(up10At, want(keys.away, 2.5), 1e-9) &&
      nearAll(liftAt, want([0, 1, 0], 0.25), 1e-9) &&
      nearAll(heldAt, want(keys.right, -0.75), 1e-9) &&
      nearAll(componentOf(backAt, 'Crate 1', 'Transform3D')?.position as number[] | undefined, o0, 1e-9),
    `Right ${JSON.stringify(right1At)}; Shift+Up ${JSON.stringify(up10At)}; Page Up ${JSON.stringify(liftAt)}; Left held 3 times ${JSON.stringify(heldAt)}; the camera is turned ${fix(overview.yaw, 2)} rad`,
  );

  // -- Escape ------------------------------------------------------------------------------------------------
  const before = JSON.stringify((await h.stored())?.scenes);
  const e0 = await crateAt([o0[0] + 0.5, o0[1], o0[2]]);
  const e1 = await crateAt([o0[0] + 2.5, o0[1], o0[2]]);
  await h.drag(e0, e1, { keep: true });
  await ed.frames(3);
  const during = await ed.page.$eval('.vp-area', (e) => (e as HTMLElement).dataset.gesture ?? '');
  await keyboard.press('Escape');
  await mouse.up();
  await settle(ed);
  const after = JSON.stringify((await h.stored())?.scenes);
  const still = await selectedName(ed);
  report.check(
    A,
    'Escape in the middle of a drag cancels it: the crate goes back and nothing is stored; the crate stays selected',
    during === 'drag' && before === after && still === 'Crate 1',
    `gesture during the drag: ${during}; the stored project is ${before === after ? 'unchanged' : 'CHANGED'}; selected: "${still}"`,
  );

  // -- the view --------------------------------------------------------------------------------------------------
  const unchangedProject = JSON.stringify((await h.stored())?.scenes);
  const v0 = await ed.vp3();
  const shotBefore = await ed.pixels({ x: v0.left, y: v0.top, width: v0.width, height: v0.height });
  const sky = { x: v0.left + 60, y: v0.top + 70 };
  await h.drag(sky, { x: sky.x + 100, y: sky.y + 25 });
  const v1 = await ed.vp3();
  const shotAfter = await ed.pixels({ x: v1.left, y: v1.top, width: v1.width, height: v1.height });
  let differing = 0;
  for (let i = 0; i < shotBefore.data.length; i += 4 * 16)
    if (shotBefore.data[i] !== shotAfter.data[i] || shotBefore.data[i + 1] !== shotAfter.data[i + 1]) differing++;
  report.check(
    A,
    'dragging on empty sky turns the view around what it looks at (a drag of 100 pixels is 0.8 radians), draws a new picture and changes nothing in the project',
    near(wrap(v1.yaw - (v0.yaw - 0.8)), 0, 2e-3) &&
      near(v1.pitch, v0.pitch + 25 * 0.008, 2e-3) &&
      near(v1.distance, v0.distance, 1e-6) &&
      differing > 200 &&
      unchangedProject === JSON.stringify((await h.stored())?.scenes),
    `yaw ${fix(v0.yaw)} to ${fix(v1.yaw)}, pitch ${fix(v0.pitch)} to ${fix(v1.pitch)}; ${differing} of ${Math.floor(shotBefore.data.length / 64)} sampled pixels differ; the project is unchanged`,
  );

  await mouse.move(v1.left + v1.width / 2, v1.top + v1.height / 2);
  await mouse.wheel({ deltaY: -300 });
  await settle(ed);
  const v2 = await ed.vp3();
  report.check(
    A,
    'the wheel moves the camera toward what it looks at: 300 units of wheel is a factor of e^-0.45',
    near(v2.distance / v1.distance, Math.exp(-0.45), 1e-3) && near(v2.yaw, v1.yaw, 1e-9) && near(v2.pitch, v1.pitch, 1e-9),
    `distance ${fix(v1.distance)} to ${fix(v2.distance)} (ratio ${fix(v2.distance / v1.distance, 4)}, wanted ${fix(Math.exp(-0.45), 4)})`,
  );

  const pa = { x: v2.left + v2.width * 0.5, y: v2.top + v2.height * 0.2 };
  await h.drag(pa, { x: pa.x + 60, y: pa.y - 40 }, { button: 'right' });
  const v3 = await ed.vp3();
  // The scene follows the pointer: the target moves by -dx right + dy up, one pixel being `2 d tan(fov/2) / height` world units at the distance of the target.
  const unitPx = pixelAt(v2, v2.distance);
  const f: V3 = [-Math.cos(v2.pitch) * Math.sin(v2.yaw), -Math.sin(v2.pitch), -Math.cos(v2.pitch) * Math.cos(v2.yaw)];
  const rl = Math.hypot(f[0], f[2]);
  const rt: V3 = [-f[2] / rl, 0, f[0] / rl];
  const upv: V3 = [rt[1] * f[2] - rt[2] * f[1], rt[2] * f[0] - rt[0] * f[2], rt[0] * f[1] - rt[1] * f[0]];
  const wantT: V3 = [0, 1, 2].map((i) => (v2.target[i] as number) - 60 * unitPx * (rt[i] as number) + -40 * unitPx * (upv[i] as number)) as V3;
  report.check(
    A,
    "dragging with the right button slides the view with the pointer (the target moves by the distance dragged, in the screen's plane) without turning it",
    nearAll(v3.target, wantT, 2e-3) && near(v3.yaw, v2.yaw, 1e-9) && near(v3.distance, v2.distance, 1e-9),
    `target ${JSON.stringify(v2.target.map((n) => fix(n)))} to ${JSON.stringify(v3.target.map((n) => fix(n)))}, wanted ${JSON.stringify(wantT.map((n) => fix(n)))}`,
  );

  const pm = { x: v3.left + v3.width * 0.5, y: v3.top + v3.height * 0.2 };
  await h.drag(pm, { x: pm.x, y: pm.y + 50 }, { button: 'middle' });
  const v4 = await ed.vp3();
  report.check(
    A,
    'dragging with the middle button moves the camera in and out (50 pixels down is a factor of e^0.4)',
    near(v4.distance / v3.distance, Math.exp(0.4), 2e-3) && nearAll(v4.target, v3.target, 1e-9),
    `distance ${fix(v3.distance)} to ${fix(v4.distance)} (ratio ${fix(v4.distance / v3.distance, 4)}, wanted ${fix(Math.exp(0.4), 4)})`,
  );

  await h.view('Game camera');
  const gc = await ed.vp3();
  // The game's camera: follows the Player (at [0, 0, 5]) from [0, 4.5, 7.5] away, looking at a point 1 above it.
  const eyeW: V3 = [0, 4.5, 12.5];
  const tgt: V3 = [0, 1, 5];
  const dist = Math.hypot(eyeW[0] - tgt[0], eyeW[1] - tgt[1], eyeW[2] - tgt[2]);
  report.check(
    A,
    "the Game camera view is the game's own camera: the point it looks at, how far it is, how it is tilted and its field of view are what the Camera entity makes of the Player's place and its offset",
    nearAll(gc.target, tgt, 1e-3) &&
      near(gc.distance, dist, 1e-3) &&
      near(gc.yaw, 0, 1e-3) &&
      near(gc.pitch, Math.asin(3.5 / dist), 1e-3) &&
      near(gc.fovY, Math.PI / 3, 1e-3),
    `target ${JSON.stringify(gc.target.map((n) => fix(n)))}, distance ${fix(gc.distance)} (wanted ${fix(dist)}), yaw ${fix(gc.yaw)}, pitch ${fix(gc.pitch)} (wanted ${fix(Math.asin(3.5 / dist))}), fov ${fix(gc.fovY)}`,
  );
  await h.view('Top view');
  const top = await ed.vp3();
  await h.view('Front view');
  const front = await ed.vp3();
  await h.view('Reset view');
  const reset = await ed.vp3();
  report.check(
    A,
    'Top view looks straight down (89 degrees, the most the camera tilts), Front view looks level from the front, and Reset view returns to the view the scene opened with',
    near(top.pitch, (89 * Math.PI) / 180, 1e-4) &&
      near(front.pitch, 0, 1e-4) &&
      near(front.yaw, 0, 1e-4) &&
      nearAll([reset.yaw, reset.pitch, reset.distance, ...reset.target], [overview.yaw, overview.pitch, overview.distance, ...overview.target], 1e-4),
    `top pitch ${fix(top.pitch, 4)}; front pitch ${fix(front.pitch)}, yaw ${fix(front.yaw)}; reset distance ${fix(reset.distance)} (opened at ${fix(overview.distance)})`,
  );

  // -- a camera and a light ------------------------------------------------------------------------------------
  await ed.press('.tree [role=treeitem]', 'Camera');
  await settle(ed);
  await ed.page.click(snapButton);
  const cam = stored0?.scenes.flatMap((s) => s.entities).find((e) => e.name === 'Camera')?.components as {
    Transform3D: { position: V3 };
    Camera3D: { offset: V3 };
  };
  const eye: V3 = [0, 4.5, 12.5];
  await h.drag(await ed.vp3Point(eye[0], eye[1] + 0.5, eye[2]), await ed.vp3Point(eye[0], eye[1] + 1.5, eye[2]));
  const camMoved = await h.stored((p) => (componentOf(p, 'Camera', 'Camera3D')?.offset as number[] | undefined)?.[1] !== cam.Camera3D.offset[1]);
  report.check(
    A,
    "a camera that follows something has its handles at its eye: dragging the green arrow up by one unit changes the camera's offset to [0, 5.5, 7.5], and not its own place",
    nearAll(componentOf(camMoved, 'Camera', 'Camera3D')?.offset as number[] | undefined, [0, 5.5, 7.5], 1e-9) &&
      nearAll(componentOf(camMoved, 'Camera', 'Transform3D')?.position as number[] | undefined, cam.Transform3D.position, 1e-9),
    `Camera3D ${JSON.stringify(componentOf(camMoved, 'Camera', 'Camera3D'))}; Transform3D ${JSON.stringify(componentOf(camMoved, 'Camera', 'Transform3D'))}`,
  );
  await h.undo();
  await ed.page.click(snapButton);

  await ed.press('.tree [role=treeitem]', 'Sun');
  await settle(ed);
  await h.tool('Rotate');
  const sg2 = await ed.vp3();
  const home: V3 = [0, 4, 0];
  const dir0 = [-0.4, -1, -0.3];
  const dl = Math.hypot(...dir0);
  const sunDepth = projectWith(sg2, home).depth;
  const lu = 96 * pixelAt(sg2, sunDepth);
  const handle = projectWith(sg2, [
    home[0] + ((dir0[0] as number) / dl) * lu,
    home[1] + ((dir0[1] as number) / dl) * lu,
    home[2] + ((dir0[2] as number) / dl) * lu,
  ]);
  const sunO = projectWith(sg2, home);
  const goal = { x: sunO.x + 40, y: sunO.y + 10 };
  await h.drag(handle, goal);
  const sun = await h.stored((p) => JSON.stringify(componentOf(p, 'Sun', 'Light')?.direction) !== JSON.stringify(dir0));
  const nd = componentOf(sun, 'Sun', 'Light')?.direction as number[] | undefined;
  const sg3 = await ed.vp3();
  const nl = nd ? Math.hypot(nd[0] as number, nd[1] as number, nd[2] as number) : 0;
  const under = nd ? projectWith(sg3, [home[0] + (nd[0] as number) * lu, home[1] + (nd[1] as number) * lu, home[2] + (nd[2] as number) * lu]) : { x: 0, y: 0 };
  report.check(
    A,
    "turning a light with its handle changes the light's own direction (a unit vector), and the handle ends up under the pointer",
    nd !== undefined && near(nl, 1, 2e-3) && Math.hypot(under.x - goal.x, under.y - goal.y) <= 3,
    `Light.direction ${JSON.stringify(nd)} (length ${fix(nl, 4)}); the handle is ${fix(Math.hypot(under.x - goal.x, under.y - goal.y), 1)} px from the pointer`,
  );
  await h.undo();
  await h.tool('Move');

  // -- collision shapes -------------------------------------------------------------------------------------------
  await h.click({ x: overview.left + 60, y: overview.top + 70 });
  const crate2 = componentOf(stored0, 'Crate 2', 'Transform3D')?.position as V3;
  // A vertical edge of the crate's collision box (the crate is a unit cube, as is its collider): the corner nearest the camera.
  const edge: Pt[] = [];
  for (let i = 1; i < 10; i++) edge.push(await ed.vp3Point(crate2[0] + 0.5, crate2[1] - 0.5 + i / 10, crate2[2] + 0.5));
  const onEdge = async (): Promise<number> => {
    const px = await ed.overlayAt(edge.map((p) => [p.x - overview.left, p.y - overview.top]));
    return px.filter((c) => (c[3] ?? 0) > 150 && (c[1] as number) > (c[0] as number) + 40 && (c[1] as number) > 150).length;
  };
  const hiddenHits = await onEdge();
  await h.view('Collision shapes');
  const shownHits = await onEdge();
  report.check(
    A,
    "the Collision shapes button draws every collision shape (green dashed lines on the edge of Crate 2's collision box), and takes them away again",
    hiddenHits === 0 && shownHits >= 2,
    `overlay pixels of the shape's colour along the edge: ${hiddenHits} before, ${shownHits} after`,
  );
  await h.view('Collision shapes');

  const seen = await ed.vp3();
  const lost = await ed.loseGraphics({ x: seen.left, y: seen.top, width: seen.width, height: seen.height });
  report.check(
    A,
    'when the browser takes the graphics away the scene view says so, and the same picture comes back by itself',
    /getting it back/.test(lost.said) && lost.back && lost.other === 0,
    `it said "${lost.said}"; back: ${lost.back}; ${lost.other} pixels are others`,
  );

  await ed.page.screenshot({ path: shotPath('viewport3d.png') });
  report.check(
    A,
    'the desktop run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();

  // -- a game that is both -------------------------------------------------------------------------------------------
  {
    const { context: hc, ed: he } = await openGemGarden(browser, base, 'Empty 2D + 3D game');
    await he.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
    await settle(he);
    const buttons = await he.page.$$eval('.vp-dim button', (b) => b.map((x) => `${x.textContent}:${x.getAttribute('aria-pressed')}`));
    const threeD = await he.page.$eval('.vp-overlay', (o) => (o as HTMLElement).dataset.view?.split(',').length ?? 0);
    await he.press('.vp-dim button', '2D');
    await he.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
    await settle(he);
    const twoD = await he.page.$eval('.vp-overlay', (o) => (o as HTMLElement).dataset.view?.split(',').length ?? 0);
    await he.press('.vp-dim button', '3D');
    await he.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
    await settle(he);
    const back = await he.page.$eval('.vp-overlay', (o) => (o as HTMLElement).dataset.view?.split(',').length ?? 0);
    report.check(
      A,
      'a game that is both 2D and 3D opens on its 3D view and has a 2D | 3D switch in the tool strip: the 2D button shows the 2D viewport (its camera is three numbers) and the 3D button brings the 3D one back (eight)',
      JSON.stringify(buttons) === JSON.stringify(['3D:true', '2D:false']) && threeD === 8 && twoD === 3 && back === 8,
      `buttons ${buttons.join(' ')}; the overlay reports ${threeD} numbers in 3D, ${twoD} in 2D, ${back} in 3D again`,
    );
    report.check(A, 'the 2D + 3D run was clean', he.problems.length === 0 && (await he.violations()).length === 0, clean(he));
    await hc.close();
  }

  // -- something small in a large world is found by its name -----------------------------------------------------------
  {
    const { context: wc, ed: we } = await openGemGarden(browser, base, 'Where the Wind Sleeps');
    await we.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
    const all = (await we.saved())?.scenes[0]?.entities ?? [];
    /** Double-clicks a name in the scene tree; the numbers of the view then, which are three in the 2D part and eight in the 3D part. */
    const goTo = async (name: string, numbers: number): Promise<number[]> => {
      await we.findInTree(all.find((e) => e.name === name)?.id);
      const there = (n: number): boolean => document.querySelector<HTMLElement>('.vp-area[data-drawn] .vp-overlay')?.dataset.view?.split(',').length === n;
      await we.page.waitForFunction(there, { timeout: 8000 }, numbers).catch(() => undefined);
      await settle(we);
      return we.page.$eval('.vp-overlay', (o) => (o as HTMLElement).dataset.view?.split(',').map(Number) ?? []);
    };
    const [x = 0, y = 0, z = 0] = (all.find((e) => e.name === 'Breeze 8')?.components.Transform3D as { position: number[] }).position;
    const breeze = await goTo('Breeze 8', 8);
    const name1 = await selectedName(we);
    await we.page.screenshot({ path: shotPath('viewport3d-found.png') });
    const words = await goTo('Title 2', 3);
    const name2 = await selectedName(we);
    const again = await goTo('Breeze 8', 8);
    const close = (v: number[]): boolean => v.length === 8 && Math.hypot((v[0] ?? 0) - x, (v[1] ?? 0) - y, (v[2] ?? 0) - z) < 0.6 && (v[5] ?? 99) < 12;
    report.check(
      A,
      'a double click on a name in the scene tree brings even something small into the middle of the view; words on the screen are shown in the 2D part, and a breeze in the 3D part again',
      close(breeze) && name1 === 'Breeze 8' && words.length === 3 && name2 === 'Title 2' && close(again),
      `Breeze 8 at ${x}, ${y}, ${z}: looks at ${breeze.slice(0, 3)} from ${breeze[5]} m; Title 2: ${words.length} numbers; then ${again.slice(0, 3)}`,
    );
    report.check(A, 'the run in the large world was clean', we.problems.length === 0 && (await we.violations()).length === 0, clean(we));
    await wc.close();
  }

  // -- a browser without WebGL2 --------------------------------------------------------------------------------------
  {
    const { context: nc, ed: ne } = await openGemGarden(
      browser,
      base,
      'Gem Garden',
      undefined,
      `const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return /webgl/.test(String(type)) ? null : get.call(this, type, ...rest); };`,
    );
    await ne.wait('.vp-note');
    await ne.page.waitForFunction(() => document.querySelector('.vp-loading') === null, { timeout: 8000 });
    await settle(ne);
    const note = await ne.page.$eval('.vp-note', (n) => n.textContent ?? '');
    const target = await ne.vp3Point(...crate1);
    await ne.page.mouse.click(target.x, target.y);
    await settle(ne);
    const pick = await selectedName(ne);
    report.check(
      A,
      'in a browser without WebGL2 the 3D viewport says so and still works on outlines: the crate can be clicked and is selected',
      /cannot be drawn/.test(note) && pick === 'Crate 1',
      `note: "${note.slice(0, 100)}"; clicking the crate selected "${pick}"`,
    );
    report.check(A, 'that run was clean too', ne.problems.length === 0 && (await ne.violations()).length === 0, clean(ne));
    await nc.close();
  }
}

/** The 3D viewport under a finger: a phone-sized screen with touch, driven with the browser's own touch events. */
export async function viewport3dTouch(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const A = 'viewport 3D (touch)';
  const { context, ed } = await openGemGarden(browser, base, 'Gem Garden', PHONE);
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
  await settle(ed);
  const stored0 = await ed.savedUntil((p) => p.scenes.length > 0);
  const crate1 = componentOf(stored0, 'Crate 1', 'Transform3D')?.position as V3;
  const cdp = await ed.page.createCDPSession();
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Pt[]): Promise<void> => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: i + 1 })) });
  };
  const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const tap = async (p: Pt): Promise<void> => {
    await touch('touchStart', [p]);
    await touch('touchEnd', []);
    await settle(ed);
  };
  const finger = async (a: Pt, b: Pt): Promise<void> => {
    await touch('touchStart', [a]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [lerp(a, b, i / 6)]);
    await touch('touchEnd', []);
    await settle(ed);
  };
  const marked = (): Promise<boolean> => ed.page.$('.strip .dot').then((d) => d !== null);
  const inspectorName = async (): Promise<string> => {
    await ed.side();
    await ed.wait('.sheet #entity-name');
    const name = await ed.page.$eval('#entity-name', (e) => (e as HTMLInputElement).value);
    await (await ed.wait('.sheet .panel-head button[aria-label^="Close"]')).click();
    await ed.frames(2);
    return name;
  };
  const at = async (p: readonly number[]): Promise<Pt> => ed.vp3Point(p[0] as number, p[1] as number, p[2] as number);

  const small = await ed.page.$$eval('.vp-bar button', (l) =>
    l
      .map((b) => ({ n: b.getAttribute('aria-label') ?? b.textContent ?? '', r: b.getBoundingClientRect() }))
      .filter(({ r }) => r.width < 43.5 || r.height < 43.5)
      .map(({ n, r }) => `${n} ${r.width.toFixed(0)}x${r.height.toFixed(0)}`),
  );
  await ed.page.click('.vp-view button.vp-zoom');
  await ed.wait('.vp-menu');
  const items = await ed.page.$$eval('.vp-menu button', (l) =>
    l.map((b) => ({ n: b.textContent ?? '', r: b.getBoundingClientRect() })).map(({ n, r }) => ({ n, w: r.width, h: r.height, right: r.right, left: r.left })),
  );
  const screenW = await ed.page.evaluate(() => window.innerWidth);
  const smallItems = items.filter((i) => i.w < 43.5 || i.h < 43.5).map((i) => `${i.n} ${i.w.toFixed(0)}x${i.h.toFixed(0)}`);
  const off = items.filter((i) => i.left < 0 || i.right > screenW).map((i) => i.n);
  report.check(
    A,
    'every button of the 3D tool strip and every item of the View menu is at least 44 x 44 CSS pixels on a phone, and the menu is inside the screen',
    small.length === 0 && smallItems.length === 0 && off.length === 0 && items.length >= 10,
    `${items.length} menu items; too small: ${[...small, ...smallItems].join('; ') || 'none'}; outside the screen: ${off.join(', ') || 'none'}`,
  );
  await ed.page.click('.vp-view button.vp-zoom');
  await ed.frames(2);

  const o0 = crate1;
  await tap(await at(o0));
  const dot = await marked();
  const name = await inspectorName();
  report.check(
    A,
    'a tap on a crate with a finger selects it (the Inspector tab shows a dot and the inspector names it)',
    dot && name === 'Crate 1',
    `Inspector tab marked: ${dot}; the inspector names "${name}"`,
  );

  // A drag that starts on the selected crate moves it over the floor.
  const c = await at(o0);
  await finger(c, { x: c.x + 40, y: c.y + 24 });
  const slid = await ed.savedUntil((p) => JSON.stringify(componentOf(p, 'Crate 1', 'Transform3D')?.position) !== JSON.stringify(o0));
  const slidAt = componentOf(slid, 'Crate 1', 'Transform3D')?.position as number[] | undefined;
  report.check(
    A,
    'dragging the selected crate with a finger slides it over the floor, never in height (one stored change)',
    slidAt !== undefined && slidAt[1] === o0[1] && Math.hypot((slidAt[0] as number) - o0[0], (slidAt[2] as number) - o0[2]) > 0.3,
    `stored ${JSON.stringify(slidAt)}, from ${JSON.stringify(o0)}`,
  );

  // A drag that starts on the sky turns the view, and the project does not change.
  const stored1 = JSON.stringify((await ed.savedUntil(() => true))?.scenes);
  const v0 = await ed.vp3();
  const sky = { x: v0.left + 60, y: v0.top + 110 };
  await finger(sky, { x: sky.x + 80, y: sky.y + 10 });
  const v1 = await ed.vp3();
  report.check(
    A,
    'dragging a finger on empty sky turns the view around what it looks at (80 pixels is 0.64 radians) and changes nothing in the project',
    near(wrap(v1.yaw - (v0.yaw - 0.64)), 0, 3e-3) && stored1 === JSON.stringify((await ed.savedUntil(() => true))?.scenes),
    `yaw ${fix(v0.yaw)} to ${fix(v1.yaw)}; project ${stored1 === JSON.stringify((await ed.savedUntil(() => true))?.scenes) ? 'unchanged' : 'CHANGED'}`,
  );

  // Two fingers: the distance between them sets the distance of the camera.
  const g = await ed.vp3();
  const m0 = { x: g.left + g.width * 0.5, y: g.top + g.height * 0.4 };
  const a0 = { x: m0.x - 80, y: m0.y };
  const b0 = { x: m0.x + 80, y: m0.y };
  const a1 = { x: m0.x - 40, y: m0.y };
  const b1 = { x: m0.x + 40, y: m0.y };
  await touch('touchStart', [a0]);
  await touch('touchStart', [a0, b0]);
  for (let i = 1; i <= 6; i++) await touch('touchMove', [lerp(a0, a1, i / 6), lerp(b0, b1, i / 6)]);
  await ed.frames(3);
  const during = await ed.page.$eval('.vp-area', (e) => (e as HTMLElement).dataset.gesture ?? '');
  await touch('touchEnd', []);
  await settle(ed);
  const g2 = await ed.vp3();
  report.check(
    A,
    'two fingers pinch: bringing them together from 160 to 80 pixels apart doubles the distance of the camera (and the project is untouched)',
    during === 'pinch' &&
      near(g2.distance / g.distance, 2, 4e-3) &&
      near(g2.yaw, g.yaw, 1e-9) &&
      stored1 === JSON.stringify((await ed.savedUntil(() => true))?.scenes),
    `gesture while the fingers were down: ${during}; distance ${fix(g.distance)} to ${fix(g2.distance)}`,
  );

  // A tap on empty sky clears the selection.
  await tap({ x: g2.left + 60, y: g2.top + 110 });
  report.check(A, 'a tap on empty sky clears the selection', !(await marked()), `Inspector tab marked: ${await marked()}`);

  const overflow = await ed.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await ed.page.screenshot({ path: shotPath('viewport3d-phone.png') });
  report.check(A, 'the page does not scroll sideways on a phone', overflow <= 0, `scrollWidth - innerWidth = ${overflow}`);
  report.check(
    A,
    'the phone run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}
