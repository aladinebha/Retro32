# ADR 0008: Game scripts run in a Worker, in a sandboxed iframe on a separate origin

- **Status:** accepted (part of the Phase 3 plan the person approved on 2026-12-20; open to revision at review)
- **Date:** 2026-12-20
- **Deciders:** implementing agent, within the approved plan

## Context

Gameplay scripts are written by users and, later, by AI agents, and a project
can be shared. The master prompt (section 18) treats them as untrusted: they
must not reach the editor, its storage or the network, and a script that loops
forever, allocates without end or floods messages must cost the person one
stopped game, not a frozen editor. The scripts also have to be deterministic,
because replays and tests only mean something if the same inputs give the same
game, and they must call into the engine synchronously, so one step has one
order of effects.

## Decision

1. **Two origins.** The shell (editor and play pages, `http://127.0.0.1:8032`
   in development) holds no game code. The runtime page
   (`http://localhost:8033`) draws the game and starts the script Worker. They
   differ in host and port, so Chrome puts them in different processes; the
   adversarial suite confirms an out-of-process iframe. In production the
   runtime must be on a different registrable domain, because cookies are
   scoped by host, not port (see `docs/security-model.md`).
2. **A sandboxed iframe.** The shell frames the runtime page with
   `sandbox="allow-scripts allow-same-origin"`, `allow="gamepad"` and
   `referrerpolicy="no-referrer"`. `allow-same-origin` is needed: without it
   the frame gets an opaque origin and cannot load its own files, let alone
   create a Worker from a URL. It is safe here only because the frame's origin
   is not the shell's origin. The shell therefore refuses to start if the two
   origins are equal. Forms, popups, modals, downloads and top navigation stay
   blocked (tested).
3. **One Worker per loaded game, holding the core and the scripts.** The WASM
   core, the script host and the compiled scripts share the Worker, so a script
   call is a plain function call into the core. A new Worker is made for every
   load, restart and replay, so a crashed or ended Worker never leaks state.
4. **The page does not trust the Worker, the shell does not trust the page.**
   Every message in all four directions is checked by its receiver against a
   schema (field names, types, ranges, sizes, no extra keys), invalid ones are
   dropped, and a sender that sends too many invalid or unrequested messages is
   cut off (the Worker is terminated; the frame is removed). The shell shows
   what the page sends as text only.
5. **Scripts are compiled ahead of time and served as files.** The tools check
   them against `retro32.d.ts`, ban forbidden globals and bundle them with
   esbuild; the runtime server serves each as `/game/<id>/scripts/<asset>.js`
   with a Content Security Policy of its own. The Worker loads them by URL
   (`import()`), so no `eval`, `new Function` or `blob:` module is ever needed
   and the policy can forbid all of them.
6. **Layers that do not depend on each other.** Origin and frame sandbox; the
   page CSP; the Worker script's CSP (`connect-src 'none'`, no `eval`, no
   nested Workers, scripts only from `/game/`); a global-scope lockdown inside
   the Worker (allow-list of globals, frozen language, no clock, no unseeded
   randomness); schema checks on every boundary; limits and a watchdog. The
   lockdown is code in the same realm as the scripts, so the CSP and the origin
   are the boundary that holds even if the lockdown has a hole. The adversarial
   suite runs every hostile script both with the lockdown and with a test-only
   Worker built without it, to show the layers beneath hold alone.
7. **Limits** (`scripting/src/limits.ts`): 20,000 engine calls and 250 ms of
   callbacks per step; the page terminates a Worker that does not answer a
   request within 1.5 s (10 s while loading); 600 unrequested messages a
   second; 200 log lines a second and 500 characters a line; packets up to 8
   MiB; at most 20,000 live entities, 1,000 spawns a step and 64 game
   variables, enforced by the core. A Worker that does not answer is ended with
   `terminate()`.
8. **A heartbeat in the shell.** A frame that stops reporting for five seconds
   (a crashed process, or a page stuck in a loop that the page's own watchdog
   cannot see) is reported, and Restart or choosing a game replaces the frame.
