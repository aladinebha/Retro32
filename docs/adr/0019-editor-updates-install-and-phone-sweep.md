# ADR 0019: The editor says when a newer version has taken over, offers to install itself, shows the game's touch controls on a phone, and is swept screen by screen at phone sizes

- **Status:** accepted (Phase 5, slice E8, second part)
- **Date:** 2026-12-21
- **Deciders:** implementing agent, within the approved plan

## Context

The master prompt asks for an installable, mobile-first editor (section 24: a PWA, bottom sheets, touch targets of at least 44 CSS pixels, the
viewport first). The first slice of the editor (E1) made the page installable (manifest, icons, a service worker that keeps the files for offline
use) and the later slices checked their own screens at phone size. Three things were still open when E8 began:

1. **A new build is invisible.** The editor's service worker (`sw.ts`) takes over a page the moment a new build has been stored (`skipWaiting`
   and `claim`) and deletes the old cache. The page that is open keeps running its old files, but anything it loads later (the code editor and
   the compile Worker load on first use) now comes from the new build, where an old file name may be gone. A person who leaves the editor open for
   a day meets that as a failure to open a script, with no hint that a reload would fix it. Nothing ever asked the browser whether there was a
   newer build, either, because a page that stays open does not navigate.
2. **The install offer is thrown away.** Chrome sends `beforeinstallprompt` once it finds the page installable, and shows its own small bar or
   nothing at all; the editor ignored the event, so the only way to install was a menu a person has to know about.
3. **No whole-editor measurement at phone size.** The `phone` group measured about eight screens. Dialogs, sheets, menus, the code editor, a
   message with a button and the question before a save were each checked, if at all, by the slice that made them, with its own selectors.
   Playing on a phone had not been tried with fingers: in the emulated phone the game's own on-screen controls (a stick and buttons) never
   appeared.

## Decision

- **A bar, not a reload.** The page listens for `controllerchange` on `navigator.serviceWorker`. A worker taking over a page that had none is
  the first install and says nothing. Any later takeover shows a bar, over the library and over an open project: "A new version of the editor is
  ready. Reload to use it; your project is saved first." with **Reload** and **Later**. Reload saves the open project (the script text that
  is still being typed first, then the project, by the same `save` as the Save button) and reloads only when that worked; a save that fails or
  asks a question leaves the page as it is and says so. The page is never reloaded by itself, because a person may be in the middle of typing.
- **The page looks for a new build.** When the page comes back on screen (`visibilitychange`) or the network returns (`online`) it asks the browser
  to update the worker (`registration.update()`), at most once in five minutes, and silently when the server does not answer. The browser still
  looks on every navigation and about daily by itself; this covers the page that stays open.
- **An Install app button, from the browser's own event.** `beforeinstallprompt` is caught as early as the script runs (it can arrive before the
  page has drawn), its default is prevented so that the browser's own bar waits for the button, and the event is kept. The library's top bar
  shows **Install app** (an icon on a phone) while an event is held; pressing it calls `prompt()` once and drops the event (it can be used once; the
  browser sends a new one if it offers again). `appinstalled` removes the button. Nothing is shown where the browser sends no event (Safari
  has none), and nothing is guessed from the user agent.
- **The editor tells the game's frame that it is on a touch screen.** The game page shows its stick and buttons when `touch=1` is in its
  address or its own `(pointer: coarse)` matches. In the check's emulated phone the frame, which is on another site, did not see the touch
  screen the editor page saw (`maxTouchPoints` 0 inside the frame), so no controls appeared. The editor now adds `touch=1` to the frame's
  address when its own page matches `(pointer: coarse)`. Whether a real phone's browser shows the frame the same touch screen as the page was not tried (no phone was available); the change takes away a way for them to disagree. The
  address is built by one small function, `gameFrameUrl`.
