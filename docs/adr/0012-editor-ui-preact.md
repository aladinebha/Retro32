# ADR 0012: The editor's interface is written with Preact

- **Status:** accepted (part of the Phase 5 plan; open to revision at review)
- **Date:** 2026-12-20
- **Deciders:** implementing agent, within the approved plan

## Context

The master prompt (section 24) asks for an installable, mobile-first PWA, says to choose
Preact, Solid or Svelte through an ADR, and says to avoid a heavy desktop-style UI framework.
The editor shows a tree, forms generated from a schema, two canvases with overlays, bottom
sheets and a code editor. Its state is already held by someone else: the command layer's
`Document` with its revisions. The interface only has to show that state and send commands.

## Decision

Use **Preact 11** (MIT; 11.3.0 is what the lockfile pins; about 4 KB gzipped, plus `preact/hooks`). Write components in TSX,
compiled by esbuild, which the repository already uses; TypeScript's `jsx: react-jsx` with
`jsxImportSource: preact` type-checks them. Keep state in one small external store (a value,
`subscribe`, `getSnapshot`) with a `useStore(selector)` hook, so the document's revision drives
re-rendering. No router, no state library, no component library, no CSS framework; styles are
one hand-written CSS file with custom properties.

## Alternatives considered

- **Solid** has fine-grained updates, which would help a 60 Hz inspector, but needs a Babel
  preset to compile its JSX. That adds a second compiler to a build that has none.
- **Svelte** produces the smallest output but needs its own compiler and a TypeScript
  preprocessor, and its single-file components do not go through `tsc`, which is how this
  repository checks types (`pnpm typecheck`).
- **No framework**: the hierarchy, inspector and sheets are the kind of UI where hand-written
  DOM updates grow into a bad framework.

## Consequences

- One runtime dependency added to the editor bundle (`preact`, MIT, no dependencies of its own).
  `docs/dependencies.md` lists it.
- Re-rendering is coarse. The inspector and hierarchy re-render on every revision; a drag that
  commits thirty revisions a second must stay cheap, and the viewport does not use Preact at all
  (it draws on canvases from the store's snapshot). Measured in the editor checks.
- Biome lints TSX; `noExplicitAny` and the other repository rules apply unchanged.
