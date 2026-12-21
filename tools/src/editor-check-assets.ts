/**
 * Checks of the asset browser in a real browser (the `assets` group of `editor-check.ts`): headless Chrome, the real build, the real
 * engine. A scripted person adds the engine's pictures and meshes to a new 2D game and a new 3D game, looks at them, changes how a
 * sprite sheet is cut into frames, puts assets in the scene and on an entity, renames and removes them, and the checks read the project
 * from the browser's own storage and the screen from its pixels. A phone-sized run does the same with touch taps.
 */
import type { Browser } from 'puppeteer-core';
import { type Ed, entityNamed, openEditor, PHONE, type Report, type SavedProject, shotPath, sleep } from './editor-kit.ts';

interface StoredAsset {
  id: string;
  kind: string;
  source: string;
  grid?: { cell: number[]; columns: number; frames: number; origin?: number[] };
  repeat?: boolean;
}
type Stored = SavedProject & { assets?: StoredAsset[]; prefabs?: { id: string; name: string; components: Record<string, unknown> }[] };

const A = 'asset browser';
const ids = (p: Stored | undefined): string[] => (p?.assets ?? []).map((a) => a.id);
const assetOf = (p: Stored | undefined, id: string): StoredAsset | undefined => p?.assets?.find((a) => a.id === id);

async function openNew(browser: Browser, base: string, template: string, viewport?: typeof PHONE) {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, viewport ? { viewport } : {});
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await ed.press('.dialog button.choice', template);
  await ed.wait('.editor .workspace');
  return { context, ed };
}

const until = (ed: Ed, ok: (p: Stored) => boolean, timeout = 6000): Promise<Stored | undefined> =>
  ed.savedUntil(ok as (p: SavedProject) => boolean, timeout) as Promise<Stored | undefined>;

/** Waits until the viewport stops drawing. */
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

/** Presses a tab of the left panel (on a phone the panel is a sheet that has to be open). */
const tab = (ed: Ed, name: 'Scene' | 'Assets' | 'Scripts'): Promise<void> => ed.press('.seg button', name);

/** The ids of the assets in the list, in the order they are shown. */
const listed = (ed: Ed): Promise<string[]> => ed.page.$$eval('.asset-list > li', (els) => els.map((e) => (e as HTMLElement).dataset.asset ?? ''));

/**
 * Waits until an element has stopped moving. The list scrolls to the open asset a moment after it appears, so a click aimed
 * in the first frames after switching tabs can land on whatever slid under the pointer; a person's slower hand never does.
 */
