# ADR 0015: The script editor is CodeMirror 6, loaded when a script is first opened

- **Status:** accepted (Phase 5, slice E5)
- **Date:** 2026-12-20
- **Deciders:** implementing agent, within the approved plan

## Context

The master prompt (section 24) names CodeMirror 6, loaded lazily, for the editor's script view, and the exit criterion of
Phase 5 is that a person can create, edit, play and save a simple game in the browser; for a game with behaviour that means
writing a script. The editor is mobile first: the code view must work with a touch screen and a soft keyboard, and with a
keyboard and a mouse on a large screen. Scripts are TypeScript checked against the engine's API by a compiler that runs in a
Worker ([ADR 0014](0014-editor-scripts-compile-in-a-worker.md)), so the code view does not need its own language service: it
needs to show the compiler's problems where they are.

## Decision

Use **CodeMirror 6** with these packages, all MIT: `@codemirror/state`, `view`, `commands`, `language`, `lang-javascript`
(TypeScript mode), `lint`, `search`, `autocomplete`, and `@lezer/highlight`. Their own dependencies (`@lezer/common`, `lr`,
`javascript`, `crelt`, `style-mod`, `w3c-keyname`, `@marijn/find-cluster-break`) are MIT as well.

- **Loaded on first use.** `scripts.tsx` imports `code-editor.ts` with `import()`, so esbuild puts CodeMirror in a chunk
  of its own (508,360 bytes minified, 170,415 gzipped at level 6, this build). The page's main file does not contain it; a
  visit that never opens a script never fetches it. The service worker keeps the chunk with the rest of the build, so it also
  opens offline.
- **The editor shows text; the project owns it.** The code view (`code-editor.ts`) knows nothing of the project. A buffer
  (`script-buffer.ts`) sits between it and the command layer: typing is sent as one `script.write` a moment after the person
  pauses (600 ms), or at once before Play, Undo, Redo, Save and leaving, so a burst of typing is one step of the project's
  history and the compiler's problems come back with each write (`script.write` returns the diagnostics of what it wrote).
  When the project changes under the buffer (the top bar's Undo), the buffer takes the project's text and the editor shows it
  with a fresh state, so no history of one script can be undone in another.
- **The compiler's problems are drawn by the editor, not found by it.** Each problem (`file:line:column code message`) becomes
  a mark in the gutter and an underline in the text (`@codemirror/lint`'s `setDiagnostics`, a push model), and a row under the
  text that is a button of at least 44 CSS pixels. The marks are only drawn while the text is the text that was checked; while the person
  types on, the editor moves the marks it has along with the text and the next check replaces them.
- **Suggestions come from the API declarations.** `script-api.ts` reads `protocol/scripting/retro32.d.ts` (the same text the
  compiler checks against) into objects, members, signatures and comments, so typing `world.` or `this.entity.` offers what
  the API has. It is a reading of that text, not a second language service.
- **The keyboard is never trapped.** Tab indents inside the text; Escape, then Tab, moves the focus on (WCAG 2.1.2). A phone
  gets a row of keys the soft keyboard makes hard to reach (Tab, brackets, quotes, `;`, `.`, `=`, `=>`, undo, redo) that do not
  take the focus from the text, and the text is 16 px so a phone does not zoom in when it is tapped.
- **Colours** come from the page's own custom properties; every syntax colour has a contrast of at least 5.7:1 against the
  code background (computed from the hex values when the palette was chosen).

## Alternatives considered

- **Monaco** is the editor of VS Code: far larger (several megabytes with its workers), designed for a desktop, and its
  touch support is poor.
- **A `<textarea>` with a highlight layer** is the smallest, but selection, IME, auto-indent, brackets, search and the
  accessibility of a real text field would all be rewritten by hand.
- **CodeMirror 5** is unmaintained and not touch friendly.

## Consequences

- Nine direct packages and seven transitive ones are added to the editor package (all MIT); `docs/dependencies.md` lists them.
- CodeMirror injects style sheets at run time. The editor page's policy already allows inline styles (`style-src 'self'
  'unsafe-inline'`), and the check that loads the editor under the real headers reports no policy violation.
- A failing compiler is a diagnostic, not an error: `CompileClient.check` answers `RETRO32-1040` ("the script was not
  checked: …") when its Worker fails or is silent, so `script.write` still writes what a person typed.
- Not built: a language service in the code view (go to definition, hover types, rename), formatting, snippets, multiple
  cursors on touch, folding, and a diff against the saved version. Renaming or moving a script is not offered either (a new
  script and a copy are).

## As built (slice E5)

- Files: `script-model.ts` (list, usage, names, template, places), `script-buffer.ts`, `script-api.ts`, `code-editor.ts`,
  `scripts.tsx`; `Edits` gained `newScript`, `deleteScript`, `openScript`, `closeScript`, and `PlaySession` a `before` hook
  so the game is made from the text on screen.
- Deleting a script is one change with an Undo message. Saving that change asks the person, because the command layer asks
  before a save removes a file and an asset (the same question as for deleting many entities); the editor does not answer it
  for them.
- Checked in Chrome (`pnpm editor:check --only script`): lazy loading, typing, problems in the text, the project's own Undo,
  suggestions, Tab and Escape, attaching a script and playing it, console lines that open the script at line and column,
  deleting, and a phone-sized run. Unit tests cover the buffer, the model, the suggestions, and (with the real compiler) that a
  new script compiles clean and that real diagnostics lead to the word they mean. Not checked: a real soft keyboard, IME
  composition, screen readers, other browsers.
