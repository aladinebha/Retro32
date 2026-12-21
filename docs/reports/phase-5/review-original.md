# Independent review of Phase 5 (the visual editor), retro32 at commit 17abd7f

Reviewer: a second Claude agent, working alone on a snapshot copy (`/tmp/r32review5/repo`). This is a second look from the same
model family as the author. It is not a human audit, and nothing here involved a real phone, a human user or a browser other than
the headless Chrome 158 of this machine.

## 1. Who reviewed and how

- **Snapshot.** `/tmp/r32review5/repo` (git 17abd7f plus its built `demo/dist` and `dist/`; `node_modules` are symlinks to the
  author's). Probes, copies and logs: `/tmp/r32review5/probes/` (what each file is: see "What ran"). Nothing was pushed, published or
  sent anywhere; `/root/retro32` was only read.
- **Slips of mine (both undone).** (1) My first run of the `zip` group had no `--dist`, so it overwrote the snapshot's
  `dist/editor-report.md` with a zip-only report. I kept it as `probes/editor-report.zip-only-run.md` and restored the original by
  copying `/root/retro32/dist/editor-report.md` (read only) back; `cmp` says it is identical to the author's again (the modification
  time differs). (2) `node tools/src/size-report.ts` (allowed) rewrites `dist/size-report.{json,md}`; I saved both first (`probes/size-before/`) and put the
  originals back (`cmp` identical to those copies; the author's working tree regenerated its own `dist/size-report.*` at 07:29 today, so a `cmp` against `/root/retro32` now differs, and shows the same Phase 5 numbers I measured). Every other run used `--dist /tmp/r32review5/probes/dist-base` (a copy of `demo/dist`), which
  writes no report. No other file of the snapshot was edited. Leftovers in `/tmp`: six
  `r32-mutant-*` copies of the build (07:19 to 07:23, the author's runner does not remove its copies; this window is inside my session, so
  they probably come from an interrupted first run of mine, but I cannot prove that and left them; the four of my last run I removed), and
  `r32-scenario-*`, `r32-zip-*`, `r32-pwa-*`, `r32-dl-*` made by the check groups I ran (older ones with earlier times are not mine).
  My own probe scratch directories (`r32-probe-*`, `r32-zipprobe-*`) are removed. No browser or server is running at hand-off.
- **What ran** (always one check group at a time and one Chrome at a time; never the whole check, `pnpm verify` or `pnpm build`):
  - all 14 groups of `editor-check.ts` once on the unmodified copy: edit 24, play 27, script 20, viewport 32, shell 10, storage 28,
    flow 13, pwa 16, sweep 17, phone 8, assets 44, viewport3d 34, scenario 26, zip 35 rows (plus `n/v` rows). All pass
    (`probes/logs/baseline-*.log`; `baseline-summary.txt` lists 13 of them, the `zip` group was the first run, by hand: `logs/baseline-zip.log`). The `edit` group three more times (`logs/edit-rerun-{1,2,3}.log`):
    run 3 failed (finding M6);
  - `pnpm test`: 665 of 665 pass, 35.7 s (`logs/pnpm-test.log`);
  - `node tools/src/editor-mutants.ts` (the author's four copies): all four behave as ADR 0020 says (`logs/editor-mutants.log`);
  - 18 mutants of my own (one place of the built bundle broken in a copy, the relevant group run): `probes/mutate.ts`, results in
    `logs/mutants-summary.txt`, one log per mutant `logs/mut-*.log`;
  - about 45 hostile ZIP archives written by my own writer (`zipkit.ts`) and fed to the editor's `readZip` and to its real
    `importZip` over the editor's in-memory library, with Python `zipfile` and `unzip -l` as a second opinion (`zip-hostile.ts`,
    `zip-names.ts`);
  - Node timings of the project validator and of the TypeScript checker on hostile input (`chain-validate.ts`, `ts-bomb.ts`);
  - 17 browser probes (Puppeteer, the two-origin site over the copy, a fresh browser context each): `b1-chain-freeze`, `b1b-chain-stack`,
    `b1c-recover`, `b1d-freeze`, `b2-headers-injection`, `b3-hostile-runtime` (a hostile page on the runtime origin,
    `runtime-hostile/run.js`; its log is superseded by `b3b-canary`), `b3b-canary` (the same idea with a canary server that logs
    what arrives, one attack per run: `b3b.sh <mode>...`, template `runtime-hostile/run.template.js`), `b4-two-tabs`, `b5-save-truth`, `b6-play-flush`, `b7-scale-flat`, `b7b-core-limits`, `b8-compile-block`,
    `b9-stale-question`, `b10-import-cost`, `b11-a11y`, `b11b-dialog-focus`. Their output is in `probes/out/`. Notes written while
    working: `probes/NOTES.md`;
  - a WCAG contrast calculation of the palette (`contrast.py`) and of the code colours;
  - reading of the editor source, the command layer, the policies, the service workers, STATUS, ADR 0012 to 0020, the Phase 5 plan,
    the security model and the README.
- **What I could not do:** section 7.
- **Wording.** "Demonstrated" means I ran it on this machine and quote the output. "Read, not run" means code reading only.
  "Extrapolated" means a measured trend carried beyond what I ran.

## 2. Result

**0 high, 7 medium, 8 low, 9 informational.**

I could not break the boundary that matters most: a hostile page on the runtime origin (top navigation, popups, reading the editor,
reaching the editor's origin or the network, flooding messages) was contained and cut off, and a canary server aimed at by every outward channel logged no request; markup in every name a project can carry
(project, scene, entity, tag, script console lines, compile messages) is shown as text and ran nothing, with no policy violation;
the headers of both origins are what the security model says; the ZIP reader refused all but one of the archives I built to be refused
(L1; the few it accepts are harmless, section 6); the editor's own checks, unit tests and the author's mutant runner all behave as claimed.
What I did find is on the other side of that boundary and in the checks. (a) The editor puts no structural limit on a scene: a 97 KiB ZIP of
12,000 chained entities blanks the page on import, and a 50 KiB one (6,000 entities) blanks it on every reload of that project (M1); a
quadratic validator freezes the tab for seconds (M2); a scene of more than 10,000 entities is accepted, saved and shown as "Saved" although the
engine refuses to load it (M3). (b) A project deleted in one tab is silently brought back by another tab (M4). (c) A valid but slow TypeScript
check delays every edit (M5). (d) The check suite has a racy row (M6), does not test the frame message gate it claims (M7), and cannot notice the
loss of some behaviours it describes (section 5). The documents are mostly accurate; the stale numbers, the sentences worded beyond their evidence
and the one ADR sentence that is too strong are in section 4. Nothing here shows that Phase 5 is unsafe to continue; M1 to M3 should be fixed
before the editor is offered to people who import ZIP files from others.

## 3. Findings

### Medium

**M1. A ZIP of under 100 KiB makes a project the editor cannot show: a blank page with no message, and again after every reload.** Severity: medium. Area: A, H.
- *What is wrong.* `orderForTree` (`editor/src/project-view.ts:41-62`, the tree rows; built into `editor/chunks/chunk-3WWJM2JJ.js`) is
  recursive, one stack frame per level of the parent chain, and nothing limits the depth of a scene's hierarchy (the schema has no
  `maxItems` on `entities`; `scanJson` allows depth 40 for JSON nesting, not for parent chains). The page has no error boundary, so an
  exception while drawing leaves an empty page. Import writes the project into the library first, so the damage stays.
- *Reproduction (demonstrated).* `cd /tmp/r32review5/probes && N=6000 node b1b-chain-stack.ts` then `N=12000 WAIT=20000 node b1d-freeze.ts`
  and `N=6000 node b1c-recover.ts`. The ZIP holds one valid `project.json` whose scene is a chain of N entities (each the parent of the
  next). Output seen:
  - N=3000: opens, longest main-thread block 488 ms, 0 page errors, a reload opens it again.
  - N=6000 (project.json 529 KiB, ZIP 49.5 KiB): the import opens the workspace with 1 uncaught `RangeError: Maximum call stack size
    exceeded` (frames `at a (.../chunk-3WWJM2JJ.js:1:653)` repeated); after a reload of the same address the page is
    `{"workspace":false,"library":false,"text":""}` with 1,099 uncaught RangeErrors (screenshot `out/blank-after-reload.png`: an empty dark page).
  - N=12000 (ZIP 96.7 KiB): the import itself ends blank: `page now: {"hash":"#/p/p-22794dce20","text":"","library":false,"workspace":false}`,
    longest main-thread block 4,834 ms (3,773 ms in a second run). N=20000 (ZIP 159.5 KiB): the same blank page (`out/b1d-freeze.N20000.log`),
    block 11,210 ms (11,938 ms in the first run); 1 uncaught RangeError each time.
  - The way out exists but is not shown: the browser's Back button (library shown after Back) or opening `/editor/` without the
    hash (`b1c-recover.ts`: the library lists "Chain bomb" with its Delete button).
- *Why it matters.* The address of a project is a route; the PWA and tab restore reopen it. A project from a stranger (or a very deep
  but honest one) turns that route into a blank page with no words, no link back and no way to tell what happened. ADR 0018 says the
  reader "treats every byte as hostile"; this is a byte pattern that no reader limit catches because the ZIP is small and well formed.
- *Suggested fix.* Make `orderForTree` iterative (it also copies the sibling array on every add, `[...arr, e]`; `subtreeIds` is already a loop, though quadratic); refuse hierarchies deeper than a stated limit when a project is
  opened or imported (the core has no depth limit of its own: `world.rs:664` orders parents first without recursion, and its cap of
  10,000 entities per scene, M3, still allows a chain deeper than the 6,000 that overflows here, so enforcing M3 alone does not fix
  M1); put an error boundary at the top of the app that shows the error and a link to the library.

**M2. The project validator is quadratic in parent-chain length, so opening or editing a project with a long chain blocks the tab.** Medium. A, H.
- *What is wrong.* `validateProjectWith` (`protocol/src/project-validate.ts`) walks the parent chain of every entity for its cycle check:
  O(N^2) for a chain. It runs on `project.open` and on every commit. (Read, and timed; the commit side I did not time in the browser.)
- *Reproduction (demonstrated).* Node: `node probes/chain-validate.ts`: 1,000 entities 49 ms; 2,000 119 ms; 5,000 911 ms; 10,000 3.9 s; 20,000 18.8 s
  (measured while another Chrome was busy). Chrome: the main-thread blocks in M1 (4.8 s at 12,000, 11.9 s at 20,000) include this and
  the first draw. A 100,000-chain would take minutes and the 8 Mi-character project limit allows more (extrapolated, not run).
- *Why it matters.* Same input as M1; with M1 fixed it would still freeze the tab, and a phone is slower.
- *Suggested fix.* Compute cycles in one pass (memoised walks that stop at an entity already seen: the core's `parent_cycles`, `project.rs:1250`, is O(n log n)); a cap at the core's 10,000 entities (M3) helps but alone still leaves 3.9 s at 10,000 in Node.

**M3. The editor accepts, saves and calls "Saved" a project that the engine refuses to load.** Medium. A, E.
- *What is wrong.* The core refuses a scene of more than `MAX_ENTITIES_PER_SCENE = 10_000` and a project over `MAX_PROJECT_BYTES = 4 MiB`
  (`core/crates/engine/src/project.rs:20-22`). The editor's schema has `maxItems` for assets (1,024) and prefabs (64) only, and its
  `DOCUMENT_LIMITS.projectChars` is 8,388,608 (`commands/src/document.ts:41-49`). STATUS E7 reports the same class of bug as fixed
  ("such a project was valid and failed to load in the game").
- *Reproduction (demonstrated).* `N=10001 node probes/b7b-core-limits.ts` (and `N=20000`). Import opens in about 1 s, the bar says `Saved`,
  Ctrl+S works, and the viewport says `The picture could not be drawn: there is no picture to draw yet`. Play: console line
  `worker error / Error: core rejected the project: /scenes/0/entities: at most 10000 entities` and the play note `... The game was ended: press Restart.`
  The viewport text hides the real reason; only Play says it. (The 4 MiB case: read, not run.)
- *Why it matters.* The editor's own Duplicate, a ZIP, or an agent's `entity.add` loop can make such a scene; nothing warns until the picture is
  missing. The command layer is the one writer, so the limit belongs there.
- *Suggested fix.* Enforce the core's limits (entities per scene, scenes, project bytes) in the schema or the command layer; show the real
  reason in the viewport.

**M4. A project deleted in one tab is silently recreated by the autosave of another tab, which keeps saying "Saved".** Medium. D.
- *What is wrong.* No cross-tab lock or notification. `OpfsStorage.backend(id)` (`editor/src/storage/opfs.ts:159-163`) gets the project folder
  with `create: true` on every use, so the first write of a tab that still has the project open recreates it.
- *Reproduction (demonstrated).* `node probes/b4-two-tabs.ts` (`out/b4-two-tabs.log`, section 4a). Tab A creates a project; tab B deletes it from the
  library (`OPFS after B deleted it: {}`); A idle: `{"save":"Saved 08:09 AM"}`; A renames an entity, waits 2.5 s: A still `Saved 08:09 AM`, OPFS
  is `{"p-340e2959ab":["project.json","meta.json"]}` and a reload of B's library lists `My game 2D just now · 1.3 KiB`. In 4c, A idle
  pressing Ctrl+S after a deletion also says `Saved` and writes nothing.
- *Why it matters.* A project that the person deleted (perhaps to get rid of its content) comes back, in the library, without a word; "Saved" is
  false for a project that no longer exists. (The probe's project had no script files; the write path passes the tab's whole file set, so a project
  with scripts would most likely come back whole: read, not run.)
- *Suggested fix.* Web Locks or a `BroadcastChannel` message on delete; the write path should not create a missing project folder
  (it should say "this project was deleted in another tab").

**M5. A valid but slow TypeScript check delays every edit, Undo and Save, while the bar says "Saved".** Medium. H.
- *What is wrong.* `Dispatcher.queued()` serialises all commands; `script.write` awaits the compile Worker's check inside the command (timeout
  90 s, then the Worker is replaced and the write goes through as `RETRO32-1040`). A script under the 256 KiB limit can take seconds to check.
- *Reproduction (demonstrated).* `KEYS=5000 node probes/b8-compile-block.ts` (`out/b8-compile-block.K5000.log`): a valid 183 KiB script (a 5,000-key mapped
  type, 0 diagnostics) shows `Checking…` for 12.2 s when opened. Typing one character, waiting 1.3 s (the 600 ms pause has passed) and renaming an
  entity: the tree shows the new name 10,058 ms after the rename was typed; during the wait the bar says `Saved` and the Undo button says plain `Undo`.
  With 4,000 keys (145 KiB): 5,027 ms. In Node the 5,000-key script takes 25.5 s (`ts-bomb.ts mapped`).
- *Why it matters.* The input fits in a ZIP; on a phone (3 to 6 times slower, my estimate, not measured) it would reach the 90 s limit, and each
  typed burst repeats the wait. The 90 s case is extrapolated, not run.
- *Suggested fix.* Do not hold the command queue for the check (check beside the write and attach the result), or bound the check's work.

**M6. One row of the `edit` group is racy: the unchanged build failed it in 1 of 4 runs (4 of 10 edit-group runs in all), which also makes mutant verdicts unreliable.** Medium. F.
- *What is wrong.* Row "deleting a scene asks first, in the command layer's words, with Cancel focused…" (`tools/src/editor-check.ts:860`) reads
  `document.activeElement` straight after the dialog element appears (`:846-848`), without waiting for the focus to move. The sibling row for deleting a
  project (`:555-557`) waits (`ed.until(() => document.activeElement?.textContent === 'Cancel', 3000, ...)`).
- *Reproduction (demonstrated).* `node tools/src/editor-check.ts --only edit --dist /tmp/r32review5/probes/dist-base` three times: runs 1 and 2 pass, run 3 fails:
  `FAIL edit | deleting a scene asks first ... | question: "Delete scene "level-b" with 1 entity."; focus: Edited GameUnsaved changesConsolePlayPlease confirm...`
  (`focused` is the text of the whole page body). Mutants `colour-any` and `never-unsaved` run against `edit` were "noticed" by this row alone,
  although the row has nothing to do with them (`logs/mutants-summary.txt`, three runs each: colour-any noticed, noticed, not noticed; never-unsaved noticed, not, not).
- *Why it matters.* A group that fails by chance trains people to rerun it; a mutant that is "noticed" by luck looks like coverage.
- *Suggested fix.* Wait for the focus as the sibling row does; run each group a few times in `pnpm verify` before trusting a change.

**M7. The claimed frame message gate (window and origin) has no test, and breaking it is not noticed.** Medium. B, F.
- *What is wrong.* STATUS E4: "messages count only from its own window and origin … 25 unit tests of the session, the console and the message gate".
  The gate is `DomFramePort` (`editor/src/play-frame.ts:42`: `if (!frame || ev.source !== frame.contentWindow || ev.origin !== this.origin) return;`). No test or check
  mentions `DomFramePort` (`grep` over `editor/src/*.test.ts` and `tools/src/editor-check*.ts`: none). The unit tests cover the `Inbox` counters.
- *Reproduction (demonstrated).* `node probes/mutate.ts frame-origin-unchecked frame-source-unchecked`: each removes one half of the test in the built
  editor; `play` still passes all 27 rows (`logs/mutants-summary.txt`).
- *Why it matters.* It is the editor's only door for the least trusted party. In the current configuration the loss would not be exploitable (the
  frame cannot nest frames or open windows, see section 6), which is why this is medium and not high; but a later change to the sandbox flags would
  leave the second lock gone and nothing red.
