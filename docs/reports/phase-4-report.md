# retro32: Phase 4 report (command API, headless testing and MCP)

- **Date:** 2026-12-20
- **Scope authorised:** Phase 4 (Command API, headless testing and MCP), master
  prompt section 29 and sections 19 to 22. You approved it on 2026-12-20 when you
  asked me to continue with the next phases, with the plan in
  [`docs/plans/phase-4-plan.md`](../plans/phase-4-plan.md). Phase 5 starts right
  after this report because you asked me to start the next phase once this one
  is finished (2026-12-20).
- **Repository:** local git repository `retro32`, branch `main`. Phase 4 is the 21
  commits `f446241..0d70bc0` (the 77 commits of Phases 0 to 3 end at `f446241`);
  later commits in the log belong to Phase 5 or correct these documents. As you
  decided, there is no remote and nothing was pushed.
- **Evidence folder:** [`phase-4/`](phase-4/) holds the log of the final
  `pnpm verify` run in a fresh clone, the golden, adversarial, runner and size
  reports, the output of the exit scenario, and the independent review (its
  complete original text and my answer to every finding). File paths in the text
  are relative to the repository root.

## Outcome

The exit criterion is met **for the tool surface, with a scripted client, in the
environment I could test**. A program plays the part of the agent. It talks to
`retro32 mcp`, which talks to `retro32 relay`, which talks to `retro32 host`, as
three separate processes, and it uses only the 62 tools those expose (61
commands and `relay.pair`). With them it builds a 2D game (**Star Catcher**) and a
3D game (**Crystal Rush**), plays each to a win by reading the game's state and
choosing inputs, saves a replay, writes and runs tests, breaks a script on
purpose, sees the tests fail and say where, undoes the change with `history.undo`,
and saves. Then `retro32 check` and `retro32 test` pass on the saved folders with
no relay and no editor, and fail (exit code 1) on a copy with the bug. The only
interruptions are the confirmations the master prompt asks for: the host console
shows a request and a person types `y` or `n`. In the scenario the person is the
script typing the key.

**What this does not show:** no language-model agent has done it. The scenario's
"agent" is a program with the commands written out, and its scripts are read from
`examples/`. The exit criterion talks about an *external agent*; what is verified
is that the tools are sufficient and that every step works through the real
processes. Trying it with an AI client is the first item under "Recommended next
step".

[A picture of the two games](phase-4/games.png) as they stand in `examples/`: each
at tick 0 and after its saved winning replay, taken with `runtime.screenshot` through
`retro32 serve` (headless Chrome, drawn in software). It shows that the games run and
that the replays win them; it does not show that they are good games. The art is the
built-in procedural art that Phase 3 already had.

Every automated check passes in a fresh clone (`pnpm install --frozen-lockfile`,
then `pnpm verify`, 5 min 38 s): 96 Rust tests, **421 TypeScript unit tests**
(205 in Phase 3), 86 golden and browser checks, 81 adversarial checks, **60 runner
checks against real Chrome**, 4 example projects whose tests and replays pass
under the sandboxed runner, and **62 of 62 exit-scenario checks**.

An independent review (a separate Claude agent, **not a human audit**) found **27
problems: 1 high, 4 medium, 13 low and 9 informational**. The high one was real and
mine: a session allowed to edit could replace every script and empty every scene,
save it to disk, and no person was asked, while three documents said such a save
asks. It is fixed (a save that loses content now asks, and names what it would
lose), and so are 19 more; 2 are fixed in part and 5 are documented. Every
finding, its fix and its test is in [`phase-4/review.md`](phase-4/review.md). The
review also found 21 sentences in the documents that were false or too strong;
all are corrected.

What is **not** verified: no language-model agent, no MCP client product (only a
scripted client and, once, the official TypeScript SDK client), terminal approval
on Windows, any browser other than Chrome 158, a relay reached over a network,
real devices. Chrome's own sandbox was off in the container (it runs as root).

## How to try it

With Rust, Node.js 22.18+, pnpm 10 and Chrome installed (details in
[`README.md`](../../README.md)):

```sh
pnpm install
pnpm build
pnpm retro32 describe                      # the 61 commands; `describe entity.create` shows one in full
pnpm retro32 test examples/crystal-rush    # run a project's tests and replays, no relay, no editor
pnpm exit-scenario                         # the whole story above (about 80 seconds)
pnpm verify                                # every check in this report (about 6 minutes)
```

