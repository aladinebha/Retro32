# Independent review of the Phase 3 security boundary

**Who reviewed.** A separate Claude agent, started with no memory of how the
boundary was built. It had the repository read-only, the master prompt's
security requirements (section 18) and one instruction: find a way past the
sandbox, and prove it. It wrote its probes in a scratch directory outside the
repository and changed nothing in it. This is a second pair of eyes from the
same family of models, **not a human security audit and not a professional
penetration test**; it found real problems, which is the reason to keep it, and
it can have missed others.

**Scope.** `scripting/`, `demo/src/run.ts`, `demo/src/play.ts`,
`tools/src/site.ts`, `tools/src/serve.ts` (its file server has since moved to
`static-server.ts`), `tools/src/runtime-build.ts`, the
compiler, and the claims in `docs/security-model.md`.

**Result.** No high-severity finding was confirmed (no way for a script to reach
the shell, the network or the person's files). Six medium findings, a list of
low ones, and a list of things it checked and found sound. Every finding below
has a disposition and, where the code changed, a test. I re-ran the one finding
that claimed a bypass (M1) before fixing it: it was real.

## Findings

| # | Finding | Severity | Disposition | Evidence |
|---|---|---|---|---|
| M1 | `/game/..%2fworker.js` (and `..%2frun.js`, `%2e%2e%2f`, nested `..%2f..%2f`) returned the Worker or page file with the Worker's policy: the server decoded and normalised the path after choosing the policy, and a browser matches `/game/` on the URL as written. A script could import files that are not under `/game/`. Impact was low (public build files), but it broke the claim "scripts only from `/game/`". | Medium | **Fixed** (`4e57bfe`). Paths with an encoded slash or backslash, `.`/`..` or empty segments, NUL or a bad escape get 400; the policy is chosen from the clean path, in lower case. A deployed server must do the same (security model, deployment requirements). | `tools/src/site.test.ts` (3 tests); adversarial: "no file outside /game/ has a second name below it" (7 spellings), probes `import_traversal_worker` and `import_traversal_deep`; the old dev-server test now expects 400 |
| M2 | Two channels the lockdown does not close: `import()` of any `/game/<id>/scripts/*.js` (the policy allows it; compiler ban 1006 is advice) and promise reactions, which run after a whole frame's steps, a count that follows the wall clock. A hostile or hand-compiled script can use them to make a run depend on timing. | Medium | **Fixed at compile time, documented at run time.** The compiler now refuses `Promise` and every async function (`63a04da`). The Worker keeps promises (its own code needs them), so a hand-compiled script can still use them; the API refuses calls outside a callback, so a reaction cannot change the world. Security model item 10 and the scripting guide say so. Not enforced at run time. | `tools/src/script-compiler.test.ts` ("no function can be async"); `scripts-host.test.ts` still checks the host's run-time refusal of a returned promise with an unchecked compile |
| M3 | Intrinsics no global names stayed mutable: the array, map, set, string, `matchAll` and generator iterator prototypes (the host loops with all of them; the probe replaced `ArrayIteratorPrototype.next`), and the host's own classes (`ScriptApiError`, `ScriptLimitError`, `ScriptFailure`, entities, accessors), whose `Symbol.hasInstance` a script could replace. | Medium | **Fixed** (`9cb137a`). The lockdown freezes one live iterator of each kind and takes `freezeAlso`, which the Worker fills with the classes the host made. | `lockdown.test.ts` (iterators; host classes frozen, and the same attacks succeed in a context where `freezeAlso` was left out, so the test shows something); adversarial: 27 tamper attempts (was 12), incl. the host's `instanceof`, and `for...of` still works after them |
| M4 | The shell did work sized by the frame: it redrew on every message (up to 600 a second) with status text of up to 64 KiB, accepted an unrequested 200 KB dump, and echoed refused key names of any length. | Medium | **Fixed** (`eb3c785`, `3277a26`). The shell draws at most ten times a second, accepts a dump only after asking, cuts echoed errors to 200 characters; the status text is capped at 4,096 characters. A hostile frame still costs up to 600 checked messages a second until it is cut off (security model item 16). | Message tests; adversarial rows for flooding and malformed messages still pass |
| M5 | A game that failed to load left a live Worker (and its core): `WorkerPort.create` rejected on an error answer without ending it. | Medium | **Fixed** (`3277a26`). | `worker-port.test.ts` "a game that fails to load leaves no Worker behind" (error answer, wrong answer, silent Worker, unsendable message) |
| M6 | The first game was opened outside the command queue, so a game chosen by the shell while it loaded could open a second Worker. | Medium | **Fixed** (`eb3c785`). The first load goes through the queue; a session another path opened meanwhile is closed at assignment; a failure with no session left says the Worker was ended. | Adversarial rows for restart and choosing another game; golden interactive checks |
| L1 | The 128 MiB WebAssembly memory cap was not verified by the build; the security model cited "Phase 2 build checks" that did not exist. | Low | **Fixed** (`0696bcd`). `build:wasm` reads the memory section and fails unless the maximum is at most 2,048 pages. | `tools/src/wasm-memory.test.ts`; the build prints "17 pages growing to at most 2048" |
| L2 | `list()` checked items with `map`, which skips the holes of a sparse array. | Low | **Fixed** (`3277a26`). | `messages.test.ts` "an array with holes is not a list of checked items" |
| L3 | The page buffers a file before checking its size, and parses a source map before the total check. | Low | **Documented**, backlog (security model item 16). The files are the project's own build output. | |
| L4 | Log lines that ride on a frame answer bypass the page's 200 a second limit (the host enforces it; the page forwards at most 100 per batch). | Low | **Documented** (wording in `limits.ts` and the security model corrected); backlog to apply the page's limit too. | |
| L5 | The host's entity-handle cache was never trimmed. | Low | **Fixed** (`9cb137a`). | `scripts-host.test.ts` (18,000 spawns, under 2,048 cached) |
| L6 | The shell compared whole origins; another port on the same host is the same site and shares a process. | Low | **Fixed** (`eb3c785`): the hosts must differ. Subdomains of one registrable domain cannot be told apart without the public suffix list: a deployment requirement. | Adversarial "the shell refuses to run a game from another port of its own host" (the old whole-origin check would not have caught it) |
| L7 | The shell's heartbeat started only after `loaded`, so a frame that died while starting was never noticed. | Low | **Fixed** (`eb3c785`): watched from mount, 20 s to load, 5 s of silence afterwards. | Adversarial "a runtime page that stops answering is reported by the shell, which keeps running" and the crash rows |
| L8 | `pnpm replay:wasm` and the tests run project scripts in Node with no lockdown. | Low | **Documented** (item 14), backlog: the Phase 4 headless runner must sandbox. | |
| L9 | The compiler read `a.source` before checking the path; the asset id was used in file names without a check. | Low | **Fixed** (`63a04da`). | `tools.test.ts`, `script-compiler.test.ts` |
| L10 | Hardening notes: a Permissions-Policy that is a deny-list; `style-src 'unsafe-inline'` in the shell; test hooks shipped in `run.js`; one runtime origin for all games. | Info | **Documented** (items 12, 13, 15), backlog. | |
| L11 | The core's `descendants_and_self` sorts on every teleport and destroy, so the 20,000-call cap does not bound CPU; only the watchdog does. | Info | **Documented** (item 11), backlog. | |
| L12 | `docs/scripting.md` named a test file that does not exist; the adversarial report was not in the repository. | Info | **Fixed** (this phase's report folder holds `adversarial-report.md`). | |

## What the reviewer checked and found sound

`Function`, `eval`, `Date`, `Math.random`, `postMessage` and `fetch` are
unreachable from a script; `__r32` and `console` are deep-frozen; the lockdown
fails closed; the test-only "no lockdown" switch is a build-time define that is
not in the shipped Worker (and the suite checks that); the Worker's policy rides
on `/worker.js`; script URLs come from regex-checked ids; the pages use no
`innerHTML` or `eval` sink; the validators use `hasOwn`, reject unknown keys and
`__proto__`; both page listeners check the sender's window and origin; the
runtime page's command queue is capped; the core has caps and no panicking
indexing; the core has zero WebAssembly imports.

## What this review does not show

It does not show that no other bypass exists. It was one pass by one reviewer
in one browser (Chrome for Testing 158 on Linux). The next step for anyone who
needs more than this is a human review and the same suite in Firefox and Safari
(see the backlog).
