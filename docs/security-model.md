# Security model (Phase 3)

How retro32 runs game scripts that it does not trust, what each layer
enforces, and what it cannot. The design decision is
[ADR 0008](adr/0008-scripts-in-a-worker-on-an-isolated-origin.md); the
requirements are section 18 of [`MASTER_PROMPT.md`](MASTER_PROMPT.md). Every
"tested" below names a row of the adversarial suite (`pnpm adversarial`,
report in [`reports/phase-3/adversarial-report.md`](reports/phase-3/adversarial-report.md)).
All tests ran in headless Chrome for Testing 158 on Linux; no other browser has
been tried.

## What is protected from what

| Asset | Threat | Protection |
|---|---|---|
| The editor or play page (shell): its DOM, storage, cookies, later the person's files | A game script, a hostile runtime page | Separate origin and process; sandboxed frame; shell checks every message and shows it as text |
| The person's machine and network | A script that calls out, loads code, opens sockets or windows | Content Security Policy on the page, the Worker and the game files; Worker global lockdown; frame sandbox |
| The person's time | A script that loops, floods messages or allocates without end | Watchdog and `terminate()`, step budget, call and entity limits, rate limits, a separate process, a heartbeat |
| Reproducibility of a game | A script that reads a clock, an unseeded random number or the browser's locale | Lockdown stubs that explain themselves; seeded generator and own math in the core |

Out of scope: a bug in the browser itself (an exploit of V8 or of Chrome's own
sandbox), CPU side channels such as Spectre (process isolation reduces them;
nothing else is done), a person who deliberately disables the protections, and
denial of service against the GPU by a project's own content (packets are
checked against budgets, but those budgets are chosen, not measured on devices).

## The layers