To let an AI client work on a project **on your machine**, register this as a
stdio MCP server in its settings (I could not try it with a product; see §8):

```
node /path/to/retro32/tools/src/retro32.ts mcp /path/to/my-game --scopes read,edit,run
```

Approvals appear in the terminal that started it. To use a relay, so that one
console shows every approval, start `retro32 relay`, then `retro32 host --relay
ws://127.0.0.1:7600 /path/to/my-game` (it prints a pairing code), then `retro32
mcp --relay ws://127.0.0.1:7600 --code <code>` in the client. The guide is
[`docs/headless.md`](../headless.md); the command reference is
[`docs/commands.md`](../commands.md) (generated).

---

## 1. Summary of changes

**The game can be read while it runs.** A new `inspect` operation in the Rust core
(`inspect.rs`, 914 lines, 8 tests) returns entities, components with their values,
variables, status and events as JSON, with filters, paging and a byte budget. It
goes through the existing script request path, so the FFI is unchanged (32
exports, ABI 3). The Worker carries it as a validated message. The core grew by
16,261 B to 318,507 B.

**Games can run without a page: the sandboxed runner.** `tools/src/headless/`
starts headless Chrome with a throwaway profile, a capped JavaScript heap, a
memory watchdog and a proxy setting that leaves only the runner's own loopback
port reachable. It loads a runner page that starts the **same script Worker with
the same lockdown and policies as the play page**. The page reports through a
shape-checked channel. A trusted in-process runner exists for a person's own
projects and is off unless `--allow-trusted` is given on `serve`, `call`, `check`
or `test`; relay and MCP sessions never get it. Both runners give the same state
hash at every checkpoint of all four replays.

**One command layer.** `commands/` (no Node or browser API) holds the JSON-RPC
dispatcher, the project **document with revisions** (small operations that carry
their inverse, so one mechanism gives atomic batches, dry runs, rollback,
undo/redo and a command log), the approvals, an audit record per call, a rate
limit and a result cap. The 61 commands are defined once in `commands/src/defs/`;
`pnpm gen:commands` writes `protocol/commands/*.json` (one file each, with JSON
Schemas and examples), [`docs/commands.md`](../commands.md) and the table the relay
uses to check scopes, and tests fail if any of them drifts.

| Group | Commands |
|---|---|
| project (8) | `create`, `open`, `save`, `update`, `get`, `outline`, `validate`, `schema` |
| scene, entity, component (13) | `scene.create/update/delete/get/list`, `entity.create/update/delete/get/list`, `component.get/set/remove` |
| prefab, asset, script (15) | `prefab.set/delete/get/list`, `asset.add/update/remove/list/builtins`, `script.write/read/delete/list/validate/getApi` |
| history, batch, api (5) | `history.list/undo/redo`, `commands.batch`, `api.describe` |
| runtime (10) | `run`, `stop`, `step`, `status`, `state`, `logs`, `screenshot`, `snapshot`, `diff`, `assert` |
| replay, test (10) | `replay.save/list/get/delete/play`, `test.write/list/get/delete/run` |

**The command line and the host.** `retro32 describe | call | check | test | serve |
relay | host | mcp`. `check` and `test` are local CI: Node and Chrome, no relay.
The host owns the project folder through a **disk store** that builds every path
from a checked name, follows no symbolic links, checks a file's size before it
reads it, accepts only UTF-8, and writes through temporary files and renames.
Approvals are asked at the terminal.

**The relay and MCP server.** `relay/` (one dependency, `ws` 8.23.4, MIT): pairing
codes of 40 bits valid 5 minutes and used once, scopes (`read`, `edit`, `run`,
`export`) checked three times, rate, size, count and time limits, audit logs with
hashes and no content, and no project data kept. The MCP server speaks both
protocol eras over standard input and output; its tools are the commands the
session may call.

**The exit scenario** (`pnpm exit-scenario`) and its two games, saved by the
agent into `examples/star-catcher` and `examples/crystal-rush`, each with tests
and a replay.