- **A message does not take taps meant for what is under it.** A message (Saved, Deleted ... Undo) stays up for 3.5 to 9 seconds over the lower
  part of the screen. It took every tap in its box, so a dialog's own buttons under it did not work, which the sweep found by a step that
  failed. Only the message's own buttons take taps now. A message that has an Undo button is also taken away when its project is closed,
  because after that the button would act on a project that is gone (the sweep's screenshot showed the Undo of an earlier project over a
  different one).
- **The sweep.** A new check group walks 23 screens at 390 by 844 and at 360 by 640 (library with and without projects, the New project
  dialog, the delete dialog, the 2D and the 3D editor, the View menu, the Scene sheet with its Add and Scene options menus, the Assets tab with an
  asset open and the Add asset dialog, the Scripts tab and the code editor with its extra keys, the Inspector with nothing selected, with the
  player and with the add-component list, Play, the console sheet, a message with Undo, and the question before a save that loses content;
  since [ADR 0025](0025-own-deletions-are-saved.md) that is the question before a save over what another tab stored)
  and measures every control on each: at least 44 by 44 CSS pixels; inside the screen sideways once scrolled to (a strip that scrolls, like the
  code editor's extra keys, counts as reachable); reachable (scrolled into view, the point at its middle belongs to it and not to a box laid over
  it); and named (an accessible name a screen reader can say). A modal dialog is measured alone. The audit has a test of its own: planted on a
  page, a 20 pixel button, a button half off the screen, a button under another box and a field without a name are each found, and nothing more.
- **Two names that were missing** were found by the sweep and given: the colour fields' hex box (now "<field>: colour code", and the
  picker "<field>: pick a colour") and the new-tag box ("<field>: new tag"). The message for a refused colour code no longer talks about
  "lower-case letters, digits, - and _".
- **A copied sample or an imported ZIP file is listed as stored.** Both wrote their files without a save, so the library said "not saved yet" for
  a project whose files were there; the library now records their size and date when it writes them.

## Alternatives considered

1. **Reload by itself when the new worker takes over.** The simplest and the worst: a person typing a script, or dragging in the viewport, loses
   the moment. The service worker would also have to be told to wait (`skipWaiting` only on a message), which is the better long-term design but
   needs a way to tell the worker which pages are safe; the bar gives the same result with less machinery and keeps the person in charge.
2. **A waiting worker and a "refresh" message (`postMessage('skipWaiting')`).** The textbook flow. It keeps the old page and the old files
   together until the person agrees, which is what this change does not do: with `skipWaiting` on install, the old page already runs on new
   files for a moment. Changing the worker to wait would fix that, at the cost of a worker that no longer updates by itself on the first
   install of a new build for a person who closes every tab. Not done now; recorded as the next step if the late-chunk problem shows up in practice.
3. **Cache the old build's files until the page reloads** (a cache per build that the old page reads). The most robust, and the most code: the
   worker has to know which build each page started from.
4. **Show the install button from the user agent** (everything that looks like Chrome). A guess; the event is the browser saying "installable".
5. **Pass `touch=1` always, or never.** Always would put a stick over every desktop game, never would keep the emulated phone broken. Matching
   the page's own `(pointer: coarse)` leaves desktops alone.
6. **Sweep with a real phone or a cloud device farm.** None is available here; the report says so.

## Consequences

- A person on a long-lived tab sees the bar within minutes of coming back to the tab after a new build was deployed, and nothing is lost by
  pressing Reload. A person who presses Later keeps working on the old page and may meet a failed late load until they reload (alternative 2).
- The service worker is unchanged. The bar relies on `controllerchange`, which fires before the new worker's `activate` has deleted the old cache
  (the check had to wait for that), so the bar can show a moment before the old cache is gone; nothing depends on the order.
- A page can show the bar in two tabs of the same app; only the tab where Reload is pressed saves and reloads, the other keeps its old page
  and shows its own bar.
