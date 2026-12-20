# ADR 0013: The editor plays a game through a service worker on the runtime origin

- **Status:** accepted (part of the Phase 5 plan; open to revision at review)
- **Date:** 2026-12-20
- **Deciders:** implementing agent, within the approved plan

## Context

ADR 0008 put the game's code on a runtime origin that holds nothing of the person's: the runtime
page draws, and its Worker imports compiled scripts only from `<runtime>/game/` (the Worker's
Content Security Policy says so, and has no network, no `eval` and no nested Workers). The
games shipped with the repository are static files there.

A project being edited is not on that server. It is in the editor's storage on the shell origin,
and its scripts have just been compiled in the page. The editor needs to play it without
sending it to a server (a static host has none to send it to), without running the game on the
editor's own origin (a script could then read every project in the person's storage), and
without loosening the Worker's policy.

## Decision

1. **A new, validated message** `putGame` from the shell to the runtime page, with a game id that
   starts with `edit-`, the project file's text and the compiled scripts (id, code, source map). The
   runtime page checks the sender (its parent window and the shell's origin, as for every message
   it takes), the shape, and the limits (16 MiB a file as everywhere, 1 MiB of scripts in all, 256
   scripts), and answers `gamePut`.
2. **The runtime page writes the files into a Cache of its own origin**
   (`retro32-edit-game`) under `/game/<id>/project.json` and `/game/<id>/scripts/<script>.js` and
   `.js.map`. It first deletes every earlier entry, so only one edited game exists at a time.
3. **A service worker at `/sw.js` of the runtime origin**, registered by the runtime page, answers a
   request whose path is `/game/edit-…` from that cache and does nothing for any other request (the
   shipped games, the page, the Worker file are fetched from the network as before). The same
   security headers and policy as the other files under `/game/` are added to its answers,
   including the Worker policy.
4. **Nothing else changes.** The Worker's policy, the allow-list, the lockdown and the page's policy
   stay as they are. The game is loaded by `load` with the `edit-…` id like any other game.

## Why this is safe enough

- The writer of the cache is the runtime page, a file of ours, acting on a message from the shell
  window and origin only. Scripts run in the Worker, which has neither `caches` nor
  `navigator.serviceWorker`, no `fetch`, and `connect-src 'none'`.
- A script can `import()` only URLs under `/game/`. If it asked for another edited game it would get
  compiled code of the person's own project and nowhere to send it; and there is only one edited game
  in the cache at a time.
- The worker file is served with the runtime page's policy; it is not under `/game/`, so a script
  cannot import it.
- The editor stays on the shell origin with its storage; the runtime origin still holds nothing of the
  person's beyond the one game being played.

## Alternatives considered

- **A `blob:` URL for each script** would need `blob:` in the Worker's `script-src`. That removes the
  property that scripts cannot build code from strings, which today is the policy's job and not only
  the lockdown's.
- **A server endpoint that accepts a game** works only with the development server; the editor must run
  from a static host.
- **Running the game in the editor's origin or in an opaque-origin frame** gives up the separate site,
  or breaks module imports and the Worker (an opaque origin cannot create a Worker from a URL).
- **The editor's own service worker serving files across origins** needs the editor's origin in the Worker's
  policy and CORS on module imports, so the runtime would have to know the editor's origin.

## Consequences

- The runtime origin gains one registered service worker and one cache; the adversarial suite gains rows
  for them (a script cannot reach either; `/game/edit-…` is refused when nothing is cached; a path with
  `..` or an encoded slash is not served from the cache).
- Playing from the editor needs service workers: a browser or a mode without them cannot play (the editor
  says so). Offline play also needs the runtime origin to be reachable once; this is not verified.
- The development servers add `/sw.js` to the runtime files.

## As built (slice E4)

- The runtime page registers the service worker **when it first receives a `putGame`**, not at start-up, so the
  demo's play page, the hostile-script suite and the headless runner never have one. It answers `gamePut` only after
  the worker is active and controls the page, so the page's own request for the project file reaches it.
- `/sw.js` is built into `dist/runtime/` with the page and the Worker (`tools/src/runtime-build.ts`) and is served with
  the **Worker's** policy (`isWorkerPath`), stricter than the page's: it needs no network and imports nothing.
- The security headers live in one module, `scripting/src/policy.ts`, which the development servers and the service
  worker both use, so an answer from the cache carries exactly what a server's answer for a file under `/game/` carries.
- A stored file is keyed by its absolute URL without a query, so `?v=2` of a hot reload finds it.
- A `putGame` that fails a check changes nothing: the check runs before the old game is removed. One that fails while
  storing removes the whole cache, so a half-stored game never loads.
- The ids come from one place (`scripting/src/messages.ts`), for the message check, the page and the worker.

### The editor's side (slice E4, second part)

- `editor/src/play-session.ts` runs the steps in order and waits for the game page's answer after each: compile the
  scripts (a failure lists each problem with file, line and column and starts nothing), mount the frame and wait for
  `ready`, `putGame` and wait for `gamePut`, `load` and wait for `loaded`. A wait that is not answered in 20 seconds
  ends the attempt with a sentence; a running game that sends nothing for 5 seconds is reported (a hidden page is not
  blamed: time spent hidden does not count). The session has no DOM, so its tests run in Node against a game page that is
  a few lines of code.
- The frame is held by `editor/src/play-frame.ts` with the same rules as the sample games' page: `sandbox="allow-scripts
  allow-same-origin"`, `allow="gamepad"`, `referrerpolicy="no-referrer"`, the runtime origin read from the site's
  `config.json` and refused when its host is the editor's own host. A message counts only when it comes from that frame's
  window and origin, and then passes `Inbox` (`play-model.ts`): at most 600 a second and each one checked against the
  protocol; more than 20 refused ones, or a flood, remove the frame.
- Restart sends the project again and loads it in the same frame, so it plays the project as it is now; a frame that hung
  is replaced instead, after a second, so the browser can end the old one first.
- What `putGame` carries is the project as JSON and each script's compiled code and source map; the game id is `edit-`
  and the project's id. Scripts that the project's assets name but whose files are missing are a problem of the project,
  told before anything is compiled.