**After the review** (7 fix commits): saves that would lose content ask a person;
at most 3 approval requests wait per session and the console shows them one at a
time while `revoke` keeps working; revoking stops the session's queued work and
a running batch; batches give the process a turn every 20 ms; a watchdog caps the
Worker's memory including `ArrayBuffer`s; the relay counts sockets from the moment
they are accepted and samples audit lines; Ctrl-C and `kill` close Chrome and
remove its profile folder; and the documents say what is true (see §7).

**Found by the fresh-clone check:** `pnpm verify` ran `pnpm test` before
`pnpm build`, and four tests start the sandboxed runner, whose files the build
writes. They passed in my working tree only because an earlier build had left
the files there, and failed in a clone. `verify` now builds first.

## 2. Why

- **One command layer under the editor, the tests and the agents** (ADR 0009), so
  that the editor of Phase 5 cannot grow its own way to change a project. A change
  is a list of small operations with inverses; the project is validated as a whole
  after every change and nothing changes if it would be invalid.
- **Chrome as the sandbox** (ADR 0010), not `worker_threads` or a second
  interpreter: Chrome is already required by `pnpm verify`, the Phase 3 lockdown
  and policies already run in it, and Node's own documentation says threads are not
  a security boundary. The runner page is served by the runner's own loopback
  server; Chrome gets a proxy nobody listens on, so even a page that got out of its
  policy could not reach the network or another local port.
- **A relay with pairing codes** (ADR 0011), because a browser page cannot listen
  for connections and a laptop cannot usually be reached from outside, so both
  ends connect out to a middle that keeps nothing. The relay is a **trusted
  component**; end-to-end encryption is in the backlog.
- **Ticks, never wall-clock time,** are the only unit of input and time, so a run
  is repeatable and a replay is a list of inputs plus the state hash every 60
  steps.
- **The approval rule is "what would be hard to get back"** (ADR 0009): discarding
  unsaved work, deleting a scene, and a save that overwrites what changed on disk,
  deletes files or loses content. A save that only adds or changes never asks.
  The review showed that the first version of this rule left out the commonest
  loss.
- **No MCP SDK, no vendor name** anywhere in `commands/`, `relay/` or the host.

## 3. Files and modules

| Path | What it is |
|---|---|
| `core/crates/engine/src/inspect.rs` | New: the read-only `inspect` operation (shape, filters, paging, byte budget, hostile requests) |
| `commands/` | New package `@retro32/commands` (26 source files, about 6,400 lines and 2,100 of tests): `document.ts` (revisions, operations, history), `dispatcher.ts`, `confirmations.ts`, `losses.ts`, `schema.ts` (own JSON Schema subset validator, tested against Ajv), `runtime.ts`, `conditions.ts`, `formats.ts`, `runner.ts` (the runner interface), `defs/` (the 61 commands) |
| `relay/` | New package `@retro32/relay` (about 2,300 lines of source and 1,100 of tests): `server.ts`, `pairing.ts`, `protocol.ts`, `scopes.ts`, `lines.ts`, `methods.generated.ts`, `mcp/` (server, stdio, relay link, instructions) |
| `tools/src/headless/` | New: `sandbox-runner.ts`, `runner-server.ts`, `trusted-runner.ts`, `host.ts`, `disk-store.ts`, `cli.ts`, `relay-cli.ts`, `approvals.ts`, `cleanup.ts`, `runner-check.ts` (60 rows against real Chrome), and tests |
| `tools/src/scenario/`, `tools/src/exit-scenario.ts` | New: the exit scenario (the agent, the two games, the report) |
| `tools/src/retro32.ts`, `gen-commands.ts`, `commands-docs.ts` | New: the command and the generator |
| `demo/runner.html`, `demo/src/runner.ts` | New: the page the sandboxed runner loads |
| `scripting/src/` | Changed: the `inspect` message, log lines with a tick, a bounded event log |
| `protocol/commands/` | New: 61 command files, `index.json`, `README.md`, `formats.md` (inputs, state view, conditions, replay and test files) |
| `examples/star-catcher`, `examples/crystal-rush` | New: the games the agent built, with scripts, tests and replays. `coin-run` and `gem-garden` gained tests and replays in the same form |
| `docs/` | New: `headless.md`, `commands.md` (generated), ADRs 0009 to 0011, `plans/phase-4-plan.md`, `reports/phase-4/`. Changed: `security-model.md`, `architecture.md`, `backlog.md`, `dependencies.md`, `roadmap.md`, `STATUS.md` |