- The editor bundle grew by about 3 KB (`editor.js` 537,924 to 541,218 bytes before gzip).
- The sweep is the best phone check available here and still a program in an emulated phone: it measures boxes and hit points, not how a screen
  looks, reads or feels (see "Not checked").
- `gameFrameUrl` depends on `touch=1` staying an input of the game page (`demo/src/run.ts`); the touch check in the `play` group fails if it
  stops working.

## As built (slice E8, second part)

- New files (`editor/src/`): `update.ts` (`UpdateWatch`, `InstallOffer`, `reloadAfterSaving`, `CHECK_GAP_MS`), `update-bar.tsx` (the bar and the
  button), `update.test.ts` (7 tests: takeover only when a worker was there, the first worker is not news, Later and a newer version, the rate limit,
  a failed look, an install offer used once, dismissed and installed, reload only after a save), `toasts.test.ts` (1). Changed: `main.tsx`
  (listeners and the watch), `app.tsx`, `library-screen.tsx`, `editor-screen.tsx` (the bar, the button, `dismissActionToasts`), `icons.tsx`
  (`IconInstall`), `styles.css`, `toasts.ts`, `play-model.ts` and `play-frame.ts` (`gameFrameUrl`, with a test), `schema-form.tsx` (names),
  `storage/library.ts` and `app-state.ts` (`install`, with a test).
- Checks (`pnpm editor:check`, headless Chrome 158, a scripted person, not a human): group **pwa** (16 rows): no Install button until the browser
  offers one (a real offer did not come in headless Chrome: 0 seen), an offer made by the check puts the button in the top bar and the page holds
  the browser's bar back, pressing it calls `prompt()` once and the button goes, a new offer brings it back and `appinstalled` removes it, phone
  size (Install, Import and New project in a 390 px top bar, each 44 px, the label hidden); a copy of the build served from a temporary folder
  whose worker file gets a new build id between visits (**a simulated second build**: the browser does its own update, install, activation and
  takeover): the first visit shows no bar, the page coming back on screen finds the new worker, the new cache replaces the old one and the bar
  appears with Reload and Later at 44 px, the open page keeps working with the bar up, Later puts it away and a second look inside five minutes
  is not made, inside a project the bar sits above the workspace and **Reload saves a name typed a moment before (status "Unsaved changes")
  and the reloaded page shows it and has the newest cache only**, and the bar fits a 390 px screen. Group **sweep** (17 rows, 23 screens at each
  size, 872 and 870 controls measured): all at least 44 px, all inside the screen, all reachable, all named, plus the audit's own test and the row
  for leaving a project. Group **play** (two new rows, phone size): the game shows a stick area (half the frame) and two buttons of 68 by 68
  pixels inside the frame, a finger dragged right on the stick moved the player right (x 48.0 to 75.2) with the knob shown and stopped it when
  lifted, and a finger on the jump button lifted the player (y 192.0 to 167.8).
- Before and after: without `touch=1` the frame had `maxTouchPoints` 0, `(pointer: coarse)` false and no controls; the `play` rows fail then.
  Without the toast change the sweep's walk failed on a tap that the message swallowed.
- **Not checked**: a real second build (the copy changes only the build id in the worker file, so file names stay the same, which is the
  case alternative 2 and 3 are about), an installed app (on a phone or a computer) being updated, the browser's own install question
  and what it does when answered (the offer is an event made by the check; headless Chrome sends none), another open tab of the same
  app, Safari and iPhone (no install event; the editor shows nothing there), a person pressing Reload during a save that asks a question, the
  update flow on a slow network (the worker's six second wait), anything in the sweep that is not a box or a hit point: text cut off or too
  small, colour contrast, the soft keyboard covering a field, landscape, notches and home bars, page zoom, whether a thumb reaches the controls
  (the screenshots of both sweeps are in `/tmp/retro32-editor-check/` while the machine lives; they were looked at in part, not all), real touch
  hardware (only emulated touch events were used for the game's controls), and games other than Coin Run for the touch controls.