async function still(ed: Ed, selector: string): Promise<void> {
  await ed.page.evaluate(
    (sel) =>
      new Promise<void>((resolve) => {
        let last = '';
        let same = 0;
        const step = (): void => {
          const r = document.querySelector(sel)?.getBoundingClientRect();
          const now = r ? `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}` : '';
          same = now === last ? same + 1 : 0;
          last = now;
          if (same >= 8) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    selector,
  );
}

async function openAsset(ed: Ed, id: string): Promise<void> {
  await still(ed, `.asset-list > li[data-asset="${id}"] .asset-open`);
  const open = await ed.page.$eval(`.asset-list > li[data-asset="${id}"] .asset-open`, (b) => b.getAttribute('aria-expanded') === 'true');
  if (!open) await ed.page.click(`.asset-list > li[data-asset="${id}"] .asset-open`);
  try {
    await ed.wait(`.asset-list > li[data-asset="${id}"] .asset-detail`);
  } catch (e) {
    const state = await ed.page.evaluate(() =>
      [...document.querySelectorAll('.asset-list > li')]
        .map((li) => `${(li as HTMLElement).dataset.asset}:${li.querySelector('.asset-open')?.getAttribute('aria-expanded')}`)
        .join(' '),
    );
    await ed.page.screenshot({ path: shotPath('assets-open-failed.png') });
    throw new Error(`asset ${id} did not open (was open before: ${open}; list now: ${state}): ${e instanceof Error ? e.message.slice(0, 80) : e}`);
  }
}

const act = (ed: Ed, text: string): Promise<void> => ed.press('.asset-detail .actions button', text);
const toastsOf = (ed: Ed): Promise<string[]> => ed.page.$$eval('.toast', (els) => els.map((e) => e.textContent ?? ''));
const undo = (ed: Ed): Promise<void> => ed.page.click('button[aria-label^="Undo"]');

/** What a canvas holds: whether the page says it drew it, its size, and how many of its pixels show something. */
async function canvasOf(
  ed: Ed,
  selector: string,
): Promise<{ drawn: string; width: number; height: number; shown: number; teal: number; sig: number } | undefined> {
  return ed.page.evaluate((sel) => {
    const c = document.querySelector<HTMLCanvasElement>(sel);
    if (!c) return undefined;
    if (c.width === 0 || c.height === 0) return { drawn: c.dataset.drawn ?? '', width: c.width, height: c.height, shown: 0, teal: 0, sig: 0 };
    // Read a copy: the page's own canvas was made without the read-often hint, and reading it again and again makes Chrome warn.
    const copy = document.createElement('canvas');
    copy.width = c.width;
    copy.height = c.height;
    const ctx = copy.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { drawn: c.dataset.drawn ?? '', width: c.width, height: c.height, shown: 0, teal: 0, sig: 0 };
    ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let shown = 0;
    let teal = 0;
    let sig = 0;
    for (let i = 0; i < d.length; i += 4) {
      sig = (sig * 31 + (d[i] as number) * 3 + (d[i + 1] as number) * 5 + (d[i + 2] as number) * 7 + (d[i + 3] as number)) >>> 0;
      if ((d[i + 3] as number) > 0) shown++;
      if (
        Math.abs((d[i] as number) - 79) < 30 &&
        Math.abs((d[i + 1] as number) - 209) < 30 &&
        Math.abs((d[i + 2] as number) - 197) < 30 &&
        (d[i + 3] as number) > 200
      )
        teal++;
    }
    return { drawn: c.dataset.drawn ?? '', width: c.width, height: c.height, shown, teal, sig };
  }, selector);
}

/** The question autosave asks (a bar at the top), waited for; undefined when none came. */
async function saveQuestion(ed: Ed): Promise<string | undefined> {
  try {
    await ed.page.waitForSelector('.bar.warn', { timeout: 6000, visible: true });
  } catch {
    return undefined;
  }
  return ed.page.$eval('.bar.warn', (b) => b.textContent ?? '');
}

/** A file of the stored project, waited for (it is written a moment after the project's own file). */
async function fileText(ed: Ed, path: string): Promise<string> {
  const end = Date.now() + 8000;
  for (;;) {
    try {
      return await ed.readFile(path);
    } catch (e) {
      if (Date.now() > end) throw e;
      await sleep(100);
    }
  }
}

/** True when the box (CSS pixels) of the page holds more than `least` pixels unlike the one at its corner. */
async function somethingAt(ed: Ed, x: number, y: number, half: number, least: number): Promise<{ other: number; ok: boolean }> {
  const size = Math.round(half * 2);
  const px = await ed.pixels({ x: Math.round(x - half), y: Math.round(y - half), width: size, height: size });
  const other = px.countOther(0, 0, Math.min(size, px.width), Math.min(size, px.height), px.at(1, 1), 8);
  return { other, ok: other >= least };
}

export async function assets(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew(browser, base, 'Empty 2D game');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
  await settle(ed);

  // -- nothing yet, and the sheet that adds ---------------------------------------------------------------------
  await tab(ed, 'Assets');
  await ed.wait('.toolbar button.primary');
  const empty = await ed.text();
  report.check(
    A,
    'a new project has no assets, and the Assets tab says so and offers Add asset',
    /no assets yet/i.test(empty) && (await listed(ed)).length === 0,
    'the tab says: "This project has no assets yet."',
  );

  await ed.press('.toolbar button.primary', 'Add asset');
  await ed.wait('.dialog li.builtin');
  await sleep(200);
  const sheet = await ed.page.$$eval('li.builtin', (rows) =>
    rows.map((r) => {
      const c = r.querySelector('canvas');
      return {
        source: (r as HTMLElement).dataset.source ?? '',
        drawn: c?.dataset.drawn ?? '',
        buttons: [...r.querySelectorAll('.actions button')].map((b) => b.getAttribute('aria-label') ?? ''),
        text: r.textContent ?? '',
      };
    }),
  );
  const shown: number[] = [];
  for (const row of sheet) {
    const k = await canvasOf(ed, `li.builtin[data-source="${row.source}"] canvas`);
    shown.push(k?.shown ?? 0);
  }
  report.check(
    A,
    'Add asset lists the 13 pictures and meshes that come with the engine, each with a picture that was really drawn and what it is',
    sheet.length === 13 && sheet.every((r) => r.drawn === 'yes') && shown.every((n) => n > 40),
    `${sheet.length} rows; drawn: ${sheet.map((r) => r.drawn).join(',')}; visible pixels each: ${shown.join(',')}`,
  );
  const hero = sheet.find((r) => r.source === 'builtin:hero');
  const gem = sheet.find((r) => r.source === 'builtin:gem');
  report.check(
    A,
    'each row says how big it is and what it looks like (a picture in pixels, a mesh in triangles)',
    /128 × 32 pixels/.test(hero?.text ?? '') && /8 triangles/.test(gem?.text ?? '') && /four 32x32 walk frames/.test(hero?.text ?? ''),
    `hero: "${(hero?.text ?? '').slice(0, 100)}"; gem: "${(gem?.text ?? '').slice(0, 80)}"`,
  );
  const buttonsOf = (source: string): string => (sheet.find((r) => r.source === source)?.buttons ?? []).join(' | ');
  report.check(
    A,
    'a picture with a grid can be a sprite sheet or a texture, one without a grid only a texture, a mesh only a mesh',
    /sprite sheet/.test(buttonsOf('builtin:hero')) &&
      /texture/.test(buttonsOf('builtin:hero')) &&
      !/sprite sheet/.test(buttonsOf('builtin:crate')) &&
      /texture/.test(buttonsOf('builtin:crate')) &&
      /mesh/.test(buttonsOf('builtin:cube')) &&
      !/texture/.test(buttonsOf('builtin:cube')),
    `hero: ${buttonsOf('builtin:hero')}; crate: ${buttonsOf('builtin:crate')}; cube: ${buttonsOf('builtin:cube')}`,
  );

  // -- adding ----------------------------------------------------------------------------------------------------
  await ed.page.click('button[aria-label="Add hero as a sprite sheet"]');
  const added = await until(ed, (p) => ids(p).includes('hero'));
  const hero0 = assetOf(added, 'hero');
  report.check(
    A,
    "adding hero as a sprite sheet stores the asset with the engine's suggested grid",
    hero0?.kind === 'atlas' && hero0.source === 'builtin:hero' && JSON.stringify(hero0.grid) === JSON.stringify({ cell: [32, 32], columns: 4, frames: 4 }),
    JSON.stringify(hero0),
  );
  await sleep(150);
  const rowText = await ed.page.$eval('li.builtin[data-source="builtin:hero"]', (r) => r.textContent ?? '');
  report.check(A, 'the sheet stays open and its row says where the picture is in the project', /In this project as hero/.test(rowText), rowText.slice(-60));
  await ed.page.click('button[aria-label="Add hero as a texture"]');
  await ed.page.click('button[aria-label="Add coin as a sprite sheet"]');
  await ed.page.click('button[aria-label="Add crate as a texture"]');
  const four = await until(ed, (p) => ids(p).length === 4);
  report.check(
    A,
    'the same picture added again as another kind gets another name (hero, then hero-texture), and the others are added in turn',
    JSON.stringify(ids(four)) === JSON.stringify(['hero', 'hero-texture', 'coin', 'crate']),
    JSON.stringify(ids(four)),
  );
  await ed.page.keyboard.press('Escape');
  await sleep(100);
  const closed = (await ed.page.$('.dialog')) === null;
  report.check(A, 'Escape closes the sheet', closed, closed ? 'closed' : 'still open');

  // -- the list and one asset -----------------------------------------------------------------------------------
  const groups = await ed.page.$$eval('.group-title', (els) => els.map((e) => e.textContent ?? ''));
  const items = await listed(ed);
  const thumbs = await ed.page.$$eval('.asset-open canvas', (cs) => cs.map((c) => (c as HTMLCanvasElement).dataset.drawn ?? ''));
  const heroNote = await ed.page.$eval('.asset-list > li[data-asset="hero"] .note', (n) => n.textContent ?? '');
  report.check(
    A,
    'the list is grouped by kind with a picture of each asset, and says what each is made of and whether anything uses it',
    JSON.stringify(groups) === JSON.stringify(['Sprite sheets', 'Textures']) &&
      JSON.stringify(items) === JSON.stringify(['coin', 'hero', 'crate', 'hero-texture']) &&
      thumbs.every((t) => t === 'yes') &&
      heroNote === '4 frames of 32 × 32 · not used yet',
    `groups ${JSON.stringify(groups)}; items ${JSON.stringify(items)}; thumbnails ${thumbs.join(',')}; hero: "${heroNote}"`,
  );

  await openAsset(ed, 'hero');
  await sleep(150);
  const big = await canvasOf(ed, '.asset-detail .asset-picture canvas');
  const fields = await ed.page.$$eval('.grid-fields input', (is) => is.map((i) => (i as HTMLInputElement).value));
  report.check(
    A,
    'opening an asset shows its picture with every frame outlined, and the frame fields as the project has them',
    big?.drawn === 'yes' && (big?.shown ?? 0) > 1000 && (big?.teal ?? 0) > 60 && JSON.stringify(fields) === JSON.stringify(['32', '32', '4', '4', '0', '0']),
    `picture ${big?.width}x${big?.height}, ${big?.shown} visible and ${big?.teal} outline pixels; fields ${fields.join(',')}`,
  );
  await ed.page.screenshot({ path: shotPath('assets-detail.png') });

  await ed.type('#asset-grid-hero-frames', '3');
  const three = await until(ed, (p) => assetOf(p, 'hero')?.grid?.frames === 3);
  const after3 = await ed.page.$$eval('.grid-fields input', (is) => is.map((i) => (i as HTMLInputElement).value));
  report.check(
    A,
    'changing Frames from 4 to 3 stores the new grid',
    assetOf(three, 'hero')?.grid?.frames === 3 && after3[3] === '3',
    JSON.stringify(assetOf(three, 'hero')?.grid),
  );
  await ed.type('#asset-grid-hero-w', '64');
  await sleep(500);
  const refused = await toastsOf(ed);
  const kept = await ed.saved();
  const wField = await ed.page.$eval('#asset-grid-hero-w', (i) => (i as HTMLInputElement).value);
  report.check(
    A,
    'a frame width that does not fit the picture is refused with the reason, the field goes back, and the project is unchanged',
    refused.some((t) => /does not fit its picture/.test(t)) && (assetOf(kept as Stored, 'hero')?.grid?.cell ?? [])[0] === 32 && wField === '32',
    `message: ${refused.find((t) => /fit/.test(t))?.slice(0, 160)}; stored width ${(assetOf(kept as Stored, 'hero')?.grid?.cell ?? [])[0]}; field "${wField}"`,
  );
  await undo(ed);
  const four2 = await until(ed, (p) => assetOf(p, 'hero')?.grid?.frames === 4);
  report.check(A, 'one Undo puts the 4 frames back', assetOf(four2, 'hero')?.grid?.frames === 4, JSON.stringify(assetOf(four2, 'hero')?.grid));

  // -- the other fields -------------------------------------------------------------------------------------------
  await ed.page.select('#asset-source-hero', 'builtin:coin');
  const coinish = await until(ed, (p) => assetOf(p, 'hero')?.source === 'builtin:coin');
  const heroNow = assetOf(coinish, 'hero');
  const big2 = await canvasOf(ed, '.asset-detail .asset-picture canvas');
  report.check(
    A,
    'choosing another picture for a sprite sheet takes that picture and its suggested grid, and the large picture is drawn again',
    heroNow?.source === 'builtin:coin' &&
      JSON.stringify(heroNow.grid) === JSON.stringify({ cell: [16, 16], columns: 4, frames: 4 }) &&
      big2?.drawn === 'yes' &&
      big2?.sig !== big?.sig &&
      (big2?.shown ?? 0) > 500,
    `${JSON.stringify(heroNow)}; picture ${big2?.width}x${big2?.height}, ${big2?.shown} visible pixels, not the same pixels as before: ${big2?.sig !== big?.sig}`,
  );
  await undo(ed);
  await until(ed, (p) => assetOf(p, 'hero')?.source === 'builtin:hero');
  await openAsset(ed, 'crate');
  await ed.page.click('#asset-repeat-crate');
  const norepeat = await until(ed, (p) => assetOf(p, 'crate')?.repeat === false);
  report.check(A, 'the Repeat switch of a texture is stored', assetOf(norepeat, 'crate')?.repeat === false, JSON.stringify(assetOf(norepeat, 'crate')));

  // -- putting an asset in the scene ------------------------------------------------------------------------------
  await openAsset(ed, 'hero');
  await act(ed, 'Add to scene');
  const withSprite = await until(ed, (p) => entityNamed(p, 'Hero') !== undefined);
  const sprite = entityNamed(withSprite, 'Hero');
  report.check(
    A,
    'Add to scene makes a sprite of the sheet at the middle of the screen, as one change',
    JSON.stringify(sprite?.components.Transform2D) === JSON.stringify({ position: [160, 112] }) &&
      JSON.stringify(sprite?.components.SpriteRenderer) === JSON.stringify({ atlas: 'hero' }),
    JSON.stringify(sprite?.components),
  );
  await settle(ed);
  // nothing selected, so that only the picture is looked at: a click on empty ground
  const corner = await ed.vpPoint(8, 8);
  await ed.page.mouse.click(corner.x, corner.y);
  await settle(ed);
  const g = await ed.vp();
  const mid = await ed.vpPoint(160, 112);
  const seen = await somethingAt(ed, mid.x, mid.y, 6 * g.zoom, 40);
  report.check(
    A,
    'the 2D viewport draws the new sprite (the picture around the middle of the screen is not empty)',
    seen.ok,
    `${seen.other} pixels unlike the background in a ${Math.round(12 * g.zoom)} px box`,
  );

  await tab(ed, 'Scene');
  await ed.press('.tree [role=treeitem]', 'Hero');
  await tab(ed, 'Assets');
  await openAsset(ed, 'coin');
  const useLabel = await ed.page.$$eval('.asset-detail .actions button', (bs) => bs.map((b) => b.textContent ?? ''));
  await act(ed, 'Use on Hero');
  const swapped = await until(ed, (p) => (entityNamed(p, 'Hero')?.components.SpriteRenderer as { atlas?: string } | undefined)?.atlas === 'coin');
  report.check(
    A,
    'Use on Hero points the selected sprite at the other sheet, as one change',
    (entityNamed(swapped, 'Hero')?.components.SpriteRenderer as { atlas?: string } | undefined)?.atlas === 'coin' && useLabel.includes('Use on Hero'),
    `buttons: ${useLabel.join(' | ')}; SpriteRenderer ${JSON.stringify(entityNamed(swapped, 'Hero')?.components.SpriteRenderer)}`,
  );
  await undo(ed);
  const back = await until(ed, (p) => (entityNamed(p, 'Hero')?.components.SpriteRenderer as { atlas?: string } | undefined)?.atlas === 'hero');
  report.check(
    A,
    'one Undo puts the sprite back on the first sheet',
    (entityNamed(back, 'Hero')?.components.SpriteRenderer as { atlas?: string } | undefined)?.atlas === 'hero',
    'atlas hero',
  );
  await openAsset(ed, 'hero');
  const usedNote = await ed.page.$eval('.asset-list > li[data-asset="hero"] .note', (n) => n.textContent ?? '');
  const usedHead = await ed.page.$eval('.asset-detail .uses h4', (h) => h.textContent ?? '');
  report.check(
    A,
    'an asset that something uses says by whom, in the list and in its details',
    /used by Hero/.test(usedNote) && usedHead === 'Used by 1',
    `"${usedNote}"; "${usedHead}"`,
  );

  // -- renaming and removing -------------------------------------------------------------------------------------
  await act(ed, 'Rename');
  await ed.wait('.dialog input[type=text]');
  await ed.type('.dialog input[type=text]', 'Player Art');
  const renamed = await until(ed, (p) => ids(p).includes('player-art'));
  const spriteR = entityNamed(renamed, 'Hero')?.components.SpriteRenderer as { atlas?: string } | undefined;
  const asked = (await ed.page.$('.bar.warn')) !== null;
  report.check(
    A,
    'Rename gives the asset a valid id, and every place that named the old one follows; saving it asks nothing, as nothing is lost',
    !ids(renamed).includes('hero') &&
      spriteR?.atlas === 'player-art' &&
      JSON.stringify(assetOf(renamed, 'player-art')?.grid) === JSON.stringify({ cell: [32, 32], columns: 4, frames: 4 }) &&
      !asked,
    `${JSON.stringify(ids(renamed))}; sprite atlas ${spriteR?.atlas}; question at save: ${asked}`,
  );
  await undo(ed);
  const unnamed = await until(ed, (p) => ids(p).includes('hero'));
  const spriteU = entityNamed(unnamed, 'Hero')?.components.SpriteRenderer as { atlas?: string } | undefined;
  report.check(
    A,
    'one Undo undoes the whole rename: the asset and the sprite are back as they were',
    !ids(unnamed).includes('player-art') && spriteU?.atlas === 'hero',
    `${JSON.stringify(ids(unnamed))}; sprite atlas ${spriteU?.atlas}`,
  );
  await openAsset(ed, 'hero');
  await act(ed, 'Remove');
  await sleep(300);
  const blocked = (await toastsOf(ed)).find((t) => /uses hero/.test(t));
  const stillThere = await ed.saved();
  report.check(
    A,
    'an asset in use is not removed, and the message says who uses it',
    /Hero uses hero\. Point it at another asset, or remove it, first\./.test(blocked ?? '') && ids(stillThere as Stored).includes('hero'),
    blocked ?? 'no message',
  );
  await openAsset(ed, 'hero-texture');
  await act(ed, 'Remove');
  const ask = await saveQuestion(ed);
  report.check(
    A,
    'removing an asset is a change, and saving it asks first, naming the asset',
    /removes 1 asset \("hero-texture"\)/.test(ask ?? ''),
    ask ?? 'no question',
  );
  await ed.press('.bar.warn button', 'Save anyway');
  const gone = await until(ed, (p) => !ids(p).includes('hero-texture'));
  report.check(A, 'an asset nothing uses is removed once the person says so', !ids(gone).includes('hero-texture'), JSON.stringify(ids(gone)));
  await ed.press('.toast button', 'Undo');
  const returned = await until(ed, (p) => ids(p).includes('hero-texture'));
  report.check(A, "the message's Undo button puts it back", ids(returned).includes('hero-texture'), JSON.stringify(ids(returned)));

  // -- scripts ----------------------------------------------------------------------------------------------------
  await tab(ed, 'Scripts');
  await ed.press('.toolbar button', 'New script');
  await ed.wait('.dialog input[type=text]');
  await ed.type('.dialog input[type=text]', 'Boss');
  await until(ed, (p) => ids(p).includes('boss-script'));
  await fileText(ed, 'scripts/boss.ts');
  await ed.page.click('button[aria-label="Close script"]').catch(() => undefined);
  await tab(ed, 'Assets');
  await openAsset(ed, 'boss-script');
  const scriptThumb = await ed.page.$eval('.asset-list > li[data-asset="boss-script"] .thumb-box', (t) => t.textContent ?? '');
  const scriptNote = await ed.page.$eval('.asset-list > li[data-asset="boss-script"] .note', (n) => n.textContent ?? '');
  report.check(
    A,
    'a script is an asset too, shown with the mark of a file, its path, and an Open button',
    scriptThumb === 'TS' && /scripts\/boss\.ts/.test(scriptNote) && (await ed.find('.asset-detail .actions button', 'Open')) !== undefined,
    `mark "${scriptThumb}"; "${scriptNote}"`,
  );
  await act(ed, 'Remove');
  await saveQuestion(ed);
  await ed.press('.bar.warn button', 'Save anyway');
  await until(ed, (p) => !ids(p).includes('boss-script'));
  const fileKept = (await fileText(ed, 'scripts/boss.ts')).includes('class Boss');
  await tab(ed, 'Scripts');
  await ed.wait('.script-list');
  const makeButton = await ed.find('.script-list button', 'Make asset');
  report.check(
    A,
    'removing a script asset keeps the file, and the Scripts tab then offers to make it an asset again',
    fileKept && makeButton !== undefined,
    `file kept: ${fileKept}; Make asset: ${makeButton ? 'offered' : 'missing'}`,
  );
  await makeButton?.click();
  const remade = await until(ed, (p) => ids(p).includes('boss-script'));
  report.check(
    A,
    'Make asset registers the file again under the same name',
    assetOf(remade, 'boss-script')?.source === 'scripts/boss.ts',
    JSON.stringify(assetOf(remade, 'boss-script')),
  );
  await tab(ed, 'Assets');
  await ed.page.screenshot({ path: shotPath('assets.png') });
  report.check(
    A,
    'the 2D run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();

  await threeD(browser, base, report, clean);
  await onPhone(browser, base, report, clean);
}

async function threeD(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew(browser, base, 'Empty 3D game');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
  await settle(ed);
  await tab(ed, 'Assets');
  await ed.press('.toolbar button.primary', 'Add asset');
  await ed.wait('.dialog li.builtin');
  for (const label of ['Add cube as a mesh', 'Add gem as a mesh', 'Add crate as a texture', 'Add checker as a texture', 'Add font as a sprite sheet'])
    await ed.page.click(`button[aria-label="${label}"]`);
  const stored = await until(ed, (p) => ids(p).length === 5);
  await ed.press('.dialog button', 'Done');
  report.check(
    A,
    '3D game: meshes, textures and a sprite sheet are added',
    JSON.stringify(ids(stored).sort()) === JSON.stringify(['checker', 'crate', 'cube', 'font', 'gem']),
    JSON.stringify(ids(stored)),
  );

  await openAsset(ed, 'gem');
  await sleep(150);
  const mesh = await canvasOf(ed, '.asset-detail .asset-picture canvas');
  const thumb = await canvasOf(ed, '.asset-list > li[data-asset="cube"] canvas');
  report.check(
    A,
    'a mesh is shown as itself: shaded triangles in its large picture and in its thumbnail',
    mesh?.drawn === 'yes' && (mesh?.shown ?? 0) > 3000 && thumb?.drawn === 'yes' && (thumb?.shown ?? 0) > 100,
    `gem ${mesh?.width}x${mesh?.height}: ${mesh?.shown} pixels; cube thumbnail ${thumb?.shown}`,
  );
  await openAsset(ed, 'cube');
  await act(ed, 'Add to scene');
  const withCube = await until(ed, (p) => entityNamed(p, 'Cube') !== undefined);
  const cube = entityNamed(withCube, 'Cube');
  report.check(
    A,
    '3D game: Add to scene puts the mesh at the origin',
    JSON.stringify(cube?.components.Transform3D) === JSON.stringify({ position: [0, 0, 0] }) &&
      JSON.stringify(cube?.components.MeshRenderer) === JSON.stringify({ mesh: 'cube' }),
    JSON.stringify(cube?.components),
  );
  await settle(ed);
  const g3 = await ed.vp3();
  const none = await ed.vp3Point(g3.target[0], g3.target[1], g3.target[2]);
  const around = await somethingAt(ed, none.x, none.y, 14, 60);
  report.check(
    A,
    'the 3D viewport draws the new mesh (the picture around the middle of the view is not empty)',
    around.ok,
    `${around.other} pixels unlike the sky around the middle of the view`,
  );

  await openAsset(ed, 'crate');
  await act(ed, 'Use on Cube');
  const painted = await until(ed, (p) => (entityNamed(p, 'Cube')?.components.MeshRenderer as { texture?: string } | undefined)?.texture === 'crate');
  report.check(
    A,
    'Use on Cube paints the selected mesh with the texture',
    JSON.stringify(entityNamed(painted, 'Cube')?.components.MeshRenderer) === JSON.stringify({ mesh: 'cube', texture: 'crate' }),
    JSON.stringify(entityNamed(painted, 'Cube')?.components.MeshRenderer),
  );
  await openAsset(ed, 'checker');
  await act(ed, 'Add to scene');
  const checkerCube = await until(ed, (p) => entityNamed(p, 'Checker') !== undefined);
  report.check(
    A,
    'Add to scene on a texture makes a cube painted with it',
    JSON.stringify(entityNamed(checkerCube, 'Checker')?.components.MeshRenderer) === JSON.stringify({ mesh: 'cube', texture: 'checker' }),
    JSON.stringify(entityNamed(checkerCube, 'Checker')?.components),
  );
  await openAsset(ed, 'font');
  await act(ed, 'Add to scene');
  const hud = await until(ed, (p) => entityNamed(p, 'Font') !== undefined);
  report.check(
    A,
    'in a 3D game a sprite is part of the screen',
    JSON.stringify(entityNamed(hud, 'Font')?.components.SpriteRenderer) === JSON.stringify({ atlas: 'font', space: 'screen' }),
    JSON.stringify(entityNamed(hud, 'Font')?.components.SpriteRenderer),
  );
  // a mesh on an entity that is placed in 2D is refused with the reason, and nothing changes
  await openAsset(ed, 'gem');
  await act(ed, 'Use on Font');
  await sleep(300);
  const why = (await toastsOf(ed)).find((t) => /placed in 2D/.test(t));
  report.check(A, 'a mesh cannot be put on a sprite: the message says why', /Font is placed in 2D/.test(why ?? ''), why ?? 'no message');
  await ed.page.screenshot({ path: shotPath('assets-3d.png') });
  report.check(A, 'the 3D run was clean', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}

async function onPhone(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew(browser, base, 'Empty 2D game', PHONE);
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
  await settle(ed);
  const tap = async (selector: string, text: string): Promise<void> => {
    const end = Date.now() + 8000;
    for (;;) {
      const h = await ed.find(selector, text);
      if (h) {
        await h.tap();
        return;
      }
      if (Date.now() > end) throw new Error(`nothing to tap: ${selector} "${text}"`);
      await sleep(50);
    }
  };
  await tap('nav.tabs button', 'Scene');
  await ed.wait('.panel.sheet');
  await tap('.seg button', 'Assets');
  await tap('.toolbar button.primary', 'Add asset');
  await ed.wait('.dialog li.builtin');
  await sleep(200);
  const small = await ed.page.evaluate(() => {
    const tooSmall: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('.dialog button, .dialog input, .dialog select')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.height < 44 || r.width < 44))
        tooSmall.push(`${el.getAttribute('aria-label') ?? el.textContent}:${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const d = document.querySelector('.dialog')?.getBoundingClientRect();
    const inside = d !== undefined && d.left >= 0 && d.right <= window.innerWidth && d.top >= 0 && d.bottom <= window.innerHeight;
    return { tooSmall, inside, rows: document.querySelectorAll('li.builtin').length, wide: document.documentElement.scrollWidth > window.innerWidth };
  });
  report.check(
    A,
    'phone size: the Add sheet fits the screen, scrolls inside itself, and every button in it is at least 44 CSS pixels each way',
    small.tooSmall.length === 0 && small.inside && small.rows === 13 && !small.wide,
    `too small: ${small.tooSmall.join(', ') || 'none'}; inside the screen: ${small.inside}; rows ${small.rows}; sideways scroll: ${small.wide}`,
  );
  await ed.page.evaluate(() => {
    const row = document.querySelector('li.builtin[data-source="builtin:hero"]');
    row?.scrollIntoView({ block: 'center' });
  });
  await (await ed.page.$('button[aria-label="Add hero as a sprite sheet"]'))?.tap();
  const added = await until(ed, (p) => ids(p).includes('hero'));
  report.check(A, 'phone size: a tap adds the sheet', ids(added).includes('hero'), JSON.stringify(ids(added)));
  await tap('.dialog button.primary', 'Done');
  // Adding a sheet already opens its details; a second tap would close them again.
  const alreadyOpen = await ed.page.$eval('.asset-list > li[data-asset="hero"] .asset-open', (b) => b.getAttribute('aria-expanded') === 'true');
  if (!alreadyOpen) await tap('.asset-open', 'hero');
  await ed.wait('.asset-detail');
  const detail = await ed.page.evaluate(() => {
    const tooSmall: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('.asset-detail button, .asset-detail input, .asset-detail select, .asset-open, .toolbar button')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && (r.height < 44 || r.width < 44))
        tooSmall.push(`${el.getAttribute('aria-label') ?? el.textContent ?? el.id}:${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const panel = document.querySelector('.panel.sheet')?.getBoundingClientRect();
    const canvas = document.querySelector('.asset-picture canvas')?.getBoundingClientRect();
    return { tooSmall, wide: document.documentElement.scrollWidth > window.innerWidth, picture: canvas ? canvas.right <= (panel?.right ?? 0) + 1 : false };
  });
  report.check(
    A,
    "phone size: an asset's details have 44 px targets, the picture fits the sheet, and nothing scrolls sideways",
    detail.tooSmall.length === 0 && detail.picture && !detail.wide,
    `too small: ${detail.tooSmall.join(', ') || 'none'}; picture inside the sheet: ${detail.picture}; sideways scroll: ${detail.wide}`,
  );
  await tap('.asset-detail .actions button', 'Add to scene');
  const sprite = await until(ed, (p) => entityNamed(p, 'Hero') !== undefined);
  report.check(
    A,
    'phone size: a tap on Add to scene makes the sprite',
    JSON.stringify(entityNamed(sprite, 'Hero')?.components.SpriteRenderer) === JSON.stringify({ atlas: 'hero' }),
    JSON.stringify(entityNamed(sprite, 'Hero')?.components),
  );
  await ed.page.screenshot({ path: shotPath('assets-phone.png') });
  report.check(A, 'the phone run was clean', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}