## 4. Commands executed

| Command | Purpose |
|---|---|
| `pnpm verify` in a fresh clone (`git clone`, `pnpm install --frozen-lockfile`) | The local CI: `rust:check`, `lint`, `typecheck`, `build`, `test`, `validate:projects`, `replay:wasm`, `size`, `golden`, `adversarial`, `runner:check`, `examples:test`, `exit-scenario`. Passed on the third try (see "Found while testing") |
| `pnpm runner:check` | 60 rows against real Chrome; run alone several times during the fixes |
| `node tools/src/exit-scenario.ts --only 2d|3d`, and three full runs before the review | Determinism: both games saved byte for byte the same in three runs |
| `pnpm gen:commands` | Regenerate the reference after every change to a command |
| A probe for the memory watchdog (a script that allocates buffers), and a probe that ends `retro32 serve` with SIGTERM while a game runs, before and after the fix | The numbers in §6 and §7 |
| An independent review agent with the repository read-only | The review in [`phase-4/review.md`](phase-4/review.md) |

## 5. Build and test results

Run on 2026-12-20 in a Linux x64 container (4 cores, no GPU) with rustc 1.97.0,
Node 22.23.5, pnpm 10.28.0 and Chrome for Testing 158.0.8127.88, in a fresh clone
of commit `8f698cc`. Full log: [`phase-4/verify-output.txt`](phase-4/verify-output.txt).

| Check | Result | Evidence |
|---|---|---|
| `cargo fmt --check`, Clippy `-D warnings` | clean | verify-output.txt |
| Rust tests | 96 of 96 pass (engine 45 unit, 16 world, 5 hostile-input, 5 scripting, 3 parity; ffi 14; frame-packet 4; samples 4) | verify-output.txt |
| Biome lint and format | clean, 255 files | verify-output.txt |
| `tsc` strict | clean | verify-output.txt |
| Unit tests | **421 of 421 pass**: protocol 59, renderer 16, runtime 42, scripting 44, **commands 74, relay 53**, tools 133 | verify-output.txt |
| Project validation | 7 examples valid; each of 36 invalid fixtures rejected for its expected reason | verify-output.txt |
| Build | core WASM 318,507 B with 32 exports, 0 imports, memory 17 pages growing to at most 2,048; runner bundle `runner.js` 77,003 B | verify-output.txt |
| WASM replays in Node | 12 of 12 (4 Rust-rule replays, 4 script replays, 4 script-against-Rust world-hash comparisons over 2,026 steps) | verify-output.txt |
| Golden images and browser checks | 86 of 86 pass; no image was re-recorded | [`phase-4/golden-report.md`](phase-4/golden-report.md) |
| Adversarial tests | 81 of 81 pass (the Phase 3 suite, unchanged) | [`phase-4/adversarial-report.md`](phase-4/adversarial-report.md) |
| **Runner checks, real Chrome** | **60 of 60 rows pass**: equivalence of both runners on all four replays, reads, the hostile scripts of the Phase 3 suite as the command API runs them (and the next game starts afterwards), a canary server that must see no request, the runner's server, what is left after `close`, the memory-bomb rows, and SIGTERM and SIGINT with a game running | [`phase-4/runner-report.md`](phase-4/runner-report.md) |
| Examples under the sandboxed runner | 4 projects, 4 + 4 + 4 + 6 tests and replays pass | verify-output.txt |
| **Exit scenario** | **62 of 62 checks** in 76.9 s (2D game 24, 3D game 31, read-only session and raw relay client 7) | [`phase-4/exit-scenario-output.txt`](phase-4/exit-scenario-output.txt) |
| Fresh clone | pass, 5 min 38 s | verify-output.txt |

What the exit scenario checks, in one list: the agent sees the tools it needs;
creates a project; learns the script API and the component fields through the API;
builds the scene in **one batch** (45 commands, one revision); `ifRevision` refuses
a stale change; the project and scripts validate; `runtime.run` starts the game in
the sandbox; the agent **wins by playing** (432 ticks and 73 looks in the 2D game;
453 ticks and 95 looks in the 3D game); screenshots are real PNGs and change; a
replay is saved; tests are written and pass; **with a bug put into a script the
tests fail and say where**; `history.undo` heals it; the first save needs no
approval, **deleting a file asks a person, and so does a save that would lose an
entity** (the person says no and the file on disk is byte for byte unchanged);
the audit logs hold no script text (every script line of 30 characters or more
is searched for); `retro32 check` and `retro32 test` pass on the saved folder;
they fail on a copy with the bug; a read-only session is offered only reading
tools and the relay refuses edits, a batch that hides one and unknown methods.