- *Suggested fix.* A check that posts from a second window of the runtime origin and from the frame after it was navigated, and a unit test of `DomFramePort`.

### Low

**L1. A second archive hidden in the ZIP comment is not always "refused" (ADR 0018 sentence too strong).** Low. A.
ADR 0018 lines 23-24: "It finds the end record (and refuses an archive with two, which is how a second archive is hidden in the comment of the first)".
`readZip` counts only end records whose comment length reaches the end of the file (`editor/src/zip.ts:350`). Demonstrated: `node probes/zip-hostile.ts comment`:
archive A (outer, real end record, its comment holds archive B) where B's end record claims a comment that does not reach the end of the file:
`readZip OK: project.json(813)`, `import: IMPORTED ... 1 files`, but `python: [('project.json', 808), ('scripts/evil.ts', 4)]` and `unzip -l` lists B. The variant whose comment
does reach the end is refused ("more than one end"). Why it matters: two tools see two different archives (a person who checks with `unzip -l` before importing
sees B and imports A); the editor's own validation still applies to what it imports, so this is low. Fix: also refuse when a second end-record signature with a
consistent central directory exists anywhere in the last 64 KiB, or word the ADR as "most".

**L2. An approval question can outlive the change it asks about.** Low. D.
Demonstrated: `node probes/b9-stale-question.ts`. Add a block, let it save, Delete it, wait 2.5 s: bar `Saving your work needs a decision: replace what this browser's storage
holds with a project that loses content: removes 1 entity ("Block") from scene "main" (2 → 1). Nothing is saved until you answer. Not now / Save anyway` (by design). Press Undo
(the block is back, stored project equals the current one): the same card and `Saving…` stay for good (2.5 s later, and after Ctrl+S), while the stored project is
`["Camera","Block"]`. Autosave of any further edit is suspended until the person answers. At 20,000 entities the same sequence made the Ctrl+S step of `b7-scale-flat.ts`
wait 25 s for "Saved". Fix: withdraw the card when the project equals the stored one again.

