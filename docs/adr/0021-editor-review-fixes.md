# ADR 0021: What the independent review of the editor found, and how it was resolved

- **Status:** accepted (Phase 5, slice E10)
- **Date:** 2026-12-21
- **Deciders:** implementing agent, within the approved plan

## Context

At the end of E9 a second Claude agent reviewed the editor, working alone on a snapshot of commit `17abd7f` for about an hour: it read the
code and the documents, ran every check group and the author's broken copies of the build, wrote about 45 hostile ZIP files, 17 browser
probes and 18 broken copies of its own, and reported **0 high, 7 medium, 8 low and 9 informational** findings. It could not break the boundary
that matters most (a hostile page on the runtime origin was contained and cut off, no request reached a canary server, markup in every name a
project can carry was shown as text, the headers are what the security model says). What it found was on the editor's side of that
boundary and in the checks themselves. It is a second look by the same model family as the author, not a human audit.

The review is in [`reports/phase-5/review-original.md`](../reports/phase-5/review-original.md); the author's answer to each finding, with the
commit and the test, is in [`reports/phase-5/review.md`](../reports/phase-5/review.md). This ADR records what changed in how the editor is built
and what was left as it is on purpose.

## Decisions

1. **The editor refuses what the engine refuses, in the layer that writes.** The project schema now has `maxItems` 256 for scenes and 10,000
   for the entities of a scene (the engine's own limits); the command layer checks the length of the project file the way the engine reads it
   (formatted text, at most 4,194,304 bytes; the exact check runs only for projects whose compact text passes 1,000,000 characters, so ordinary
   edits stay cheap) and says "the project file would be N bytes long; the engine loads at most 4194304". The viewport says the engine's own
   refusal when it cannot draw a scene (it used to say that there was nothing to draw). Before, the editor accepted, saved and called "Saved" a
   project that the game could not load. (Review M3.)
2. **Nothing recurses to a depth that a stranger chooses.** The order of the tree rows, the entities below one, the descendants in the command
   layer and the parent-cycle check of the validator are loops with an explicit stack or one pass over the entities. A scene of 10,000 entities in
   one chain opens in about a second (the validator takes 39 ms for it; it took 3.9 s) and opens again after a reload; before, a 50 KiB ZIP made a
   project that blanked the page on every reload. (M1, M2.)
3. **An error boundary.** An exception while drawing no longer leaves an empty page: a screen says that something went wrong, shows the message,
   keeps the project in storage, and offers *Back to the library* and *Reload the page*. (M1.)
4. **More of the ZIP checks, and before anything is written.** A second archive hidden in the comment is refused when its own end record stops
   short of the end of the file ("more than one end"), which other tools list; the number and sizes of the files a project may hold (600 besides
   `project.json`, 1 MiB each, 8 MiB in all, 4 MiB for `project.json`) are checked before the first write, with the right sentence. (L1, L6.)
5. **Two tabs.** Reading a project no longer creates its folder in the private file system, so a tab that opens the address of a deleted project
   leaves nothing behind. `project.save` asks the person (a new reason in its one request) before it **puts back a project that was read or saved
   and is no longer in storage**; autosave shows the question as its bar and waits. (M4.)
6. **A question is about the project as it was.** Each question about saving remembers the project's revision; when the project changes
   while it is open (an edit, an Undo that makes it equal to what is stored), the question is withdrawn, the save that waited ends without an error,
   and the change that made it stale has already started the next autosave, which asks again if there is still something to ask. Before, the card
   and "Saving…" stayed for good and autosave was suspended. (L2.)
7. **The bar says only what is true.** `saveStatus` (one function, unit-tested) gives, in this order: *Not saved: <reason>*; *Waiting for your
   answer* (a save question is open); *Saving…* (the project is being written, or typed text is being written, which includes the compiler's
   check); *Unsaved changes* (the project or the code editor has something that is not stored); *Saved <time>*. A failed write's message no longer
   ends in two full stops. (L3, L5.)
8. **Dialogs hold the keyboard.** One hook, `useModal`, used by the yes-or-no question, the text question, the command layer's question, New
   project and Add an asset: it gives the focus to the safe control before the first paint (this also removes the race that failed one check row
   in four), makes every other part of the page inert (except the messages), wraps Tab and Shift+Tab inside the dialog also after a click on the
   backdrop took the focus away, and gives the focus back to the control that opened it. (L7, M6.)
9. **Contrast is measured, and the edges were wrong.** The edge of a field or a button was 1.3 to 1.6 against what it sits on; it is now `#7676a6`
   (3.5 to 4.3), and the hint text in an empty field (the engine's default shown in grey) is the muted text colour instead of the browser's own grey
   (3.96, found by the new measurement). The phone sweep now computes, on the 23 screens at both phone sizes, the contrast of every piece of text
   (4.5, or 3 for large text) and the 3:1 of the edge or the fill of every field and button, layer by layer from the colours the browser reports.
   Its self-test plants a faint text and a faint field and requires exactly those to be reported. (L8.)
10. **The gate for messages from the game's frame is one function with its own tests** (`fromTheGame`: the frame's own window **and** the
    runtime's origin; a missing window matches nothing, also not a message without a source). The play group dispatches hand-made message events,
    each with one of the two conditions wrong, requires that none leaves a trace, and lets one with both right through as a control. (M7.)
11. **Play clears the console at once.** The last run's lines used to stay for as long as the typed text was being sent and checked.
12. **The checks that did not notice.** The reviewer broke the build in 19 places (its text says 18; its log has 19 lines). The group meant to
    notice the break did so for 12 (4 of them only because the group died on a timeout, so the failing row says "the group ran to its end", not
    what broke), and did not for 7: the message gate by window and by origin, the ZIP checksum, overlapping ZIP entries, Play with text typed a
    moment before, the colour field's own refusal and the bar's word for unsaved work (two of the seven were "noticed" in some runs, by luck, by
    the racy row of finding M6). Rows were added for each of those six changes, the racy row waits for the focus, and `pnpm editor:mutants` now
    holds 11 copies (the author's 4 and the review's 7, the gate counted twice), each run against the group that is meant to notice it and
    counted as noticed only when a row **about the broken thing** fails. All 11 behave as expected in the final run (the unchanged copy passes; each
    of the 10 broken ones fails on a row that says what was broken; three of them also stop their group on a timeout, and for "no scripts in Play"
    that stop is the only failing row, with the message that the game never ran). The review's other 12 copies are not in the tool; they were noticed already.

## Left as it is, on purpose

- **A valid but slow TypeScript check delays every command while it runs (M5).** `script.write` returns the compiler's problems, so it waits
  for the check, and commands run one at a time. The reviewer's script (a mapped type of 5,000 keys, 183 KiB, no diagnostics) took 12 s to
  check when opened and 10 s to let a rename show up. Moving the check out of the write changes what `script.write` returns to every client (the command line and
  the MCP tools use the same result), and bounding it needs a figure for slow phones that nobody here has. What changed: the bar says *Saving…*
  during the write and the check, not *Saved* (decision 7); the 90 second limit stays (a first load of the 4 MB compile worker can be slow on a phone). **Not
  measured:** a slow phone.
- **An answer to a question about overwriting applies to what is stored when the answer is given (L4).** Two tabs on one project: the question
  "overwrite changes made in this browser's storage since this project was opened or last saved" is bound to this tab's project and to the
  words of the question, not to what the other tab stored; if the other tab saves again before the answer, "Save anyway" overwrites that newer
  write too. The person agreed to overwrite what the other tab had written, and the other tab's later work is lost with it. A lock between tabs
  (the Web Locks API) is the proper fix and is its own piece of work; until then two tabs on one project are not a supported way to work.
- **A failed save is retried by the next change or by Ctrl+S, not by a timer (L5).** The bar says *Not saved: <reason>* the whole time and a
  message says why when it happens; nothing is lost that is still in the page.
- **The tools the review asked to be more careful about are listed, not hidden:** several of the reviewer's copies were noticed by the suite
  only because a group fell over (a selector that no longer matched), so the failing row said that the group did not run to its end and not what was
  broken (I8). The 11 copies in `editor:mutants` have row patterns that name the broken thing; the other 12 of the reviewer's copies are not in the
  tool (they were noticed already).

## Alternatives considered

1. **Fix M5 by checking beside the write.** The better design, with a change of contract (see above); recorded for the first slice that touches
   `script.write` again.
2. **Lock the project between tabs** (Web Locks) to settle M4 and L4 at once. More than the finding asked; the question is a smaller step that
   already stops the silent loss in the cases the reviewer showed (M4) and leaves L4 as stated.
3. **Limit the depth of a hierarchy** instead of making the code iterative. The engine has no depth limit and orders parents first without
   recursion; a limit in the editor would refuse projects the engine plays.
4. **Put the three fixes for dialogs into each dialog.** Five places would drift; the hook is the one place.

## Consequences

- Opening any project the engine can load can no longer take the page down; one the engine cannot load is refused at the door, with the engine's
  own words.
- The documents' claims about checks are now closer to the checks: ADR 0018 says "refuses an archive with two ends" and a row proves it.
- `pnpm editor:mutants` takes about 6 minutes now (369 s for 11 copies in the final run; not part of `pnpm verify`).
- Contrast and boundaries are measured on the phone sweep's screens only (emulated sizes of one browser); they are computed from the CSS the
  browser reports, so text over a picture or a gradient and the code editor's own text are not covered (the counts are in the report).

## As built (slice E10)

Commits: `6ab3e50` (limits, iteration, error screen, ZIP: M1 M2 M3 L1 L6), `459512c` (two tabs, stale questions, honest bar: M4 L2 L3 L5),
`0a0ac94` (dialogs, contrast, racy row: L7 L8 M6), `5bd3f6b` (rows and copies for the changes no check noticed: M7), `11aad65` (the same-host
rule's words, the tool removes its copies: I5). New: `editor/src/save-status.ts`,
`editor/src/error-boundary.tsx`; `fromTheGame` in `editor/src/play-model.ts`; `useModal` in `editor/src/dialogs.tsx`. Unit tests grew from 665 to
the number in the Phase 5 report; the check groups `storage` (+5 rows), `flow` (+1), `edit` (+2), `zip` (+8), `crash` (new, 6), `play` (+1), `sweep` (+4).

**Not checked:** a human using any of it; a real phone, a screen reader or a keyboard-only person beyond what the rows do; two tabs in a browser other
than Chrome 158; a slow device for the check that M5 describes; contrast over pictures and in the code editor.