Two things the scenario does **not** show, and says so: it is a script, not an
agent; and "a repeat run saves exactly the files kept in `examples/`" is a
repeatability check (the scripts it types are read from those folders), not a
comparison with an independent copy. The screenshot check does not judge what a
picture shows.

## 6. Measured sizes and performance

All on the container above; CPU times, not frame rates.

| Artefact | Raw | gzip -9 | Brotli -11 | Phase 3 (Brotli) |
|---|---:|---:|---:|---:|
| Core WASM | 318,507 B | 115.4 KiB | 96.6 KiB | 92.0 KiB |
| Runtime page bundle `run.js` | 94,605 B | 31.3 KiB | 28.0 KiB | 27.7 KiB |
| Script Worker `worker.js` | 50,271 B | 17.2 KiB | 15.3 KiB | 14.6 KiB |
| Shell page bundle `play.js` | 11,271 B | 4.6 KiB | 4.1 KiB | 3.9 KiB |
| **Games page total** | 512.9 KiB | 174.0 KiB | **148.3 KiB** | 142.4 KiB |

Targets: core WASM ≤ 500 KB Brotli (96.6 KiB) and runtime plus renderer JavaScript
≤ 180 KB Brotli (47.4 KiB for the three bundles). The headless runner's bundle
(77,003 B) and the relay are not part of what a game ships.

**Command latency** (the exit scenario, 389 calls whose answer counted; the relay's
rate limit turned away 253 more attempts, which the client waited out and
repeated): median **6.1 ms**, 95th percentile 44.5 ms, maximum 2,792 ms (a
`test.run`). Per command: `runtime.step` median 7.8 ms (159 calls), `runtime.state`
5.3 ms (170), `commands.batch` 12.9 ms (6; the batch that builds a scene took
about 550 ms), `project.save` 17.7 ms (8), `runtime.screenshot` 365 ms (4),
`runtime.run` 576 ms (2, including starting Chrome), `test.run` 1.9 s for the
five or six tests of a game.

**Memory watchdog.** A script that adds a 64 MB buffer on every step was stopped
at 833 MB against a 512 MB limit (the watchdog looks four times a second, so a
burst can overshoot), after 700 ms; the next game on the same Chrome ran. With a
600 MB limit it stopped at 641 MB in 526 ms; Chrome's resident memory peaked at
about 1.5 GB in that probe.

**Ctrl-C and `kill` with a game running:** before the fix the process ended after
3.5 s and left two folders in the temporary directory; after, 1.1 s and nothing.

**Not measured:** frame rate of anything, memory on a small device, a relay under
real network conditions, throughput with many sessions.

## 7. Security implications

An agent is treated as **a source of untrusted instructions and of untrusted
code**: it may be wrong, may have been misled by text it read, and writes the
scripts that the sandbox then runs. [`docs/security-model.md`](../security-model.md)
has the assets, the ten layers (A1 to A10, each with where it is enforced and which
test shows it), and the list of what is **not** enforced. The summary:

- **The person's files.** One folder; paths from checked names, no links followed
  or written through; a save that overwrites what changed behind the session's
  back, deletes files or loses content asks a person, and the request is one
  message that says all of it; a full disk stops a save before any file is replaced.
- **The person's decision.** The host writes the request text from its own data,
  replaces control, format, separator and invisible characters, shows who asked and
  the call itself, binds the approval to method, parameters, revision, session and
  the text the person saw, and a denied request stays denied. An agent cannot
  approve: approval is a host object, not a command. At most 3 requests wait per
  session.
- **The machine and network.** Scripts run in headless Chrome under the Phase 3
  layers, with the network cut off by a dead proxy (a canary server saw nothing,
  also from a page with no policy), a memory watchdog and a time budget per call.
  The unprotected runner is never reachable from a relay or MCP session.
- **The session.** 40-bit codes, 5 minutes, single use, five wrong tries a minute
  per address, scopes checked by the MCP server, the relay and the host, and
  revocation that cancels waiting requests, queued calls and running batches.