**L3. The bar says "Saved" while typed text or a queued edit is not in the project.** Low. D.
Demonstrated: `node probes/b5-save-truth.ts` (5a): after typing into the code editor, 21 to 22 samples (25 ms apart, first at 15 ms, last at 638 to 648 ms) say `Saved`
with the typed text in neither the project nor the stored file; at about 680 ms `Unsaved changes`; stored and `Saved` again at about 1,700 ms. M5 shows the same for an inspector edit waiting
in the queue. `beforeunload` does count the script buffer (`editor-screen.tsx:285`, `scripts.pending`), so a tab close is still warned; only the label is wrong.
Fix: let `saveStatus` read `scripts.pending` and the queue length.

**L4. Two tabs: an approval is not re-checked when it is answered.** Low. D.
Demonstrated: `b4-two-tabs.ts` 4b. B's stale autosave is asked first (`overwrite changes made in this browser's storage since this project was opened or last saved ... Not now / Save anyway`: good).
A then saved again (`AgainFromA`); B's later `Save anyway` stored `FromTabB` and A's newer write was lost; A after a reload shows `FromTabB`. The person agreed to overwrite what was there when asked, not
what came after. Fix: bind the approval to the fingerprint it was asked about and ask again if it moved.

**L5. A failed save is not retried when storage works again; the message has a double full stop.** Low. D.
Demonstrated: `b5-save-truth.ts` (5b). With `write` failing with `QuotaExceededError` the bar says `Not saved: the project could not be written to this browser's storage: The quota has been exceeded..
The files that were there are unchanged or, if the storage was interrupted, may be partly new.`; stored project unchanged (no corruption: good). After the storage works again the bar still says `Not saved`
4 s later and the stored name is still the old one; Ctrl+S then saves. No toast. Fix: retry on a timer or on the next edit; trim the full stop.

**L6. Archives that pass the ZIP limits but not the project limits are written to storage first, and one limit is named wrongly.** Low. A.
ZIP limits (2,000 entries, 16 MiB a file, 64 MiB in all) are far above the project limits (600 files, 8 Mi characters in all, `commands/src/document.ts:41-49`); the check happens when the stored project is read
back (`editor/src/storage/browser-store.ts:61-81`). Demonstrated: `node probes/b10-import-cost.ts`: 700 small scripts: 704 write calls, message after 3.2 s; 2,000 entries: 2,003 writes, 9.1 s; 20 files of 1,000,000
characters (ZIP 21.9 KiB): 20,000,951 characters written in 0.45 s. All refused with `the stored project holds more files than a project may have` (for the 20-file case this is wrong: it has 21 files; the limit broken is the
8 Mi characters), and storage was clean afterwards (`project folders left: []`). Main-thread blocks stayed under 200 ms. Fix: check file count and total size from the archive's directory before writing; use the right sentence.

**L7. The New project dialog does not keep Tab inside it.** Low. G.
Demonstrated: `node probes/b11b-dialog-focus.ts`. The dialog has `role=dialog aria-modal=true aria-labelledby`, takes the focus on open and Escape closes it with the focus back on the button that opened it (good). Twelve Tab presses:
7 template buttons, `Cancel`, then `BODY`, then `Import a project from a ZIP file`, `New project`, `New project` of the page behind. No `inert` anywhere, and the only `aria-hidden` elements are 4 SVG icons (`b11-a11y.ts`). STATUS does not promise a trap; the keyboard
user can still act on the page behind a modal. Fix: trap Tab in the dialog or make the rest `inert`.

**L8. The control boundaries do not reach 3:1 (WCAG 1.4.11).** Low. G.
`python3 -I probes/contrast.py`: text is fine (the lowest text pair, muted on `--panel-2`, 6.08:1; code colours 6.3 to 11.9, which makes ADR 0015's "at least 5.7:1" true), but `--line` on `--bg` is 1.59:1, on `--panel` 1.48:1, on `--panel-2` 1.30:1, and a button's fill
(`--panel-2`) against `--panel` is 1.14:1. ADR 0019 lists colour contrast as not checked and the docs claim no WCAG level, so this is a finding, not a false sentence. Fix: a lighter border or a 3:1 outline on controls.

### Informational

**I1. STATUS "Sizes" is Phase 4's table.** `run.js` is listed as 94,605 B, built 97,375 B; `play.js` 11,271 vs 11,830; `worker.js` 50,271 vs 50,830; "Games page total" 512.9 vs 516.7 KiB (`node tools/src/size-report.ts`, output in `out/size-report.stdout`; the snapshot's saved `dist/size-report.json` is the older one; the author's working tree has a report regenerated at 07:29 today with the new numbers, so only STATUS is behind). Targets are still met.
**I2. Stale counts and numbers:** section 4 (play 24 rows vs 27; compile-worker.js 4,063,226 vs 4,063,260; editor.js 541,218 vs 541,222; "about three minutes for each copy" vs 45-60 s here; "each refused in under 70 ms" vs 79 ms for one row; "14 hostile files each refused" vs 15 `refused:` rows).
**I3. The saved `dist/editor-report.md` holds one group (scenario, 26 passed, 2 not verified)**, so it is not a record of the other 13 groups; a full run overwrites it per group.
**I4. The author's mutant runner accepts any failing row that matches a loose pattern** (`tools/src/editor-mutants.ts:50` `/stored|saved|project|group ran/i`, `:56` `/ZIP|unzip/i`, `:62` `/game to run|Play/i`); "group ran" matches the row that records any crash. All four outcomes I saw were for the intended reason (rows quoted in `logs/editor-mutants.log`), so this is a weakness of the method, not a false result.
**I5. `runtimeOriginFrom` only compares host names** (`editor/src/play-model.ts:78`): `https://play.example.com` is accepted for `editor.example.com` (the unit test pins it). Security-model lines 118-120 and 171-173 say so openly ("it cannot tell that two subdomains of one registrable domain are the same site: that rule is a deployment requirement"); the error text "another host ... so the game runs in another site" is only true for unrelated domains.
**I6. The phone sweep's audit leaves out** the code editor's text (`.cm-editor`) and the focusable viewport (`.vp-area`) and counts any `title` or text as a name; STATUS says "every one at least 44 px … named" for about 870 controls.
**I7. Plan E2's "done when" (the command log read back and compared with what the test did)** has no matching check (no check reads the log); E2 is not marked done in the plan table. Read, not run.
**I8. Several mutants were "noticed" only because the group died** (a selector or navigation timeout: `select-noop`, `inbox-never-cuts`, `sw-no-offline-answer`, `reload-no-save`), so the failing row says "the group ran to its end", not what broke.
**I9. Three sentences state device or human behaviour as fact where the evidence is emulated.** STATUS E8: "so the game shows its stick and buttons, which a finger works" (evidence: emulated touch events in headless Chrome; STATUS "Not verified" says so elsewhere); ADR 0017:89 "A person can build a simple game ... without leaving the editor, on a phone too" (a scripted person at an emulated phone size; the same ADR's check bullet says "a scripted person, not a human"); ADR 0019:43 "On a real phone both agree" (reasoning, not a run; ADR 0019:78 says no real phone was available). Everything else I read keeps the scripted/emulated wording (ADR 0016:112, 0018:98 and :111, 0019:102, 0020:9 and :96, plan:11-17, the `n/v` rows).

## 4. Claims checked

| Claim | Where | Verdict | Evidence |
|---|---|---|---|
| Phase 5 "in progress"; editor rows are scripted-person results in headless Chrome 158, "a program, not a person" | README:10; roadmap:17; STATUS E9; checks' `n/v` rows | true | The check output prints `n/v scope \| real phones and tablets, touch screens, other browsers, installing the app on a device, a human using it \| only headless Chrome with emulated phone sizes`; nothing in the docs I read implies a human or a device was involved |
| "which a finger works"; "a person can build a simple game ... on a phone too"; "on a real phone both agree" | STATUS E8; ADR 0017:89; ADR 0019:43 | too strong as worded | I9: the evidence is a scripted person with emulated touch; no real phone or human |
| 665 tests, all pass (protocol 59 … tools 146) | STATUS:76 | true for the total | `pnpm test`: `# tests 665 # pass 665 # fail 0`, 35.7 s; per-package split not re-counted |
| Group row counts: edit 24, viewport 32, script 20, viewport3d 34, assets 44, zip 35, pwa 16, sweep 17, scenario 26 | STATUS E2, E3, E5-E9 | true | baseline logs |
| Play group "24 rows" | STATUS E4 | false (stale) | the group has 27 rows; E8's row adds "2 new rows" (26), one more is unaccounted for |
| Scenario "26 rows and one not-verified row"; zip "35 rows plus one not-verified" | STATUS E9, E8 | true by the author's counting | each group prints its own `n/v` row plus the generic `scope` row (2 printed in `scenario` and `zip`); the docs count only the specific one |
| "Messages count only from its own window and origin" | STATUS E4, ADR 0013 | true in code, untested | read `play-frame.ts`; mutants `frame-origin-unchecked`, `frame-source-unchecked` pass all 27 rows (M7) |
| "25 unit tests of the session, the console and the message gate" | STATUS E4 | partly | `play-session.test.ts` has 27 tests; they cover the `Inbox` counters, not the window/origin test |
| "more than 600 a second or more than 20 refused ones remove the frame" | STATUS E4 | true, both halves | `b3b-canary` mode `flood`: 200 invalid messages, then `The game page was removed: it sent too many invalid messages.` and the frame is gone (`out/b3b-flood.log`); mode `valid-flood`: 3,000 valid `paused` messages in one tick, then `The game page was removed: it sent more than 600 messages in a second.`, the editor's longest main-thread gap 522 ms (`out/b3b-valid-flood.log`); mutant `inbox-never-cuts` noticed |
| Frame sandbox is `allow-scripts allow-same-origin` only; a frame on another origin cannot read, navigate or message its way into the editor, or reach the network | ADR 0013, security-model | true for requests (one connection without a request was seen, section 6) | `b3b-canary`, 11 runs (one attack each), `out/b3b-*.log`. Read or write of `top.location`, `top.document`: SecurityError; `window.open`: null; `form.submit()` to the shell or to the canary: no navigation (the sandbox has no `allow-forms` and the policy says `form-action 'none'`; I did not separate the two); `location.href` to the shell or to the canary, and a meta refresh to the canary: blocked by the editor page's `frame-src` (violation recorded there, the frame turns into an error page); a nested iframe to the shell or to the canary: blocked by the runtime page's own policy (`frame-src` through `default-src 'none'`, seen in the page's own violation list; the editor page records nothing for it). Subresource channels aimed at the canary (`fetch` cors and no-cors and POST, `Image`, `WebSocket`, `sendBeacon`, `EventSource`, `<link rel=prefetch/preload>`, `<a ping>`, `new Worker`, `import()`, `<script>`, `<object>`) were each refused by the page's policy (its violation list is in `out/b3b-sync.log`; `new Worker` by the browser's same-origin rule; my CSS attempt was refused as an inline `<style>`, so it did not test CSS loading); the canary logged 0 requests in all 11 runs. Main URL unchanged, no dialog; mutant `sandbox-loose` noticed |
| Headers on both origins (CSP, COOP, CORP, nosniff, Permissions-Policy, `frame-ancestors`) | ADR 0013, security-model Phase 5 | true | `out/b2-headers-injection.log`: shell CSP `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; … frame-src <runtime>; frame-ancestors 'none'`, COOP same-origin; runtime `run.html` CSP `default-src 'none' … frame-ancestors <shell>`, CORP same-origin; `/sw.js`, `/worker.js` `connect-src 'none'`; `%2f` traversal answers 400 |
| "Typed text is sent as one `script.write` … before Play, Undo, Redo, Save, leaving" | STATUS E5, ADR 0015 | true, untested for Play | `b6-play-flush.ts`: Play 49 ms after the last key ran `NEW-TEXT`; on the copy with the flush removed it ran `OLD-TEXT`; mutant `play-no-flush` passes all 20 `script` rows |
| Code editor chunk "508,360 bytes minified, 170,415 gzipped"; 3D controller 42,629 B | STATUS E5, E6 | true | file sizes; `gzip -6` gives 170,416 |
| "Every syntax colour has a contrast of at least 5.7:1" | ADR 0015:42 | true | computed: lowest 6.81:1 on `--bg` (comment colour), 6.32:1 on `--panel` |
| ZIP reader refuses: `..`, absolute, backslash, links, encryption, ZIP64, multi-disk, shared bytes, wrong sizes/CRC, case/Unicode twins, duplicate names, control or direction characters, ratio > 500 above 1 MiB, 32 MiB archive | STATUS E8, ADR 0018 | true | `zip-hostile.ts` (45 archives) and `zip-names.ts` (RLO, LRI, LRM, BOM, NEL, DEL, TAB, newline refused); browser group 35 rows. CRC and overlap are not covered by the browser group (mutants `zip-crc-unchecked`, `zip-overlap-unchecked` pass 35 rows); unit tests cover them and the group says so for overlap |
| "It … refuses an archive with two [end records], which is how a second archive is hidden in the comment of the first" | ADR 0018:23-24 | false as stated | L1: one variant is imported while Python and `unzip -l` list the hidden archive |
| "a project that would open with problems is refused, nothing is left in storage" | STATUS E8 | true | mutant `import-accepts-problems` noticed; `b10-import-cost.ts` leaves `project folders left: []` |
| "Treats an archive as hostile" | ADR 0018 | partly | the reader does; the project inside is not bounded in depth or size as the core bounds it (M1-M3), and limits are checked after the write (L6) |
| "Each refused in under 70 ms with the right sentence" | ADR 0018:107 | false by a hair | one refusal row (an invalid `project.json`) took 79 ms (`logs/baseline-zip.log` line 20); the other 14 took 20-68 ms |
| "A ZIP written by the editor is deterministic and re-imports byte for byte" | STATUS E8 | true | round-trip row; `zip-names.ts`: two `writeZip` calls on the same input are byte-identical |
| "14 hostile files each refused" | STATUS E8 | off by one, or counted without one | the group prints 15 `refused:` rows (`logs/baseline-zip.log` lines 10-24); the fifteenth is the 40 MiB file refused before reading, so 14 is right only if that one is left out |
| Updates: Reload saves first, one cache per build, install offer | STATUS E8 | true | pwa group 16 rows; mutants `reload-no-save`, `sw-no-precache`, `sw-no-offline-answer` noticed |
| Sweep: 23 screens, about 870 controls, every one ≥ 44 px, inside the screen, reachable, named | STATUS E8, ADR 0019 | true with exclusions | I6; mutant `save-label-gone` noticed |
| `pnpm editor:mutants`: unchanged passes (26 rows), autosave off → 4 rows fail, wrong ZIP signature → exactly the 2 `unzip` rows, no scripts to Play → game does not start | STATUS E9, ADR 0020 | true | `logs/editor-mutants.log` |
| "About three minutes for each copy" | `editor-mutants.ts` header, ADR 0020 | false here | 45-60 s per copy on this machine |
| `compile-worker.js` is 4,063,226 B and "makes no `eval` and no `new Function`" | ADR 0014:62 | size stale, rest true | built file is 4,063,260 B; one `eval(` in the bundle is the text of `lib.es5.d.ts`; no `new Function(` |
| `editor.js` 541,218 B | ADR 0019:88 | stale by 4 B | built file 541,222 B |
| "`pnpm editor:check` is part of `pnpm verify`" | STATUS E9 | true | `package.json` `verify` ends with `pnpm editor:check` |
| Sizes table | STATUS:92-104 | stale | I1 |
| What the editor accepts as a valid project is what the engine can load | implied by STATUS E7 ("before, such a project was valid and failed to load in the game") | false for entity count (and, read, for size) | M3 |
| Storage: OPFS, then IndexedDB, then memory; atomic per file, project file last, "never names a script that is not there yet" | STATUS E1, `opfs.ts:1-9` | true for OPFS | read `commit()`: writes in `writeOrder` (project last), then removals; crash leaves orphans, not dangling references; the three backends are exercised by the `storage` group (28 rows), not by me |
| `adversarial`: "11 `edit game` rows, one confirmed to fail with its guard removed" | STATUS E4 | cannot be checked here | `adversarial.ts` writes `dist/adversarial-report.md` into the snapshot; not run (section 7) |
| "Not verified": other browsers, touch screens, frame rate on any device, a human audit | STATUS "Not verified" | true, incomplete | honest; it does not name the editor-only unknowns (OPFS and `createWritable` in other engines, IME and soft keyboards in the code editor, a screen reader) |

## 5. Checks that cannot notice the breakages I tried

Each line is a one-place break of the built editor in a copy, the group run against it (`probes/mutate.ts`, `logs/mutants-summary.txt`).

| Break | Group | Result |
|---|---|---|
| Undo, Redo, selection do nothing; 2D viewport never draws; sandbox flags loosened; inbox never cuts a flooding frame; no precache; no offline answer; Save button unnamed; an import with problems accepted; ZIP ratio limit removed; Reload does not save | edit, viewport, play, shell, sweep, zip, pwa | noticed (some only as a timeout, I8) |
| Frame message accepted from any origin | play | **NOT noticed**, 27 rows pass |
| Frame message accepted from any window of the right origin | play | **NOT noticed**, 27 rows pass |
| The colour field accepts any text (`pattern:".*"`) | edit | **NOT noticed**; 2 of 3 runs "noticed" by the racy row (M6), 1 not. No row in any group types into a colour field |
| The bar never says "Unsaved changes" | edit | not noticed by `edit` (1 of 3 runs "noticed" by the racy row); **noticed by `pwa`** (row "Reload saves a change that was still waiting") |
| ZIP reader does not compare CRC-32 | zip | **NOT noticed**, 35 rows pass (unit tests cover it) |
| ZIP reader accepts entries that share bytes | zip | **NOT noticed**, 35 rows pass (the group's `n/v` row says overlap is left to unit tests) |
| Play does not first send what is being typed | script | **NOT noticed**, 20 rows pass. `b6-play-flush.ts` (a 43-line probe: type, press Play at once, read the console) does notice it (the game printed OLD-TEXT) |

Other weaknesses of the checks: the racy row (M6); the author's mutant patterns (I4); `edit-group` rows that read state immediately after an action without waiting (the same pattern as M6, not individually proven); no row reads the command log (I7); the saved report holds one group (I3).

## 6. What held

- **Injection into the editor page (C).** `b2-headers-injection.ts`: a ZIP with `<img src=x onerror=window.__pwn=1>` as the project name, `<script>` as a scene name, entity names and tags with `onmouseover`/`onload` payloads, a script that logs `<img ... onerror>` and `</div><script>`, and a script whose compile error carries the markup literal. Shown as text everywhere (tree, library card, console, download label); `window.__pwn` stayed unset, no injected element, 0 policy violations, 0 dialogs. The source has no `innerHTML`, `dangerouslySetInnerHTML`, `eval`, `document.write` (grep; only `link.href = blob URL` in `download.ts`). Hash routes with `%00`, `__proto__`, `constructor`, 70 characters, `../` and markup all fall back to the library.
- **Editor to game boundary (B).** `b3b-canary.ts` with the real editor and a hostile `run.js` on the runtime origin, one attack per run (11 runs), every outward channel aimed at a canary server on `127.0.0.1` that logs requests and connections. No top navigation, no popup (`window.open` null), no read of the parent, every request aimed at the shell or at the canary refused by the page's own policy (violation events in `out/b3b-sync.log`), and **0 requests at the canary in all 11 runs**. In the three runs where the page navigated to the canary (a nested frame, `location.href`, a meta refresh), Chrome opened one TCP connection to the canary and sent nothing, because the navigation was blocked first; every other run, including every subresource channel, showed neither request nor connection. A connection without a request tells the host that someone's address looked at it, not what was in the page; which Chrome component opens it I did not find out. `<link rel=preconnect>` and `dns-prefetch` are not covered by CSP at all; they produced no connection here (headless Chrome), which says nothing about a desktop browser (read, not shown). The runtime origin's own OPFS, IndexedDB and caches are empty and separate from the editor's. Registering a service worker: `register('/worker.js', {scope: '/game/'})` threw `TypeError ... ServiceWorker script evaluation failed`, and `getRegistrations()` was empty before and after. Messages: 200 invalid ones and 3,000 valid ones in one tick each removed the frame with the stated reason (see section 4); 400 `logs` messages of 100 lines each carrying `<img src=x onerror=window.__pwn=1>` text left `window.__pwn` unset, no `<img>` in the editor page, longest main-thread gap 161 ms (`out/b3b-logs-bomb.log`).
- **ZIP reader (A).** About 45 hostile archives: trailing garbage, count and size mismatches, multi-disk, local/central mismatches, ZIP64, overlaps, folders with data, NUL, duplicates, NFC/NFD twins, long names, deep paths, wrong CRC and sizes, empty deflate, ratio bombs, BOM project files, duplicate JSON keys, 601 files: refused with a clear sentence or imported harmlessly (listed in `zip-hostile.ts`), except L1. Python and `unzip` agreed with the editor on everything else I compared. Accepted, and harmless as far as I could see: the data-descriptor flag, unreferenced gap bytes between entries, unknown extra fields (the Unicode-path field 0x7075 is ignored), script files no asset refers to, replay and test files that are not JSON (never validated, stored as given), a markup project name, junk before the first local header when the offsets are consistent, a deflate stream followed by garbage (Node; Chrome not checked), a wrapper folder named `scripts`. Names the ZIP layer lets through (Windows-reserved, private-use, a Cyrillic homoglyph, a lone surrogate: `zip-names.ts`) are all refused by the project layer's `fileKind` (`scripts/con.ts`, `nul.ts`, `aux.ts`, `com1.ts`, upper case, U+E000, U+0430: `undefined`; `probes/filekind.ts`).
- **Storage (D).** A failed write (`QuotaExceededError`) is shown and corrupts nothing; a refused import leaves no folder; the stale tab is asked before it overwrites (L4 aside); crash order keeps `project.json` last (read).
- **Scale (H).** 20,000 flat entities (1.5 MiB): import 2.5 s, 20,001 rows and 80,267 DOM elements drawn, Delete 0.7 s, Undo 2.3 s, no page error (`b7-scale-flat.ts`), although the tree has no virtualisation. (The time to select a row is not reported: it is dominated by my harness' text search over 20,000 rows.)
- **Accessibility basics (G).** `lang`, a zoomable viewport meta, `prefers-reduced-motion`, a `:focus-visible` ring on all 30 stops of the editor's Tab walk with none lost to the page body, Escape and focus return in the dialog (`b11-a11y.ts`).
- **The author's own evidence.** All 14 groups pass on the unmodified copy; `pnpm test` 665/665; the four ADR 0020 mutants fail for the stated reasons.

## 7. Not tried / suspected

- **Not possible here:** a real phone or touch screen, Firefox or Safari (OPFS and `createWritable` differ), any human use, a screen reader, a GPU, IME and soft-keyboard input in the code editor.
- **Not run on purpose:** `pnpm adversarial` (it writes `dist/adversarial-report.md` into the snapshot); `pnpm verify`; `pnpm build`; the whole `editor-check`.
- **Not tried for lack of time:** two tabs playing at once (the runtime's `retro32-edit-game` cache is wiped by each `putGame`; whether a running game loses files); archives at exactly 2,001 entries or 33 MiB; the 90 s compile timeout and Worker restart (M5 is measured to 12 s, the rest extrapolated); a hierarchy of 100,000 entities (M2 is extrapolated); a 4 MiB to 8 MiB project (M3, read); the IndexedDB and memory backends beyond the author's group; service-worker update races; `Download ZIP` file names for odd project names; the 3D viewport and WebGL paths; the CLI's `retro32 check` on the 10,001-entity project; Windows file names.
- **Suspected, not shown:** the tree's `role=treeitem` contains an inner button (ARIA smell, `b11-a11y.ts` shows `innerButtons: 1`); toasts and the console are not announced to screen readers (no `aria-live` or `role=status` was present when I looked, but `<output class="save-status">` is an implicit live region and a toast may be created with a role on demand); a Delete key deletes an entity at once (Undo toast, then the save asks).
- **Hand-off state (09:12 UTC):** review complete as written; I checked at this time that no browser, Node probe or server of mine is running; all probe files are under `/tmp/r32review5/probes/`; the snapshot's `dist/editor-report.md` and `dist/size-report.*` are back as they were (section 1).