Each layer is meant to hold if the one inside it fails. The suite runs every
hostile script twice, with the shipped Worker (lockdown on) and with a
test-only Worker built without the lockdown, to show that the layers beneath it
hold on their own. The Worker, the runtime page and the core that the suite
attacks are byte-identical to the files `pnpm build` ships (tested: "byte-identical
to the shipped build").

| # | Layer | What it enforces | Where | Tested |
|---|---|---|---|---|
| 1 | Separate origin and process | The runtime cannot read the shell's document, storage or cookies, and the shell cannot read the runtime's. Chrome puts the frame in its own process. | Two servers (`tools/src/site.ts`, `pnpm serve`): shell `127.0.0.1:8032`, runtime `localhost:8033`. The shell refuses to start if the two hosts are the same: another port on one host is the same site, and shares a process and cookies. | "out-of-process frame", "the shell cannot read the frame's document", "cannot read the shell's document or address", "storage and cookies are not visible" |
| 2 | Frame sandbox | `sandbox="allow-scripts allow-same-origin"`, `allow="gamepad"`, `referrerpolicy="no-referrer"`: the sandbox attribute leaves out forms, popups, modals, downloads, pointer lock and top navigation (popups, top navigation and modals are exercised; the rest are blocked by the attribute and not tried). `allow-same-origin` is needed (without it the page cannot load its own files) and is safe only because of layer 1. | `demo/src/play.ts` | "sandboxed with the least it needs", "cannot start ... without allow-same-origin", "popups, top navigation and modal dialogs" |
| 3 | Runtime page CSP | `default-src 'none'; script-src 'self'; connect-src 'self'; worker-src 'self'; img-src 'self' data: blob:; style-src 'self'; frame-ancestors <shell>; base-uri 'none'; form-action 'none'; object-src 'none'`. No inline script, no `eval`, only the shell may frame it. | Runtime server | "runtime page: strict Content Security Policy", "a page on a third origin cannot frame the runtime" |
| 4 | Worker and game-file CSP | `default-src 'none'; connect-src 'none'; script-src <runtime>/game/ 'wasm-unsafe-eval'; worker-src 'none'; img-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`. A Worker takes its policy from its own script's response, so `/worker.js` and every `/game/*` file carry it: no network, no `eval` or `new Function`, no nested Workers, scripts only from `/game/`, WebAssembly allowed. The policy is picked by path, and the browser matches `/game/` against the URL as written, so a file outside `/game/` must have no second name below it: the servers answer 400 to any path with an encoded slash or backslash (`%2f`, `%5c`), a `.` or `..` segment or an empty segment (`/game/..%2fworker.js` was the Worker file itself, served under a name the policy allows; found by the independent review and fixed). | Runtime server (`cleanPath` in `tools/src/static-server.ts`) | "script Worker: no network, no eval, no nested Workers", "game script files carry the same Worker policy", "no file outside /game/ has a second name below it", the `import_traversal_*` probes; N-layer rows for fetch, imports, `eval`, `Function`, `importScripts` with zero hits at a canary server |
| 5 | Permissions-Policy | Camera, microphone, geolocation, USB, serial, HID, MIDI, payment, display capture, clipboard, sensors, autoplay, wake lock, XR, publickey credentials are off for both pages; `gamepad` goes to the runtime origin only. | Both servers | "permissions policy denies camera, microphone ..." (policy values; this headless Chrome has no devices, so a `getUserMedia` refusal proves little on its own) |
| 6 | Worker lockdown | Before any script loads, the Worker's global object keeps only an allow-list of language globals; everything else, on the object and on its prototype chain, is removed or replaced by a stub that names the reason (`Date`, `Math.random`, `Intl`, `fetch`, `postMessage`, timers ...). The language, the scope's classes and the global object itself are frozen, and so are the objects no global names but a script can reach through the objects it is given: the prototypes of array, map, set, string, `matchAll`, generator and iterator-helper iterators (the host loops with them, so a replaced `next` would let a script see what the host loops over), and the classes of entities, component accessors and errors the host makes (a replaced `Symbol.hasInstance` would change what the host's own `instanceof` decides). If anything cannot be removed or frozen the Worker refuses to run scripts (fails closed). | `scripting/src/lockdown.ts` (`freezeAlso` from `worker.ts`) | Unit tests (a `vm` context), the Chrome probes ("ways out of the sandbox and into the environment are blocked", "global object has only allowed names, frozen", "tampering with the language, the iterators and the host's classes is blocked", "the host still works after tampering") |
| 7 | Validated messages | Four boundaries (page to Worker, Worker to page, shell to runtime page, runtime page to shell). The receiver checks each message against a schema (types, ranges, sizes, no extra keys, no inherited properties), drops or rejects what fails, and cuts off a sender that sends too many bad or unrequested messages. | `scripting/src/messages.ts`, `worker-port.ts`, `demo/src/{run,play}.ts` | Unit tests incl. 5,000 random garbage values; Chrome: forged, flooding, oversized and extra-key messages; a flooding or malformed frame is removed |
| 8 | Limits and watchdog | See the table below. | Core, script host, Worker port | Rows per limit below |
| 9 | Process isolation and heartbeat | A frame that crashes or hangs is only its own process; the shell reports silence after 5 s (20 s while a frame or a game is still loading) and replaces the frame on Restart or when another game is chosen. | `demo/src/play.ts` | "a runtime page that stops answering is reported ...", "Restart then replaces the frozen frame", "adv-oom ..." |

## Limits

| Limit | Value | Enforced by | Result when exceeded | Tested |
|---|---|---|---|---|
| Time to answer a frame or query | 1.5 s | Page (`WorkerPort` watchdog) | Worker terminated, `timeout` diagnostic; the game must be restarted | endless loop, promise loop |
| Time to load a game or reload scripts | 10 s | Page | Same | script that hangs on import or in `onStart` |
| Time of one step's callbacks | 250 ms, checked between callbacks | Script host | `limit` diagnostic, game stopped | (covered by the watchdog row; a single callback cannot be interrupted) |
| Engine calls in one step | 20,000 | Script host | `limit` diagnostic with position | call flood |
| Live entities | 20,000 | Core | `world.spawn` returns `undefined` | spawn bomb (stays at the cap) |
| Spawns in one step | 1,000 | Core | same | spawn bomb |
| Game variables | 64, names up to 32 characters, text up to 128, lists up to 16 numbers | Core | `api` diagnostic | variable bomb |
| Unrequested messages from the Worker | 600 a second; 3 stray answers | Page | Worker terminated | forged flood, forged unrequested frames |
| Log lines | 200 a second, 500 characters each, 100 a frame (script host); the same 200 a second for log messages the Worker sends on its own (page); the page forwards at most 100 lines per batch, 10 batches a second | Script host, page | extra lines are dropped and counted | log flood |
| One message | text up to 64 KiB; packet up to 8 MiB; WASM up to 16 MiB; project up to 4 MiB | Validators | message rejected, Worker terminated | oversized forged message |
| Steps one frame request may ask for | 16 | Validators | rejected | message tests |
| Invalid messages from the runtime page to the shell | 20 | Shell | frame removed | "keeps sending malformed messages" |
| Messages from the runtime page to the shell | 600 a second; the shell draws at most 10 times a second; game status text up to 4,096 characters; a dump only when the shell asked | Shell, runtime page | frame removed (rate); text cut or message dropped | "floods the shell with well-formed messages", message tests |
| WebAssembly memory | 128 MiB (2,048 pages) | Linker flag (`--max-memory`), checked by `pnpm build:wasm`, which reads the module's memory section and fails unless it is one 32-bit memory with that maximum | allocation fails inside the core | `tools/src/wasm-memory.test.ts` and the build itself |
| Script size | 256 KiB each, 1 MiB per project, 256 scripts | Compiler and loader | compile error | compiler tests |
| Entity handles a script holds | Dead entities are dropped from the host's handle cache when it reaches 1,024 (then twice what is left) | Script host | none (memory stays bounded for games that spawn and destroy all day) | `tools/src/scripts-host.test.ts` (18,000 spawns, under 2,048 cached) |

## What is not enforced

These are the honest gaps. None is hidden by a passing test.

1. **The Worker's JavaScript heap cannot be capped.** A script can allocate
   memory until the 1.5 s watchdog ends it, or until the browser or the
   operating system does. The core's own memory is capped at 128 MiB and its
   entities and variables are counted, but a script's arrays are not. What
   holds is process isolation: in a Chrome whose JavaScript heap was capped at
   48 MB, a memory bomb ended its own frame process, the shell kept drawing
   (150 frames in the next half second), reported the silence after 5 s and
   replaced the frame, and nothing reached the canary. Without a cap that test
   would allocate about 400 MB per step, so it is not run that way, and the
   behaviour of an uncapped bomb on a small device is **not verified**.
2. **One callback cannot be interrupted.** The page can only terminate the
   whole Worker. Chrome took about two seconds to remove a Worker whose thread
   was stuck in a loop, and the page already treats it as gone from the
   moment it terminates it.
3. **Scripts and the host share a realm.** The lockdown is code in the same
   JavaScript realm as the scripts, so a hole in it would be a real hole; the
   host keeps its secrets in closures and `#private` fields and exposes one
   frozen API object. The CSP and the origin are the boundaries that do not depend on
   the lockdown, which is why the suite runs the no-lockdown Worker: with it,
   Date, `Math.random`, `WebAssembly`, `Atomics`, `BroadcastChannel`, `caches`,
   `crypto`, `IndexedDB`, `navigator`, `location` and `MessageChannel` are
   reachable from a script, and still nothing leaves (no network, no code from
   strings or other origins, no access to the page); only determinism is lost.
   `BroadcastChannel`, `caches` and `IndexedDB` reach only other contexts of
   the runtime origin, which is why that origin must hold nothing (below).
4. **Freezing the language has a cost.** Assignments to inherited properties
   such as `obj.toString = f` fail (the "override mistake"). Classes and
   object literals that define their own methods are unaffected.
5. **A hostile Worker can still make its own game unplayable** (stop calling
   the API, return bad values, fill its own state). The limits bound the
   damage to that game's frame.
6. **Hot reload is not deterministic.** It marks the run "changed"; replays and
   tests open a new Worker and never reload. Reloading code that a hostile
   author controls has the same exposure as loading it the first time.
7. **Browsers.** Only Chrome 158 was used. Other engines differ in how they
   apply a Worker's CSP, how fast `terminate()` works and in site isolation,
   and none of that has been tested.
8. **Real devices.** Nothing here was run on a phone, a tablet or a machine
   with real GPUs.
9. **Cookies are scoped by host, not port.** The development origins differ in
   host (`127.0.0.1` against `localhost`), which is why they do not share
   cookies. The shell page refuses to run when the runtime is on its own host.
   It does not know the public suffix list, so it cannot tell that two
   subdomains of one registrable domain are the same site: that rule is a
   deployment requirement (below).
10. **Promises and `import()` are not removed from the Worker.** The Worker's
    own code needs promises, and its policy allows `import()` of any file under
    `/game/`. The compiler refuses `Promise`, `async` functions and `import()`,
    but that is advice for authors; a hand-compiled script can still (a) import
    any compiled script that the runtime origin serves, including other games'
    (public files, loaded into its own Worker, with no more rights than it
    has), and (b) leave a promise reaction that runs after the whole frame's
    steps, and a frame has 0 to 5 steps depending on the wall clock, so a game
    that depends on such a reaction is not deterministic. The API refuses calls
    outside a callback, so a reaction cannot change the world, only the script's
    own variables. Replays and the adversarial suite do not depend on this; a
    determinism-sensitive game must not use promises.
11. **The call counter does not bound CPU.** The core counts calls, not what they
    cost: one `teleport` or `destroy` re-sorts the entity's descendants, so
    20,000 calls can take longer than 20,000 reads. The 1.5 s watchdog is what
    bounds a step, and it ends the whole Worker.
12. **The test hooks ship.** `?hooks=1` and `?test=1` install
    `window.retro32Play` (open, replay, capture, state) in the runtime page. A
    script cannot reach that window, and the shell cannot across origins, but
    anyone who opens the runtime URL in their own browser can call it. It acts
    only on the games that origin serves and gives access to nothing else; it
    comes out of release builds in Phase 8.
13. **All games share one runtime origin.** A script of one game could load the
    compiled scripts of another from the same origin, and a no-lockdown Worker
    could reach `BroadcastChannel` and `caches` of it. An origin per game (or per
    project) would remove that; it is in the backlog and not needed while the
    origin holds only public build output.
14. **Scripts run unsandboxed in Node.** `pnpm replay:wasm`, the tests and the
    compiler load a project's compiled scripts into the Node process, without
    the lockdown or a policy. They are for projects the person trusts. The
    headless runner of Phase 4 must run scripts in a sandbox (a `worker_threads`
    Worker with the same lockdown, or a browser) before it is offered for
    projects from elsewhere.
15. **Two allowances in the shell page.** Its policy has `style-src
    'unsafe-inline'` (the page's own inline styles; no script is inline), and
    the Permissions-Policy is a deny-list, so a feature that browsers add later
    stays allowed until it is named. Neither affects the Worker, whose policy
    and lockdown do not depend on them.
16. **A hostile frame still costs the shell some work.** Up to 600 messages a
    second are checked (each bounded in size), drawn at most ten times a second
    and counted; beyond that the frame is removed. The runtime page buffers a
    file it fetched (project, source map, core) before it checks the size, so a
    game folder with an enormous file would cost memory once per load; those
    files are the project's own build output, not something a script writes.

## Requirements for a deployed runtime origin

If the play page is ever served from the internet (export, Phase 7) or the
editor hosts previews (Phase 5):

- The runtime origin is a **different registrable domain** from the editor, not
  a subdomain of it, so cookies of the editor domain are not sent to it and
  the two are not the same site (the shell only checks that the hosts differ).
- It serves **nothing of value**: no cookies, no storage, no credentials, no
  user data, and no endpoint that changes state. The servers here answer only
  `GET` and `HEAD`, refuse paths outside their folder (403), bad encodings, encoded
  slashes and backslashes, `.`/`..` and empty path segments (400), and send `nosniff`,
  `no-referrer`, `no-store` and `Cross-Origin-Resource-Policy: same-origin`. **A
  production server must do the same**: the Worker's policy is chosen by path and
  matches `/game/` on the URL as written, so any server that lets
  `/game/..%2fworker.js` reach another file brings the hole back.
- The three Content Security Policies and the Permissions-Policy in
  `tools/src/site.ts` are sent as they are (the suite checks them header by
  header), with `frame-ancestors` and `frame-src` set to the real origins.
- The shell sends `Cross-Origin-Opener-Policy: same-origin` and a CSP that frames
  only the runtime origin.
- Game files (scripts, project JSON, assets) are served from the runtime origin
  from a store the runtime cannot write to. Uploaded assets (later phases) must
  get the right content type and be checked before they are served.

## The adversarial suite

`pnpm adversarial` (also the last step of `pnpm verify`) builds two runtimes
(the shipped one and a test-only one without the lockdown), serves each from
its own pair of origins plus a third "canary" origin that counts every
request it gets, and drives headless Chrome through the real shell page.

| Group | What it covers |
|---|---|
| Hostile scripts | Endless loop; promise loop that starves the Worker; hang while loading and in `onStart`; stack overflow; 100,000 engine calls; spawn flood; variable flood; log flood; an allocation loop (50 arrays of a million numbers on every step); 43 probes (42 must be blocked and one legitimate import must still work) for the network, storage, timers, `eval`, `Function`, async functions, `importScripts`, imports of other origins, `data:` and `blob:` URLs, imports that use an encoded slash to name the Worker file or the page's script under `/game/`, `WebAssembly`, nested Workers, the page and the global object; 27 attempts to tamper with `Object`, `Array`, `Function`, `Promise`, the iterators the host loops with, the stubs, and the classes of entities, accessors and errors; `close()`; forged messages (garbage, unrequested frames, floods, a 10 MB log, extra keys) |
| Hostile page | What a runtime page that is itself hostile can reach (the shell's document, storage, cookies, window, popups, modal dialogs); what the shell does with its messages (text only, malformed dropped, floods removed); framing from a third origin |
| Headers | The three CSPs, the Permissions-Policy, nosniff, referrer policy, no-store, cross-origin resource policy, method and path rules (including seven spellings of a second name for the Worker file), origin config |
| Hot reload | A new version replaces the old; a script that cannot load changes nothing; one that fails when it runs stops the game with a position; fixing it recovers; a hanging new script ends the Worker |
| Dead frames | A frame frozen by a debugger pause; a frame killed by a memory bomb; Restart or choosing a game replaces it |

Run only a part with `ADV_ONLY=crash,reload pnpm adversarial` (parts: `scripts`,
`page`, `headers`, `reload`, `frozen`, `crash`). The full run took 1 min 52 s
on the 4-core container used for the report.

`compileScripts(..., { unchecked: true })` exists so that the suite can compile
scripts that the compiler would refuse (forbidden globals, imports of other
origins). It is a test hook; no shipped build path uses it.