- **What happened.** Audit logs at the relay and the host with hashes of the
  parameters, never content; every script line of the two games was searched for
  in them and none was found.

What the review changed: see [`phase-4/review.md`](phase-4/review.md). In one
paragraph: the file-loss approval (H1), the approval flood and the unusable console
(M1), late revocation (M2), the memory cap that did not cap buffers (M3), and the
relay's unauthenticated denial-of-service surfaces (M4: sockets before the upgrade
are now counted, audit lines are sampled, four hosts per address; **two parts are
accepted and documented**: anyone who can reach a relay can register as a host and
use its slots, and a client with six or more addresses can use up the pairing
allowance and stop all pairing for as long as it keeps trying) were all real.

## 8. Known limitations and unverified items

**Not verified:**

- **A language-model agent.** Nothing here shows that a model, given only the
  tools and a brief, can build and verify a game. Only a scripted client and, once
  outside the repository, the official TypeScript MCP SDK client (v1.32.3: tool
  list, calls, errors) were used. No MCP client product was tried.
- **Terminal approval on Windows** (the code asks `\\.\CONIN$`); writing files
  whose names Windows reserves (the rule is unit tested as text).
- **Any browser other than Chrome 158**, any machine other than the Linux
  container, a relay reached over a network (all runs used `127.0.0.1`), and the
  660 s request timeout, the 30 and 120 minute session limits and 256 simultaneous
  connections (fake-clock unit tests, and per-address limits only).
- **Chrome's own sandbox** (off in the container, which runs as root).
- Real devices, real GPUs.

**Built differently from the master prompt's list (sections 19 to 22), or not built.**
Each is in [`backlog.md`](../backlog.md):

| Requirement | State |
|---|---|
| `project.export` and anything for the `export` scope | Phase 7 |
| `entity.duplicate`; `scene.snapshot` and `scene.diff` for authored scenes; `asset.import`, `asset.bake`, `asset.report`, `asset.validate`; `render.*` | not built (`asset.add` takes built-in sources only) |
| `runtime.pause`, a separate `runtime.reset`, `runtime.input.inject`, `runtime.errors`, `runtime.metrics`, `replay.record` | the game moves only on `runtime.step`; `runtime.run` again resets; inputs are parameters of `runtime.step`; failures and memory are in `runtime.status` and `runtime.step`; `replay.save` stores what `runtime.step` recorded |
| Assertions on frame time and memory | not built; the numbers are readable, not assertable |
| Screenshots at a chosen size, with tick and hash | not built (640 by 480; the result says the backend, not the tick or hash) |
| Hot reload of a changed script into a running game | not built for the command API (a change means `runtime.run` again; `runtime.status` says `stale`) |
| Replays check a hash every 60 steps and after the last | a deviation that is gone before the next hash is not seen (documented; a denser mode is in the backlog) |
| Real-time play for an agent | not built |

**Other limits.** Entity ids can be reused after a save and open (documented). A
`commands.batch` cannot hold commands that act outside the project. Tests run one
after the other. There is no per-session CPU budget. The audit logs are plain files
and not tamper-evident. The relay is a trusted component with no end-to-end
encryption.

## 9. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| No model has used the tools | The descriptions, the errors or the limits may not work for a real agent (the relay's rate limit turned the scripted client away on about 4 in 10 attempts; a model that paces itself would not notice, one that does not would waste time) | Try it with an AI client first thing in the next step; the backlog lists a paced client |
| The approval prompt is text in a terminal | A person who is asked often may approve without reading; a bare `y` at the moment a different request replaces the one on screen approves the new one | At most 3 waiting per session, the id and the call in the prompt, `y <id>`; the editor of Phase 5 should show a request as a card |
| The relay is trusted and unauthenticated on the host side | A stranger who can reach it can fill its host slots; one that can read the traffic sees everything | Loopback by default and a warning otherwise; host authentication and end-to-end encryption are in the backlog |
| The sandbox is one browser, one suite, one reviewer | A bypass in another engine, or one nobody tried | Same suites in other browsers and a human review before games from other people are run (backlog) |
| Memory watchdog polls four times a second | A burst can go well over the limit for a moment | Documented with the measured overshoot; a lower limit if a device needs it |
| Hashes are sampled in replays | A short deviation passes a replay | Tests with assertions are the stronger check; a denser mode is planned |
| `retro32 test` needs Chrome | A CI machine without Chrome cannot run it | Error says so (`RUNNER_UNAVAILABLE`); `--runner trusted --allow-trusted` for projects the person trusts |
| The wider the command layer, the more the editor depends on it | A bad shape here costs Phase 5 | The editor is planned to call it unchanged and to add `entity.duplicate` first |

