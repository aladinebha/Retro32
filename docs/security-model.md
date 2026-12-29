# Security model (Phases 3 and 4)

How retro32 runs game scripts that it does not trust, what each layer
enforces, and what it cannot. The first part is the script sandbox (Phase 3);
[the last part](#phase-4-agents-the-command-layer-the-relay-and-the-headless-runner)
is what Phase 4 added around it: commands, agents, the relay and the headless runner. The design decision is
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
| 2 | Frame sandbox | `sandbox="allow-scripts allow-same-origin"`, `allow="gamepad; autoplay"` (`autoplay` only lets sound begin after a press in the page around it), `referrerpolicy="no-referrer"`: the sandbox attribute leaves out forms, popups, modals, downloads, pointer lock and top navigation (popups, top navigation and modals are exercised; the rest are blocked by the attribute and not tried). `allow-same-origin` is needed (without it the page cannot load its own files) and is safe only because of layer 1. In the editor, the frame of a game that looks around with the mouse (`"look": { "mouse": true }`) also gets `allow-pointer-lock`, and the frame is made new when the next game does not: the browser gives the mouse only after a click in the game, says so on the screen, and takes it back on Escape. | `demo/src/play.ts`, `editor/src/play-frame.ts` | "sandboxed with the least it needs", "cannot start ... without allow-same-origin", "popups, top navigation and modal dialogs" |
| 3 | Runtime page CSP | `default-src 'none'; script-src 'self'; connect-src 'self'; worker-src 'self'; img-src 'self' data: blob:; style-src 'self'; frame-ancestors <shell>; base-uri 'none'; form-action 'none'; object-src 'none'`. No inline script, no `eval`, only the shell may frame it. | Runtime server | "runtime page: strict Content Security Policy", "a page on a third origin cannot frame the runtime" |
| 4 | Worker and game-file CSP | `default-src 'none'; connect-src 'none'; script-src <runtime>/game/ 'wasm-unsafe-eval' <runtime>/jolt.js <runtime>/effekseer.js; worker-src 'none'; img-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`. A Worker takes its policy from its own script's response, so `/worker.js` and every `/game/*` file carry it: no network, no `eval` or `new Function`, no nested Workers, scripts only from `/game/`, WebAssembly allowed. The policy is picked by path, and the browser matches `/game/` against the URL as written, so a file outside `/game/` must have no second name below it: the servers answer 400 to any path with an encoded slash or backslash (`%2f`, `%5c`), a `.` or `..` segment or an empty segment (`/game/..%2fworker.js` was the Worker file itself, served under a name the policy allows; found by the independent review and fixed). | Runtime server (`cleanPath` in `tools/src/static-server.ts`) | "script Worker: no network, no eval, no nested Workers", "game script files carry the same Worker policy", "no file outside /game/ has a second name below it", the `import_traversal_*` probes; N-layer rows for fetch, imports, `eval`, `Function`, `importScripts` with zero hits at a canary server |
| 5 | Permissions-Policy | Camera, microphone, geolocation, USB, serial, HID, MIDI, payment, display capture, clipboard, sensors, wake lock, XR, publickey credentials are off for both pages; `gamepad` and `autoplay` (sound without another press in the frame after Play was pressed around it) go to the runtime origin only. | Both servers | "permissions policy denies camera, microphone ..." (policy values; this headless Chrome has no devices, so a `getUserMedia` refusal proves little on its own) |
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
| One message | text up to 64 KiB; packet up to 8 MiB; WASM up to 16 MiB; project up to 16 MiB | Validators | message rejected, Worker terminated | oversized forged message |
| Steps one frame request may ask for | 16 | Validators | rejected | message tests |
| Invalid messages from the runtime page to the shell | 20 | Shell | frame removed | "keeps sending malformed messages" |
| Messages from the runtime page to the shell | 600 a second; the shell draws at most 10 times a second; game status text up to 4,096 characters; a dump only when the shell asked | Shell, runtime page | frame removed (rate); text cut or message dropped | "floods the shell with well-formed messages", message tests |
| WebAssembly memory | 256 MiB (4,096 pages): the largest project that is accepted takes about 150 MiB while it is loaded | Linker flag (`--max-memory`), checked by `pnpm build:wasm`, which reads the module's memory section and fails unless it is one 32-bit memory with that maximum | allocation fails inside the core | `tools/src/wasm-memory.test.ts` and the build itself |
| Script size | 256 KiB each, 512 KiB compiled with all that it imports, 2 MiB per project, 256 scripts | Compiler and loader | compile error | compiler tests |
| Entity handles a script holds | Dead entities are dropped from the host's handle cache when it reaches 1,024 (then twice what is left) | Script host | none (memory stays bounded for games that spawn and destroy all day) | `tools/src/scripts-host.test.ts` (18,000 spawns, under 2,048 cached) |

## What is not enforced

These are the honest gaps. None is hidden by a passing test.

1. **The Worker's JavaScript heap cannot be capped.** A script can allocate
   memory until the 1.5 s watchdog ends it, or until the browser or the
   operating system does. The core's own memory is capped at 256 MiB and its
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
14. **Scripts still run unsandboxed in Node in a few places.** `pnpm replay:wasm`,
    the unit tests and the compiler load a project's compiled scripts into the
    Node process, without the lockdown or a policy. They are for projects the
    person trusts. Phase 4 closed this for the command API: `runtime.*`,
    `replay.play` and `test.run` run games in headless Chrome by default (see
    the Phase 4 part below); the in-process path survives as the opt-in "trusted
    runner" and is never offered to a session that comes through the relay.
15. **Three allowances in the shell page.** Its policy has `style-src
    'unsafe-inline'` (the page's own inline styles; no script is inline) and
    `'wasm-unsafe-eval'` (the editor runs the core), and the Permissions-Policy is a deny-list, so a feature that browsers add later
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

`pnpm adversarial` (also a step of `pnpm verify`) builds two runtimes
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
| Edit game (Phase 5) | The game the editor plays: who may hand one to the runtime page, what the service worker serves and with which headers, what a script can reach of it (see "Phase 5" below) |

Run only a part with `ADV_ONLY=crash,reload pnpm adversarial` (parts: `scripts`,
`page`, `headers`, `reload`, `frozen`, `edit`, `crash`). The full run took 1 min 52 s
on the 4-core container used for the report.

`compileScripts(..., { unchecked: true })` exists so that the suite can compile
scripts that the compiler would refuse (forbidden globals, imports of other
origins). It is a test hook; no shipped build path uses it.

# Phase 4: agents, the command layer, the relay and the headless runner

Phase 4 lets an AI agent (or any program) change, run and test a project through
commands. An agent is treated as **a source of untrusted instructions and of
untrusted code**: it may be wrong, may have been misled by text it read, and writes
the scripts that the sandbox then runs. The designs are
[ADR 0009](adr/0009-one-command-layer-over-a-revisioned-project-document.md),
[ADR 0010](adr/0010-sandboxed-headless-runner-in-chrome.md) and
[ADR 0011](adr/0011-relay-pairing-and-mcp-server.md); the requirements are sections 19 to 22
of the master prompt. How to use it is in [`headless.md`](headless.md). Every
"tested" below names a test file; `pnpm test` runs them and `pnpm exit-scenario` runs the
whole path with real processes. All runs were on `127.0.0.1` in one Linux container.

## What is protected from what

| Asset | Threat | Protection |
|---|---|---|
| The project folder (the person's files) | An agent that deletes or overwrites more than the person meant; a path trick that reaches outside the folder | Scopes; a person approves a save that would overwrite what changed on disk, delete files or lose content (see A3), discarding unsaved work and deleting a scene; every path built from a checked name (Windows device names refused), links neither followed nor written through, every file written to a temporary name and then renamed (a full disk stops the save before any file is replaced); every change validated and, in memory, undoable (a save to disk is not) |
| The person's machine and network | Scripts the agent wrote | The sandbox runner: Phase 3 layers inside headless Chrome with a throwaway profile, a capped JavaScript heap plus a memory watchdog (A9) and the network cut off; the trusted runner needs `--allow-trusted` on a command the person runs on their own project and is never offered through the relay (`retro32 relay`, `host` and `mcp` refuse the flag) |
| The person's decision | Text that makes an approval look harmless or forges a second prompt | The host builds the request text from its own data, replaces control, format (bidirectional marks, zero-width characters, soft hyphens, tag characters), separator, private-use and unassigned characters and a list of blank-looking letters with spaces, and shows who asked and the call itself; an agent cannot answer for the person |
| A session | Someone who sees or guesses a pairing code | 40-bit code, 5 minutes, single use, one valid code per host, attempt limits that apply before the code is looked at; a session is bound to its connection; revocation |
| The host | An agent or a client that asks for too much, too fast or too large | Rate, size, in-flight and session limits; time budgets for runs |
| What happened | An agent that denies, or a person who wants to know | Audit logs at the relay and at the host: method, scope, outcome, revisions, timing and a hash of the parameters, never content |

## The layers

| # | Layer | What it enforces | Where | Tested |
|---|---|---|---|---|
| A1 | Pairing | Code of 8 characters from an alphabet without look-alikes (40 bits), valid 5 minutes, used once; a new code replaces the one before it; 5 wrong codes a minute per address and 30 in all stop answers before the code is looked at | `relay/src/pairing.ts`, `server.ts` | `relay.test.ts`: "a code works once", "a new code replaces the one before it", "a code expires", "wrong codes are limited per address; a blocked address learns nothing even from a right code", "pairing codes: 40 random bits ..." |
| A2 | Scopes, three times | `read`, `edit`, `run`, `export`. The host gives a session at most the scopes it was started with. The MCP server lists only the tools the session may call; the relay refuses a call outside the scopes (and unknown methods, and a `commands.batch` that holds a command outside them) from a table generated from the catalog; the host's dispatcher checks again | `commands/src/dispatcher.ts`, `relay/src/scopes.ts`, `relay/src/mcp/server.ts` | `relay.test.ts` "scopes are enforced by the relay before the host sees a request", "a batch is checked command by command"; `relay-cli.test.ts` "the scopes a person chooses at the host are what the agent gets, in the tool list and when it calls anyway", "the relay passes only what the host knows: its table of commands equals the host catalog"; exit scenario `[scopes]` rows |
| A3 | Approvals | `CONFIRMATION_REQUIRED` for `project.save` when the folder holds a project this session has not read or that changed since, when files would be deleted, or when content would be lost (entities, scenes, assets or prefabs the folder has and the project does not; a file that becomes less than half its size), for discarding unsaved work, and for deleting a scene; one request says a part of every reason, what is lost first, and how much it leaves out when it is longer than 800 characters; it is single use, bound to method, parameters, revision, session and the whole text, also the part that was not shown, and expires; a denied request stays denied; at most 3 requests wait per session and a fourth is denied at once; approval is a host object, not a command; with no console every approval is denied at once with a note that says so | `commands/src/confirmations.ts`, `tools/src/headless/approvals.ts` | `dispatcher.test.ts` (binding, single use, expiry, denial); `relay-cli.test.ts` "an agent works on a project through the MCP server, the relay and the host console, and a person approves what needs approval", "with the console closed nobody can approve, and --yes approves everything and says so", "what a person is asked to approve cannot be forged by the agent"; exit scenario `[3d]` approval rows |
| A3b | Work of others | `history.undo` takes back only the changes of whoever asks; a change on a place where somebody else has worked since is refused with their name; an agent that would end the undo of the person by opening the project again has to ask ([ADR 0035](adr/0035-everybody-undoes-their-own-changes.md)) | `commands/src/history.ts`, `transpose.ts` | `dispatcher.test.ts` "an agent cannot take back the person's work, nor end their redo" and the three tests after it; `editor/src/authors.test.ts` |
| A4 | Limits | 4 MiB a frame; 20 requests a second (burst 40) and 16 in flight per session; 660 s per request; 4 sessions per host, 64 hosts (4 per address), 256 connections (16 per address), counted from the moment the socket is accepted, so a client that never finishes the WebSocket handshake or never says hello is dropped after 10 s; sessions end after 120 minutes or 30 idle minutes; results at most 1,000,000 characters; 200 commands in a batch (run in slices of 20 ms, so the host stays responsive); audit lines for refused connections and blocked pairing attempts are sampled to one every 10 s with a count of what was left out | `relay/src/server.ts`, `commands/src/dispatcher.ts` | `relay.test.ts` rate, size, expiry, idle, sessions per host, timeout, hello; `dispatcher.test.ts` |
| A5 | Revocation and lifetime | The person ends a session (`revoke <id>`, which can be typed while a request is showing): the session's waiting approvals are cancelled, its queued calls are refused when their turn comes and a running batch stops after the command it is in; or the person leaves; the relay forgets everything when the last one leaves; nothing is written to disk by the relay except an audit log if asked | `tools/src/headless/relay-cli.ts` | `relay.test.ts` "the host revokes a session", "when the host leaves, its sessions end", "the relay keeps nothing between sessions" |
| A6 | Audit | One record per call, refusal, pairing event and turn-away, with hashed parameters | `relay/src/server.ts`, `commands/src/dispatcher.ts` | `relay.test.ts` "the audit log has calls, results and sessions, and never what the parameters said"; `relay-cli.test.ts` "the audit logs record mutations by hash, never what was written"; exit scenario: no script text in either log |
| A7 | Transport hygiene | The relay binds to loopback unless told otherwise and warns when it does not; `ws://` only to loopback (otherwise `wss://` or `--allow-insecure`); browser origins refused unless allow-listed; strict frame parsers (unknown keys, wrong types and oversize are errors) | `relay/src/protocol.ts`, `server.ts`, `relay-cli.ts` | `relay.test.ts` "a connection from a browser page is refused unless its origin is allowed", "malformed frames are refused ..."; `relay-cli.test.ts` "a relay on another machine needs wss:// or an explicit decision", "the relay refuses to run where it cannot be reached ..." |
| A8 | Disk confinement | One folder; paths from checked names (no `..`, no Windows device names); links neither followed nor written through; a file's size is checked before it is read and it must be valid UTF-8; every file is written to a temporary name first and renamed after all of them were written, `project.json` last; a save of several files is written down before it is made and finished by whoever opens the project next, so a crash leaves the old project or the new one; only files that the store itself has read or written are removed; size limits for the project, its parts, texts and pictures | `commands/src/folder-store.ts`, `tools/src/headless/disk-folder.ts`, `commands/src/document.ts` | `commands/src/folder-store.test.ts` (every save cut off before every write; files of somebody else stay), `tools/src/commands.test.ts` (a symbolic link in place of `scripts/` is refused and nothing is written outside the folder; path parameters such as `../evil.ts` are refused), `commands/src/document.test.ts` (file kinds, names and limits) |
| A9 | Sandbox runner | Headless Chrome, the Phase 3 Worker, lockdown and policies, a throwaway profile (removed on close, on Ctrl-C and on `kill`), a capped JavaScript heap and a memory watchdog that reads the Worker's heap and ArrayBuffer memory four times a second and ends the game over 512 MB, background network off, a dead proxy with only the runner's own loopback port on the bypass list; one browser context per run; a game whose files are over 16 MB is refused before Chrome starts | `tools/src/headless/sandbox-runner.ts`, `runner-server.ts` | `pnpm runner:check` ("hostile" and "network" groups: the hostile scripts of the Phase 3 suite and a canary server that must see no request, also from a page with no policy at all; the buffer-bomb rows for the watchdog; the "signals" group: SIGTERM and SIGINT with a game running leave no Chrome and no profile folder) |
| A10 | Trusted runner gate | In-process runs need `--allow-trusted` on `serve`, `call`, `check` or `test` (commands a person runs on their own project) and the call asking for the trusted runner; `retro32 relay`, `host` and `mcp` refuse the flag, and a relay session never gets it | `tools/src/headless/host.ts` | `relay-cli.test.ts` "the host never lets a relay session run games unprotected" |

## What is not enforced

These are the gaps. None is hidden by a passing test.

1. **The relay is a trusted component.** It sees every request, answer, screenshot and
   pairing code, and could change them. There is no end-to-end encryption between host and
   agent, and `ws://` is plain text (accepted only for loopback). Run the relay on the
   person's own machine, or behind TLS on a server they control. What a person is asked to
   approve is built by the host from the call it received, so a relay that changed a call
   would show the person the changed call, not hide it; but a relay that is also the network
   could still read everything. Backlog: end-to-end encrypted sessions and resume tokens.
2. **A pairing code is guessable in principle.** 40 bits, 5 minutes, one valid code per
   host, 5 wrong tries a minute per address and 30 in all: at that rate a code lives for
   about 150 guesses of 2^40 (about one in seven billion for a single code). The limit is
   per connection address; behind a proxy that gives every client the same address, all of them
   share one allowance of 5 wrong codes a minute, so one client's wrong tries can block the others
   for a minute. The 30 in all is also a way to keep everybody from pairing: a client with six or
   more addresses that sends wrong codes can stop all pairing for as long as it keeps doing so (it gets
   no access by it; the person sees the blocked attempts in the audit log). That is accepted for
   a relay on a person's own machine. A distributed guesser was not tried.
3. **Approval fatigue and shoulder surfing.** Anyone who can type at the host terminal can
   approve. A person who is asked many times may approve without reading. A session can have 3 requests
   waiting; a fourth is denied at once and never shown, and the console shows one request at a time
   with the number of others waiting (at most 8 in all). Type `revoke <id>` to end a session that asks
   for what it should not: it works while a request is showing. The prompt shows the request id and the
   call, and `y <id>` names the request being approved; a person who types a bare `y` at the moment a
   different request replaces the one they were reading approves the new one. `--yes` removes the person
   from the loop; it is for a person's own CI.
4. **An approval's text is the command's own summary.** It is sanitised, and names the
   file or scene, but it is not a diff: a person approving "delete 1 file" trusts that the
   file name tells them enough.
5. **`read` is not harmless.** A read session can read the whole project (scripts, assets, replays),
   screenshots and logs. A project must not contain secrets. Hashes in the audit logs identify
   parameters for correlation; they do not hide a short or guessable value.
6. **The audit logs are plain files** that the process owner can edit; they are not
   tamper-evident, and the relay and the host keep separate logs.
7. **Runs cost the machine.** A session may run tests as fast as the rate limit allows; a call is
   bounded by `maxMs`, and the game's memory by the heap cap and the watchdog, but there is no per-session
   budget of CPU time. The watchdog looks four times a second: a script that allocates a burst of
   buffers inside one step can go over the limit for a moment (a script that adds 64 MB buffers on every
   step was stopped at 833 MB with the limit at 512 MB), and Chrome's other processes use memory too
   (about 1.5 GB resident at the peak of that probe).
8. **Chrome's own sandbox is off in the development container** (it runs as root), so the runner was
   exercised with `--no-sandbox` only. On a machine where Chrome's sandbox can be on, there is one more
   layer; that was not run. The gaps of Phase 3 (a script's heap cannot be capped from inside, one
   callback cannot be interrupted, scripts and host share a realm) apply to the sandbox runner too.
9. **The trusted runner is not a sandbox.** It exists for a person's own projects.
10. **Anyone who can reach the relay can register as a host.** There is no password on the host
    side of the relay: a host is whoever connects first and says hello. A stranger who registers as a
    host gets no access to anybody's project (a session exists only after the person who started
    the host reads out a pairing code), but 64 hosts, 4 per address, fill the relay's host slots and
    keep real hosts out. Keep the relay on loopback, or behind something that knows who may connect.
    Backlog: host authentication.
11. **While a game runs the host listens on `127.0.0.1` on a random port.** The sandbox runner serves the
    runner page and the game's files there, to the Chrome the host started. Any program on the same machine
    that finds the port can fetch the page and, with the random run id in the path, the game's files; the
    port is not reachable from another machine, and it goes away when the game ends. (An earlier version of
    `headless.md` said the host "binds to nothing".)
12. **Not verified:** terminal approval on Windows (the code asks `\\.\CONIN$`; it was not run) and writing
    files whose names Windows reserves (the names are refused by a rule that is unit tested as text); any
    browser but Chrome 158; a relay reached over a network; the 660 s request timeout and the 30 and 120 minute
    session limits (unit tests with a fake clock only); 256 simultaneous connections (the per-address
    and the 64-hosts limits were run, not the total); any MCP client but a scripted one and the official
    TypeScript SDK client; a language-model agent; real devices.

# Phase 5: the editor, and the game it plays

The editor is a page on the shell origin. It holds what is worth protecting: the person's projects, in the
origin's private file system or IndexedDB. A game's scripts are code somebody wrote (the person, a project
they opened, an agent), so a game never runs there. The designs are
[ADR 0012](adr/0012-editor-ui-preact.md), [ADR 0013](adr/0013-editor-play-through-a-service-worker-on-the-runtime-origin.md)
and [ADR 0014](adr/0014-editor-scripts-compile-in-a-worker.md); the fixes after the phase's independent review are in
[ADR 0021](adr/0021-editor-review-fixes.md). What is here is what exists and was run; every check named below is an
automated one in headless Chrome 158 or Node, not a person's.

## What is protected from what

| Asset | Threat | Protection |
|---|---|---|
| The person's projects in the editor's storage | The scripts of the project being played | The game runs on the runtime origin, a different site (the shell refuses a runtime on its own host). The editor sends a copy of the one project being played, with its scripts already compiled in the page; the runtime origin never sees the storage, and the storage is on an origin the game cannot reach (the Phase 3 rows "the shell's storage and cookies are not visible to the frame"). |
| The runtime origin's one stored game | Another window, or a script, writing or reading it | The cache `retro32-edit-game` is written only by the runtime page, on a `putGame` message from its parent window on the shell's origin whose shape and sizes were checked (`edit-` and a name for the id, plain script ids, at most 16 MiB of project text, 256 KiB and 1 MiB of compiled script, 8 MiB of source maps, no script twice). The Worker that runs scripts has no `caches` and no `navigator` after the lockdown and no network under its policy. |
| The editor page, and with it every project in the storage | A message from the game's frame, or from any other window | The editor takes a message only when it comes from the game frame's own window **and** from the runtime origin (`fromTheGame`, one function with its own tests); anything else leaves no trace. The frame is removed when it sends more than 600 messages in a second or more than 20 that are refused. The frame's sandbox is `allow-scripts allow-same-origin` and nothing more, except `allow-pointer-lock` for a game that looks around with the mouse. An independent review ran eleven attacks from a hostile game page (reading or navigating the editor, a popup, forms, a nested frame, every subresource channel, a service worker of its own) at a server that logs requests; none reached it. |
| The person's projects in the editor's storage | A ZIP file or a project from outside, made to take paths, memory, time or the page down | The reader treats a ZIP file as hostile ([ADR 0018](adr/0018-editor-zip-import-export.md)): names, counts, sizes and growth, overlapping entries, a second archive hidden in the comment, checksums, links, encryption. What is inside is held to the engine's own limits (16 MiB, 2,100,000 values, 256 scenes, 10,000 entities in a scene, 1,024 assets, 64 prefabs) **before the first write**, ordered and checked without recursion, so a chain of 10,000 entities opens in about a second; a project that would open with problems is not imported and leaves nothing in storage. If drawing fails anyway, an error screen keeps the project in storage and offers a way back. |
| The page, the game page and the headless runner | A picture file made to crash or fill them | One reader for all of them, written for hostile files ([ADR 0023](adr/0023-own-pictures.md)): the size is checked before anything is allocated, the packed data may unpack to exactly what that size says, every chunk's checksum is checked, and whatever is not a sound picture ends in one kind of error. The pixels of all pictures of a project are counted before any is unpacked (67.1 million at most, [ADR 0067](adr/0067-room-for-the-pictures-of-a-long-game.md)). The browser's decoder is used only for a file the person chose in another format, and only its pixels are kept. |
| What a picture file says about the person | Names, dates and places inside a photograph going out with the game | Bringing a picture in keeps the picture and drops every other chunk. A PNG file that was already in an imported ZIP file or a project folder is not changed. |
| The Worker's policy | The service worker being a way around it | `/sw.js` answers only `GET` and `HEAD` for `/game/edit-<name>/project.json`, `scripts/<id>.js` and `.js.map` and `assets/<name>.png`, from the cache and never from the network; a path that is not exactly that is a 400, a file that is not stored a 404; it gives no answer for anything else. Its answers carry the headers of a file under `/game/` with the Worker's strict policy, and `/sw.js` itself is served with that policy (no network, nothing to import). The Worker's policy, the allow-list and the lockdown did not change. |

## The layers

| # | Layer | What it enforces | Where | Tested |
|---|---|---|---|---|
| E1 | `putGame` | Shape and limits of the message (`toRuntime`), then sizes in bytes and one script per id; sender window and origin as for every message the page takes; a refused game changes nothing, an accepted one replaces the stored game completely | `scripting/src/messages.ts`, `demo/src/edit-store.ts`, `demo/src/run.ts` | `messages.test.ts` "putGame accepts only an edit game id, ..."; `edit-game.test.ts` "a game the editor hands over is checked ..."; `pnpm adversarial` rows "only the shell's window can hand over a game" and "a game with a wrong id, ... is not stored" (the first was seen to fail with the sender check taken out) |
| E2 | The service worker | Paths, methods, never the network, headers, nothing for other requests | `demo/src/edit-game.ts`, `demo/src/sw.ts`, `scripting/src/policy.ts` | `edit-game.test.ts` (36 spellings of paths that name no file, answers, methods); `pnpm adversarial` rows "what the service worker serves carries the headers ...", "the service worker refuses what is not a stored file, and none of it reaches the server" |
| E3 | What a script can reach | Nothing of the cache, the service worker or the stored files, with the service worker active and a game stored | the Phase 3 lockdown and policy, unchanged | `pnpm adversarial` row "a hostile script cannot reach the stored game's cache, its service worker or its files" (9 attempts) |
| E4 | The editor's gate for the frame's messages | The sender's window is the frame's own **and** its origin is the runtime origin; a missing window matches nothing; a flood or many refused messages removes the frame | `editor/src/play-model.ts` (`fromTheGame`), `editor/src/play-frame.ts` | `play-session.test.ts` (the gate); `pnpm editor:check --only play`, a row that sends hand-made messages with each condition wrong (none leaves a trace) and one with both right (it does); `pnpm editor:mutants` copies `frame-origin-unchecked` and `frame-source-unchecked` each fail that row |
| E5 | The ZIP reader and the project's limits | Everything listed in the row above | `editor/src/zip.ts`, `editor/src/project-zip.ts`, the project schema and the command layer (`commands/src/`) | `zip.test.ts`, `project-zip.test.ts`; `pnpm editor:check --only zip`: 20 hostile files, each refused with its own sentence and nothing left in storage; copies `zip-crc-unchecked` and `zip-overlap-unchecked` each fail their row |
| E6 | Saving a project that was removed | `project.save` asks the person before it puts back a project that is no longer in storage (a tab that deleted it, a cleared site); a question that no longer fits the project is withdrawn | `commands/src/defs/project.ts`, `editor/src/host.ts` | `host.test.ts`; `pnpm editor:check --only storage` (two tabs, 5 rows) |
| E7 | Saving what the person deleted | The editor saves by itself. What was deleted by the person in this window (and undone, erased or cut) is saved without a question; when any other session took something away since the last save, or the storage holds something this window has not seen, the question comes as in A3. Hosts for agents (`retro32 host`, `mcp`) never skip it ([ADR 0025](adr/0025-own-deletions-are-saved.md)) | `commands/src/defs/project.ts` (`ownChangesOnly`), `editor/src/host.ts` (`foreign`) | `host.test.ts`; `pnpm editor:check --only sweep`, `assets`, `tiles` |

## What is not enforced

1. **A script can import a compiled script of the stored game.** `import('/game/edit-<name>/scripts/<id>.js')`
   is under `/game/`, which the Worker's policy allows. It is code of the person's own project, it runs in the same
   locked-down Worker, and nothing it gets can leave (no network, no storage). The row says so and reports it as
   allowed. The project file and the source maps cannot be imported (they are not JavaScript).
2. **Playing from the editor needs service workers** and Cache storage for the runtime page when it sits in a frame of
   another site. A browser or a mode that refuses them cannot play from the editor; the editor says so. Only Chrome 158 was
   tried, with `localhost` and `127.0.0.1`, which count as secure contexts; a deployed runtime origin has to be HTTPS.
3. **The stored game lives until replaced.** The runtime origin keeps the last edited game in its cache after the editor
   closes. It holds the compiled scripts and the project file of a game the person was editing, on an origin that holds
   nothing else of theirs and that only that game's frame can read. Clearing the site's data removes it.
4. **Two tabs on one project are not a supported way to work.** The question "overwrite changes made in this browser's
   storage since this project was opened or last saved" is about the words of the question and this tab's project, not about
   what another tab stored in the meantime; if the other tab saves again before the answer, "Save anyway" overwrites that too
   (review L4). A lock between tabs is the proper fix and has not been built.
5. **A valid but slow TypeScript check holds up every command while it runs.** `script.write` returns the compiler's
   problems, so it waits for the check, and commands run one at a time. A script that is valid and costly to check (a mapped
   type of 5,000 keys, 183 KiB) took 12 s to check and 10 s for a rename to show; the bar says *Saving…* meanwhile and the 90 s
   limit ends a check that never finishes. Not measured on a phone (review M5).
6. **The tree draws every row.** A scene of 10,000 entities (the most the engine loads, now enforced at the door) opens, but
   the editor has no virtualisation. The reviewer drew 20,000 flat entities (more than the engine accepts) in about 2.5 s
   with 80,000 page elements; the author measured the editor's drawing only up to 83 entities.
7. **The frame can make Chrome open a connection that sends no request.** When a hostile game page navigates its frame to
   another address (a nested frame, `location.href`, a meta refresh) the editor's policy blocks the navigation, yet in 3 of
   the reviewer's 11 runs Chrome opened one TCP connection to that address and sent nothing. It tells that host that an
   address looked at it, not what the page held. `<link rel=preconnect>` and `dns-prefetch` are not covered by the policy at
   all; they made no connection in headless Chrome, which says nothing about a desktop browser (read, not shown).
8. **The rule that keeps the game's address off the editor's host compares host names only** (`runtimeOriginFrom`): two
   subdomains of one registrable domain are one site, as in item 9 of the Phase 3 list above. The message the editor
   shows when the hosts are equal now says that another port is not enough.