9. **Hot reload only where it is safe.** New compiled scripts are loaded into
   the running Worker between steps. Entities, variables and the world are
   kept, behaviors are re-created, and the run is marked "changed": it can no
   longer be replayed from its inputs. A script that fails to load changes
   nothing; one that fails while running stops the game with a position, and
   fixing it and reloading recovers. Replays and tests never reload.

## Alternatives considered

| Option | Pros | Cons |
|---|---|---|
| Scripts on the runtime page's main thread, in a compartment (SES-style) | No message hops; simple | A loop freezes the page and cannot be ended; no process-level memory failure; all protection is a language-level freeze |
| An interpreter in WebAssembly (for example QuickJS) | Instruction budget and heap cap are exact; same result everywhere | Adds roughly 0.3 to 1 MB to every game, slower, TypeScript still needs a compile step; a candidate if the heap cannot be bounded any other way (backlog) |
| One Worker per script | Smaller blast radius | Script calls become asynchronous, so effects have no fixed order; far more messages |
| Worker from a `blob:` URL or inline source | No script files to serve | Needs `blob:` in `script-src` and often `eval`, which weakens the policy that is the main defence |
| Frame without `allow-same-origin` | Opaque origin, nothing to share | The page cannot even load its own script and stylesheet from its server (the adversarial suite starts it in such a frame: `/run.js` fails and `/run.css` is blocked as not same-origin), so it cannot start a Worker |
| Same origin for shell and runtime | One server | The frame could reach the shell's DOM and storage; rejected |

## Consequences

- **Cost in size.** The core grew from 266,553 B (83.4 KiB Brotli) to 302,246 B
  (92.0 KiB Brotli) with the script interface (ABI 3, property table and
  request dispatcher). The runtime page (`run.js` 93 KB) and the Worker
  (`worker.js` 47 KB) are separate files; the shell page is small. The core is
  well inside the 500 KB Brotli budget. Of the 35.7 KB, the request dispatcher
  is 8.8 KB, the property table 4.2 KB, the prefab and script checks in the
  project loader 6.8 KB and read-only data 5.4 KB, and the Rust sample rules
  left the shipped build (-3.8 KB); the rest is spread over many small
  functions (details in the backlog).
- **What cannot be enforced.** A Worker's JavaScript heap cannot be capped from
  inside the page. The WebAssembly memory is capped at 128 MiB and the core
  caps entities and variables, but a script can still allocate JavaScript
  memory until the 1.5 s watchdog or the browser or the operating system stops
  it. The mitigation is process isolation (the runtime frame is its own
  process, so its death does not take the shell down) plus the heartbeat; the
  adversarial suite shows this with a Chrome whose heap is capped at 48 MB.
  `terminate()` of a thread stuck in a loop took about two seconds in Chrome
  before the Worker was gone.
- **Freezing the language** makes `obj.toString = f` fail on objects that
  inherit it (the "override mistake"). Scripts define methods in classes, which
  works; the author guide says so.
- **Hot reload** is a development tool. It cannot be recorded as a replay.
- **Mapped errors.** A script error, limit violation or crash is reported with
  the script file, line and column through source maps, and every error has
  a kind (script, api, limit, load, timeout, worker) the shell shows.

## Verification

- `pnpm test` (scripting: host, compiler, lockdown, source maps, message
  schemas, Worker port); `pnpm replay:wasm` (scripts and the Rust reference
  rules give the same state hashes at every sampled step).
- `pnpm golden`: both games run their scripts in the Worker behind the
  sandboxed iframe in Chrome, pixel-identical to the Phase 2 images on both
  backends.
- `pnpm adversarial`: 81 checks in Chrome (see
  `docs/reports/phase-3/adversarial-report.md`).
- An independent review of the boundary by a separate Claude agent, whose
  findings and fixes are in `docs/reports/phase-3/review.md`. It is not a human
  audit.