## 10. Recommended next step

1. **Try it with an AI client** (`retro32 mcp <folder>`, or the relay) on one of the
   examples or on a new folder, and tell me what the agent could not do or
   misunderstood. This is the one thing the exit criterion needs that I could not
   do.
2. Read the review's answer ([`phase-4/review.md`](phase-4/review.md)) and the
   security model's "What is not enforced", and decide whether you want a human
   review of the agent surface before a relay is ever reachable from another
   machine.
3. **Phase 5 (visual editor)** starts now, as you asked: a short plan first
   ([`plans/phase-5-plan.md`](../plans/phase-5-plan.md)), then vertical slices. The
   editor will call this command layer for every change, so undo, agent calls and
   manual actions share one log. It needs `entity.duplicate` and a way to show an
   approval as a card; both are in the plan.

---

## Exit criteria

### Phase 4: Command API, headless testing and MCP

| Deliverable or criterion | Result | Evidence |
|---|---|---|
| Command schemas and API discovery | pass | 61 command files with schemas and examples in `protocol/commands/`; `api.describe`, `project.schema`, `script.getApi`; drift tests; every example validates against its own schema |
| Project, scene, entity, asset, script and runtime commands | pass for the 61 built; list of what is not built in §8 | `docs/commands.md`; exit scenario |
| Batch commands and revision handling | pass | one revision and one undo step per batch, 200 at most; `ifRevision` (`REVISION_CONFLICT`, race probe by the reviewer: one winner); 60 random edits undone exactly (`document.test.ts`) |
| Headless mode | pass | `retro32 check` and `retro32 test` need only Node and Chrome; `examples:test` runs four projects |
| State snapshots and diffs | pass for a running game; not built for authored scenes | `runtime.snapshot`, `runtime.diff`; `scene.snapshot`/`scene.diff` in the backlog |
| Deterministic stepping and input injection | pass | ticks only; `runtime.step` with `ticks` or `sequence`; both runners give equal hashes at every checkpoint of 4 replays; 3 runs of the scenario save identical bytes |
| Assertions and replay | pass, with the limits in §8 | `runtime.assert` (conditions with evidence), `replay.save`/`replay.play`, `test.write`/`test.run`; with the bug in a script the scenario's tests fail and say where |
| MCP relay and permissions | pass for a scripted client and the official SDK client | 62 tools, both protocol eras; scopes at the MCP server, the relay and the host; pairing, expiry, revocation, rate and size limits, audit; `relay.test.ts` (33), `mcp.test.ts` (11), `relay-cli.test.ts` (19) |
| Human confirmation for destructive actions | pass after the review | H1 and M1 fixed and tested (§7) |
| No project data in the relay; no AI-provider dependency | pass | the relay writes only an optional audit log; no vendor name in `commands/`, `relay/` or the host (grep) |
| Local CI without the editor and without the relay | pass | `retro32 check`, `retro32 test` |
| **Exit: an external agent can build and verify one small 2D game and one small 3D game without editor UI clicks, except for required destructive confirmations** | **pass for the tool surface with a scripted client; not verified with a language model** | exit scenario: 62 of 62 checks, both games built, played, tested, broken, healed and saved by calls alone; approvals typed by the script standing in for the person |
| Plan: `pnpm verify` green; WASM size against its budget | pass | §5, §6 |
| Plan: one new dependency at most, permissively licensed | pass | `ws` 8.23.4 (MIT), documented in `docs/dependencies.md` |
| Plan: fresh clone verifies | pass, after two fixes it found | §5; "Found while testing" |
| Real device, other browser, Windows, human security audit | not verified | §8 |

### Deviations from the plan

The plan is left as it was approved; these are the differences.

- The trusted runner's flag is `--allow-trusted`, not `--allow-trusted-runs`, and
  `retro32 relay`, `host` and `mcp` refuse it: relay and MCP sessions never get the
  trusted runner (stricter than the plan).
- Runtime command names differ from the plan's list (see §8): no `runtime.reset`,
  `input.inject`, `errors`, `metrics`; `replay.record` is `replay.save`; `state.get`
  is `runtime.state`.
- `api.describe` lists the implemented commands only and says that unlisted ones do
  not exist; the plan said it would also list planned ones.
- "Destructive" is defined by what asks (ADR 0009 item 6), not by "not undoable
  with `history.undo`"; the plan's definition would not have asked for a save to
  disk and would have asked for `scene.delete`, which is undoable.
- `tools/src/project-validate.ts` was not moved to `protocol/src/`: the commands
  take the validator as an interface, so nothing needed it moved.
- The "agent" in the exit scenario is scripted, as planned; the plan's independent
  review ran, and its answer is in `phase-4/`.

---

## Review findings

An independent review (a separate Claude agent, with the repository read-only;
**not a human audit**) found **1 high, 4 medium, 13 low and 9 informational**
problems. **20 are fixed** (19 in code with a test or a measured check), **2 in
part** (M4 and I5) and **5 documented** with a backlog item. The full table, with
the commit and the test for each, is in [`phase-4/review.md`](phase-4/review.md),
and the reviewer's complete report is [`phase-4/review-original.md`](phase-4/review-original.md).
The five that matter most:

| # | Finding | Fix | Evidence |
|---|---|---|---|
| H1 | `project.save` asked only for foreign or unread disk state and file removals, so an `edit` session could replace scripts and empty scenes and save with no prompt; three documents said otherwise | A save that would lose content (entities, scenes, assets, prefabs, or a file that shrinks to under half) asks, in one request that names everything, bound to the text the person saw | `losses.test.ts`, `commands.test.ts`; exit scenario: the loss is asked, the person says no, the disk is unchanged |
| M1 | Unlimited approval prompts, and while one was open `revoke` could not be typed | 3 waiting per session, queue of 8, one request at a time with id and call, console commands work while a prompt shows | `dispatcher.test.ts`, `relay-cli.test.ts` |
| M2 | Revoke was late and queued work still ran, including a save; one batch of 200 scripts blocked the host for about 10 s | An ended session's queued calls and running batch stop; batches yield every 20 ms | `relay-cli.test.ts` "revoke stops what a session has queued..." |
| M3 | "A capped heap" did not cap `ArrayBuffer` memory (2.5 GB allocated) | A watchdog reads heap and buffers four times a second and ends the game over 512 MB; the overshoot is measured and documented | `pnpm runner:check` buffer-bomb rows |
| M4 | Unauthenticated denial of service at the relay | Sockets counted from accept, timeouts, sampled audit lines, hosts per address; two parts accepted and documented | `relay.test.ts` |

### Found while testing, and fixed

These two came from my own runs, not from the review (the review's findings, including Ctrl-C leaving
Chrome's folders behind, the size limit that did not match, and tests that check nothing, are in
[`phase-4/review.md`](phase-4/review.md)).

| Finding | Fix | Evidence |
|---|---|---|
| `pnpm verify` ran `pnpm test` before `pnpm build`; four tests that start the sandboxed runner failed in a fresh clone (they passed in my working tree because an old build was there) | `verify` builds first | the third fresh-clone run passes |
| After the review fixes changed the approval prompt, the exit scenario's check of the console text failed in the same clone run | The check expects the request id and the call line; a second approval was added (a save that loses an entity, answered `n`) | exit scenario 62 of 62 |

## Specialist review

As in Phase 3, one QA and architecture review ran at the end of the phase. This
time it covered the whole of Phase 4 and had a bigger remit: boundaries, the
documents' claims, the exit scenario and the requirement lists. It is the main
reason the numbers above are what they are. It was not a human review.

## Decisions needed from you

1. **Try an AI client on `retro32 mcp`** (§10, item 1) and tell me what went wrong.
   Phase 5 is already starting, so nothing waits for this.
2. Whether a **human review** of the agent surface should happen before a relay is
   ever used across a network. I would do it before Phase 7, when games leave
   your PC.
3. Four stale files from earlier phases are still in `Documents\retro32` on your
   PC: `.github/workflows/ci.yml`, `demo/src/assets.ts` and the two files in
   `demo/dist/games/`. Nothing uses them. I cannot delete files there; you can.
