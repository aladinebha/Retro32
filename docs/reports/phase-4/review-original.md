# retro32 Phase 4: independent security and architecture review

Reviewer: an independent subagent that did not build Phase 4. A second pair of eyes, not a formal audit.
Repository: `/root/retro32`, branch `main`, HEAD `0db43f0` (Phase 4 commits `771847f` to `0db43f0`). Read-only for me: `git status --short` was empty before and after all my runs.
Environment: one Linux container (4 cores, 16 GB), Node 22.23.5, Chrome for Testing 158.0.8127.88 run as root with `--no-sandbox`, everything on `127.0.0.1`.
Everything I wrote or produced is in `/tmp/r32review/` (probe scripts `probe-*.mjs`, helper `lib.mjs`, outputs in `out/`).

How to read the labels:
- **Proven** means I ran a probe and saw the behaviour. The probe name and the output file are given.
- **Suspected** means I reasoned from the code or from partial evidence. What would confirm it is stated.
- Severity scale (as given to me): High = way past a security boundary, or data loss without a person's approval. Medium = weakness that needs unusual conditions, DoS of the host, or a misleading security claim. Low = hardening and robustness. Info = notes.

## 1. Summary

Counts: **High 1, Medium 4, Low 13, Info 9** (27 findings; 26 proven, 1 suspected-only: L13).

The security boundaries that matter most held under every probe I tried: scopes (checked three times, including inside batches and with odd method names), approval binding (single use, bound to method, parameters, revision and session), pairing limits, the network cut-off of the sandbox runner, confinement of the project folder, and confidentiality of the audit logs. I found no way to run the trusted runner through the relay, no way to approve as the agent, no path outside the project folder, and no content in the logs.

What is weaker than the documents say:
- **H1**: the person's files are protected less than the master prompt, the security model and `protocol/commands/README.md` claim. A session with the `edit` scope can replace every script and empty every scene and save it to disk without any approval prompt. Approvals exist only for saving over a folder this session did not read or that changed behind its back, for deleting files, for discarding unsaved work, and for `scene.delete` (which is bypassed by deleting the entities one by one).
- **M1/M2**: the human controls (approval console, `revoke`) can be starved or delayed: unlimited approval prompts, a console in which `revoke` cannot be typed while a prompt is open, a 10-second event-loop block from one batch of 200 scripts, and queued work that still runs after `revoke`.
- **M3**: "a capped heap" does not cap memory outside the JavaScript heap (2.5 GB of ArrayBuffers allocated without a cap being hit).
- **M4**: the relay has several unauthenticated denial-of-service surfaces.

Exit criterion (section 29, Phase 4): the scripted exit scenario passes (24 of 24 checks for the 2D game in 33 s when I ran it), so the **tool surface is sufficient** to build, play, test and save both games without editor clicks. It does **not** show that an external agent can do it: the "agent" is a program that copies its scripts from `examples/<id>/scripts`, and the final comparison "what was saved equals `examples/<id>`" is circular (section 7). The docs say plainly that no language model was used.

## 2. Findings

Evidence paths are relative to `/root/retro32` unless they start with `out/` or `probe-` (those are in `/tmp/r32review/`). Details and reproduction are in section 3.

| ID | Finding | Severity | Evidence | Suggested fix |
|---|---|---|---|---|
| H1 | An `edit` session can overwrite or empty the project on disk with no approval. `project.save` asks only for foreign or unread disk state and for file removals. `scene.delete` asks, but `entity.delete` (also in a 200-command batch) never does. | High | `commands/src/defs/project.ts:103-118`, `world.ts:112-134` vs `:247-266`. `probe-approvals.mjs` (out/approvals-1.console): script replaced by `export {};`, save ok, 0 prompts. `probe-empty-scene.mjs`: 35 entities removed by one batch, save ok, disk `main:35` became `main:0`. | Ask on a save that loses content (show a diff summary, backlog item), or keep one backup of the previous files on every save. Correct the sentences in security-model rows and README. |
| M1 | Approval flood and a modal console. One session can open unlimited distinct requests; the console prompts for every one, one at a time. While a prompt is open every typed line is the answer, so `sessions` and `revoke` cannot be used. Prompts do not name the target and answers are not bound to a request id. | Medium | `tools/src/headless/relay-cli.ts:134-200, 269-277`. `probe-flood.mjs`, `probe-flood2.mjs` (out/flood.console, out/flood2.log): 120 distinct requests, 120 prompts printed over 420 s, session still open. | Cap pending prompts per session and per host; let `revoke` and `sessions` work while a prompt is open (or require `y <id>`); revoke clears the session's requests; put the target in the prompt text. |
| M2 | Revocation is late and does not cancel queued work. One `commands.batch` of 200 `script.write` blocks the host's event loop about 10 s (synchronous compile), which delays the console and every other session; requests already queued for the revoked session still ran, including `project.save`. | Medium | `probe-revoke-queue.mjs` (out/revoke-queue.console): revoke typed at +1 s, relay `session.ended` at +11.2 s, host ran `project.save` at +11.3 s and +14.2 s for the revoked session, files on disk. `probe-batch-cpu*.mjs`. | Mark the session ended in the host dispatcher so queued requests fail before they run. Compile off the main thread or in slices. Add a per-session CPU budget. |
| M3 | The sandbox heap cap covers only the JavaScript heap. A script that allocates ArrayBuffers is not stopped. | Medium | `tools/src/headless/sandbox-runner.ts:9-10, 72`. `probe-sandbox-budgets2.mjs` (out/sandbox-budgets2.console): 2,560 MB held, Chrome RSS peak 3,398 MB, no cap hit (my probe stopped itself). | Limit the Chrome process at OS level or poll its RSS and kill the page; cap `ArrayBuffer`/`WebAssembly.Memory` sizes in the Worker lockdown; fix the wording. |
| M4 | Unauthenticated denial of service at the relay: (a) pre-upgrade sockets are counted by nothing; (b) any client can fill the 64 host slots; (c) 30 wrong codes a minute from any addresses block all pairing; (d) blocked attempts grow the audit log without bound. | Medium | `relay/src/server.ts:286-297`, `relay/src/pairing.ts:92-133`. `probe-silent-count.mjs`, `probe-slowloris.mjs`, `probe-hostslots.mjs` (out/hostslots.console), `probe-pairing.mjs` (out/pairing.console), `probe-dos-relay.mjs`. | Count sockets from accept, set header and request timeouts; give hosts a secret or an idle timeout; do not count a global failure budget against correct codes from known hosts; rate-limit or sample `pair.blocked` log lines. |
| L1 | A save that runs out of disk (or crashes) is not atomic for the project: new `project.json` with old scripts, a leftover `*.tmp-*` file, and a confusing approval request on the next save. | Low | `tools/src/headless/disk-store.ts:121-170`. `probe-fullsave.mjs` (out/fullsave.console). | Write all temp files first, then rename them together; delete temp files on failure; say "atomic per file" in the docs. |
| L2 | `printable()` leaves invisible and bidirectional characters in labels shown on the host console, for example U+061C, U+2800, U+3164, U+FFA0, U+00AD, variation selectors. | Low | `relay/src/protocol.ts:224-243`. `probe-labels.mjs`, `probe-labels2.mjs` (out/labels*.console). | Strip Unicode categories Cf, Zs (except space), Mn at start, and the listed code points; or show the label as escaped `\u{...}`. |
| L3 | MCP `notifications/cancelled` only drops the response; the work still runs and is applied. ADR 0011 says it is honoured. | Low | `relay/src/mcp/server.ts:115-145`. `probe-mcp-cancel` in `probe-misc.mjs` (out/misc.console). | Either abort the call at the relay and host, or word the ADR as "the answer is dropped". |
| L4 | Hostile project folder: a whole file is read before its size is checked (a 600 MB script cost +547 MB of memory and an INTERNAL error); a script that is not valid UTF-8 is rewritten with U+FFFD on `project.save` without approval. | Low | `tools/src/headless/disk-store.ts:84-100`. `probe-hostile-folder2.mjs` (out/hostile-folder2.console). | `stat` before reading; refuse non-UTF-8 files at `project.open`. |
| L5 | `SIGINT`/`SIGTERM` leave Chrome profile directories behind (and an empty `retro32-scripts-*` directory for the trusted runner); the process exits by `exit(130)` after exactly 3 s. `retro32 serve` and `retro32 mcp <folder>` ignore the abort signal. | Low | `tools/src/retro32.ts:8-11`, `tools/src/headless/cli.ts:350-380`. `probe-leftovers.mjs` (out/leftovers.console). | Close the runner on the signal before the backstop; remove the profile in a `finally` or an `exit` hook. |
| L6 | A pairing that is refused because the host already has 4 sessions still burns the code. | Low | `relay/src/server.ts:555-571`. `probe-pairing.mjs` (d). | Check the session limit before redeeming. |
| L7 | `relay.pair` with a wrong code first closes the working session, then reports "no pairing code has been given yet". The tool is offered even when the server was started with `--code`. | Low | `relay/src/mcp/relay-link.ts:40-43`. | Connect the new session first, then close the old one; fix the message. |
| L8 | Unbounded line buffering on standard input: 400 MB without a newline raised RSS from 185 to 577 MB (977 MB after the newline) before "a message may be at most 4000000 characters" was said. Same pattern in the host console. | Low | `tools/src/headless/cli.ts:356-366`, `relay/src/mcp/stdio.ts:34-40`. `probe-stdin-mem.mjs` (out/stdin-mem.console). | Count bytes as they arrive and drop the connection or the line at the limit. |
| L9 | The relay does `JSON.stringify(rpc)` on the whole request; params nested about 5000 deep (fit in 4 MiB) overflow the stack. The relay survives and closes that agent connection with 1011. | Low | `relay/src/server.ts:618`. `probe-deep.mjs` (out/scopes-raw3.console). | Use the size of the received frame and a depth check in the frame parser. |
| L10 | Limits do not match: the document accepts projects up to 8,388,608 characters but the runner page fetches at most 4 MiB, so `runtime.run` fails with `RUNNER_FAILED ... /game/run-.../project.json` and no reason. `project.get` of a project over 1,000,000 characters fails. | Low | `demo/src/game-files.ts` (`MAX_FILE_BYTES`) vs `commands/src/document.ts` limits. `probe-inspect-big2.mjs` (out/inspect-big2.console). | Use one limit, and say "the project is too large to run" in the error. |
| L11 | Entity ids are reused after `project.save` plus `project.open`. `api.describe`, `docs/commands.md` and the schemas say "never reused". | Low | `commands/src/defs/api.ts:15`, `util.ts:38`. `probe-invariants.mjs` (out/invariants.console lines 26-33). | Persist the next id in the project, or change the wording to "within one load". |
| L12 | With no terminal (`serve`, `call`, `mcp <folder>`) an approval request stays "pending" and the error tells the agent it "stays open for 60 seconds ... After a person has approved it in the retro32 host", so an agent waits and retries. Only stderr says there is no terminal. `headless.md` says the error says so. | Low | `tools/src/headless/cli.ts:122-127`. `probe-noterminal2.mjs`. | Mark the request denied at once and say so in the agent-facing message. |
| L13 | Windows reserved device names (`con`, `aux`, `nul`, `com1`, `lpt1`, `prn`) are accepted as script, replay and test names. Suspected only: I could not run Windows. | Low (suspected) | `commands/src/document.ts` file-name patterns. `probe-misc.mjs` (accepted on Linux). | Reject these names in the pattern; test on Windows. |
| I1 | Replay and test hashes are sampled every 60 ticks and after the last tick. A deviation that lasts a few ticks between checkpoints passes `retro32 test`. | Info | `commands/src/runtime.ts:19`, `protocol/commands/formats.md:79-81`. `probe-transient.mjs` (+`probe-transient2.mjs`). | Say so in `formats.md`; offer an optional dense mode; for regression tests, add assertions. |
| I2 | A test that asserts nothing passes (`retro32 test` exit 0 on an empty game with one step-only test). | Info | `probe-replay-meaning.mjs` (out/replay-meaning.console (b)). | Warn on tests with no condition. |
| I3 | Trusted-runner wording: `retro32 host --allow-trusted` is accepted and ignored; the agent-facing error still tells the person to use it; the plan calls the flag `--allow-trusted-runs`; in `serve` the "second opt-in" is a parameter any caller can send. | Info | `tools/src/headless/relay-cli.ts` (`allowTrusted: false`), `commands/src/defs/runtime.ts:105-110`, `docs/plans/phase-4-plan.md:43`. `probe-trusted*.mjs`. | Reject the flag with an explanation, or drop it from the error text. |
| I4 | Documentation state: `docs/reports/phase-4-report.md` is linked from four places and does not exist; `docs/STATUS.md` still says nothing of Phase 4 exists and quotes 205 unit tests (`pnpm test` now runs 382). | Info | `docs/headless.md:168`, `docs/adr/0010-...md:76`, `docs/roadmap.md:14`, `docs/STATUS.md:17-19, 54, 138-148`. | Write the report; update STATUS. |
| I5 | The exit scenario is a script, not an agent, and its last check is circular (section 7). | Info | `tools/src/scenario/session.ts:169, 316-325, 355-367`. `probe`: `node tools/src/exit-scenario.ts --only 2d` (out/exit-2d.console, out/exit-2d.json). | Run it once with a language model and an unseen game brief; keep the scripted run as a regression. |
| I6 | While a game runs, the host process listens on a random loopback port (the runner server), although `headless.md` says "The host binds to nothing". Run ids are random (`run-` + 16 hex digits), the Host header is checked (421). | Info | `docs/headless.md:126`, `tools/src/headless/runner-server.ts:83, 116`. `probe-listen.mjs` (lsof: `127.0.0.1:42233 (LISTEN)`). | Reword the sentence. |
| I7 | `api.describe` lists only implemented commands (the plan says it also lists planned ones) and its `scopes` list has no `export`, although the relay and the docs speak of four scopes. | Info | `docs/plans/phase-4-plan.md:73-74`. `retro32 call api.describe`. | Add a `planned` list or fix the plan; state that `export` has no commands. |
| I8 | `project.open` loads a project that is not valid (it reports the problems). "The document is valid after every committed revision" holds from the first change on, and the first change must fix every problem. | Info | `commands/src/defs/project.ts:59-83`, ADR 0009 item 4. | Say it in the ADR. |
| I9 | A `read` session can change shared runtime state: `runtime.logs` with `clear: true` empties the log for everyone; `runtime.snapshot` (scope read) stores up to 8 named snapshots and can replace another session's. Reasoned from code, not run. | Info (suspected) | `commands/src/defs/runtime.ts:392-413, 431-470`, `commands/src/runtime.ts:20, 452-458`. | Give `clear` and `snapshot` the `run` scope. |

## 3. Details and reproduction

### H1. Saving overwrites or empties the person's files without approval (proven)

What asks a person today (all five `requireConfirmation` call sites): `project.create` and `project.open` with unsaved changes (`project.ts:52, 74`), `project.save` when the folder holds a project this session has not read or that changed on disk since (`project.ts:103-111`), `project.save` when it would delete files (`project.ts:112-117`), and `scene.delete` (`world.ts:129`).

What does not ask: replacing the content of a file the session itself read, and removing entities.

Repro 1 (`probe-approvals.mjs`, relay, host console, out/approvals-1.console): session A creates project "victim" with `scripts/precious.ts` and saves it. A second session B (`edit` scope) runs `project.open`, `script.write scripts/precious.ts` with `export {};`, then `project.save`. Result: `{"saved":true,...}`, host console printed 0 prompts, the script on disk changed from hash 42788a73aa8d to 8e609bb71c20 and now reads `export {};`. In contrast a save of a different project over the folder asked (`CONFIRMATION_REQUIRED ... this session has not read it`).

Repro 2 (`probe-empty-scene.mjs`): `retro32 serve` on a copy of `examples/crystal-rush` with scopes `read,edit`. `scene.delete main` is refused only because it is the entry scene; a `commands.batch` of `entity.delete` over the 32 root entities returned ok (35 entities, 0 left), `project.save` returned `saved: true`, and `project.json` on disk went from `main:35` to `main:0` entities. No approval was involved at any point.

Why this is High under the stated scale: data on disk is replaced without a person's approval, in the one place (the person's project folder) where the master prompt asks for confirmation: section 19 "Destructive project operations and overwrites require explicit human confirmation", section 27 "Destructive operations require confirmation". `history.undo` is memory only and nothing is backed up; the host console prints nothing for a save. Mitigations I weighed: the person chose the `edit` scope; the plan the person approved (decision 4) and ADR 0009 item 6 define "destructive" narrowly and honestly (`headless.md:64-66` and `docs/commands.md:877` describe the real rule correctly); a folder under version control is recoverable. If the narrow rule is the accepted rule, the finding is Medium for the misleading sentences alone; I rate it High because the master prompt wording is the operative requirement.

Misleading sentences: `docs/security-model.md:231` ("approval by a person for deleting or overwriting on disk and for deleting a scene"), `:244` (A3), `protocol/commands/README.md:32`.

Related inconsistency: the plan (`phase-4-plan.md:54`) defines destructive as "not undoable with `history.undo`", but `scene.delete` is undoable and asks, while the not-undoable disk write does not.

### M1. Approval flood and a modal console (proven; one part reasoned)

Design (`relay-cli.ts:134-200, 269-277`): one `asking` slot; `ask()` is called for every `CONFIRMATION_REQUIRED` even when the `Confirmations` store (max 16, oldest evicted) no longer holds the request; while `asking` is set, any typed line is the answer ("denied" unless `y` or `yes`).

Proven (`probe-flood2.mjs`, out/flood2.log): one session made 120 distinct `project.create` requests in about 6 s (the relay allows 20 per second). The console printed the first prompt immediately; it expired after about 301 s; then one prompt per second; 120 prompts printed and 119 expired by about 420 s; the session was still open at 487 s. 30 identical requests gave one prompt (de-duplication works). In `probe-flood.mjs` the person typed `revoke <id>` while a prompt was open: it was consumed as "denied" and the session stayed open. Prompt text for `project.create` does not contain the target id ("discard the unsaved changes of project ... and start a new project"), so the 120 prompts look identical.

Documents: `security-model.md:270-274` admits "no cap on different requests" and advises "Revoke a session that asks for what it should not". That advice cannot be followed while a prompt is open. The backlog lists the cap as missing (`docs/backlog.md:139`).

Reasoned, not demonstrated: answers are bound to whichever prompt is on screen (no request id is typed). When a queued request is older than its 300 s life the prompt is shown for the minimum 1 s (`Math.max(1000, ...)`, `relay-cli.ts:~167`), so a `y` typed for one prompt can land on the next. Needs a person at the keyboard to demonstrate.

Extrapolation (arithmetic, not measured): 4 sessions at 20 requests per second could keep the console busy for hours.

### M2. Revocation is late; queued work still runs; the event loop is blocked (proven)

`probe-revoke-queue.mjs` (out/revoke-queue.console): an agent sent `commands.batch` (200 tiny `script.write`), `project.save`, a second batch, a second `project.save`. The person typed `revoke <id>` 1.0 s later. The relay logged `session.ended` at +11,215 ms. The host audit log shows `commands.batch` ending at +11,210 ms, `project.save` at +11,298 ms and +14,181 ms and the second batch at +14,075 ms, all with session `relay:s-...` after the revocation. `project.json` and 200 scripts were on disk afterwards. The agent was told `HOST_UNAVAILABLE ... the session has ended: revoked` for those requests although the host ran them, so the agent's picture of the project diverged from the disk. A second session's `project.get` waited 9.7 s.

Cause: compiling a TypeScript script is synchronous in the host process (about 49 ms per script: 200 scripts take about 10 s, `probe-batch-cpu.mjs`; 25 scripts of 9 KB took 2.5 s, `probe-batch-cpu2.mjs`); the console runs on the same event loop; the host dispatcher's serial queue is not told about the revocation. Up to 16 requests per session may be in flight (`maxInFlight`).

Any `edit` session can use this to stall the host for about 10 s per batch (no CPU budget per session; `security-model.md:283-284` documents the missing budget only for runs).

### M3. The heap cap does not cap memory (proven)

`tools/src/headless/sandbox-runner.ts:9-10` says a capped heap means "a script that allocates until it dies takes down its own page and not the machine". `chromeArgs()` (line 72) sets `--js-flags=--max-old-space-size=384`, which limits the V8 heap only.

`probe-sandbox-budgets2.mjs` (out/sandbox-budgets2.console):
- JavaScript arrays kept alive: "Page crashed", the run is lost, the next run works; peak Chrome RSS 1,299 MB. This part works as documented.
- ArrayBuffers with touched pages: 2,560 MB held in 40 ticks, the game kept running, peak Chrome RSS 3,398 MB, no cap hit. My probe stopped itself at 2.5 GB to protect the container, so I did not run the machine out of memory; there is no reason it would stop. Memory fell to 718 MB after `runtime.stop`.
- Endless loops are handled: `onUpdate` ended by the watchdog at about 1.5 s with a clear failure and the run recovers; `onStart` ended at 10 s with a clear error. After `host.close()`: 0 Chrome processes, 0 profile directories.

Claims affected: `security-model.md:232, 250, 284`, `headless.md:37`, ADR 0010 item 2.

### M4. Unauthenticated denial of service at the relay (proven; default bind is loopback)

(a) The limits "256 connections, 16 per address" are checked after the WebSocket upgrade (`server.ts:292`). Before it, nothing counts or caps sockets; Node's default header timeout is the only limit (the first silent socket was still open at 75 s). `probe-silent-count.mjs`: 400 silent TCP connections plus 40 half-sent upgrade requests from one address; a real upgrade from the same address was still accepted and the counters did not move. `probe-slowloris.mjs`: with the relay at `ulimit -n 128`, 300 silent sockets made a legitimate WebSocket client fail ("socket hang up").
(b) `/host` needs no credentials. `probe-hostslots.mjs` (out/hostslots.console): 64 fake hosts registered from loopback addresses 127.0.0.1 to 127.0.0.5 (16 per address); a real `retro32 host` then exited 2 with "could not connect to ws://127.0.0.1:34409/host: is the relay running there?", although the relay had answered `LIMIT_EXCEEDED ... as many hosts as it allows`.
(c) `AttemptGuard` (`pairing.ts:92-133`): 5 wrong codes a minute per address and 30 in all. `probe-pairing.mjs` (out/pairing.console): after 30 wrong guesses from different addresses the correct code from a new address (127.0.0.77) was refused. So anyone with six or more source addresses (or one address behind a proxy that hides clients) can keep pairing closed for everybody. `security-model.md:264-269` discusses the per-address case only.
(d) Blocked attempts are written to the audit log but not counted: `probe-dos-relay.mjs`: 1,500 pairing attempts in 533 ms (about 2,800 a second) wrote 120,125 bytes in 1,500 lines. At that rate one client could write about 810 MB an hour (arithmetic from the measured rate; only with `--audit-log`; no rotation).

Mitigation context: the relay binds to loopback by default and warns otherwise (`relay-cli.ts:81-86`, code read, not run), so the attacker is normally a local process. The docs also recommend running it "behind TLS on a server they control", where these apply.

### L1. Disk-full during `project.save` (proven)

`probe-fullsave.mjs` on a 96 KB tmpfs (unmounted afterwards): the second save failed with `INTERNAL ENOSPC`. On disk afterwards: the NEW `project.json` (with the second revision's entity), OLD `scripts/a.ts` and `scripts/b.ts`, and a leftover `scripts/a.ts.tmp-c360d3a9` (28,672 bytes) that kept the disk full. The next save asked for approval to "overwrite changes made in the project folder ... since this project was opened or last saved" (its own partial write), and `project.open` also asked. Each file is written atomically (temp file plus rename); the project as a whole is not, and `security-model.md:231` says "atomic writes" without that qualification.

### L2. Characters that survive `printable()` (proven)

`unsafe()` (`protocol.ts:224-235`) replaces C0, C1, U+200B-200F, U+2028-202E, U+2060-2069, U+FEFF and tag characters. Survivors I saw in a host-console label: U+061C (ARABIC LETTER MARK, a bidirectional mark), U+00AD, U+034F, U+115F, U+1160, U+17B4, U+17B5, U+180B-180F, U+2800, U+3164, U+FFA0, U+FE00-FE0F, U+E0100, U+206A-206F, U+FFFC, U+FFF9, U+0301, U+0338, U+1D173, U+1D17A, U+0600, U+070F, U+08E2. A hostile multi-line label with ESC sequences became one 64-character line, so line and escape forging is blocked (see section 4). A label can still carry invisible padding or read like prompt text inline.

### L3. `notifications/cancelled` (proven)

`relay/src/mcp/server.ts:115-145` removes the response of a cancelled request. `probe-misc.mjs` (out/misc.console): the client cancelled a 10 s batch after 1 s and received no answer, but the batch completed and was applied (host audit ok, revision after 2). ADR 0011 item 8: "`notifications/cancelled` is honoured."

### L4. Hostile folder (proven)

`probe-hostile-folder2.mjs` (out/hostile-folder2.console): a 600 MB sparse script file: `INTERNAL Invalid string length` after RSS +547 MB, because `scan()` reads the whole file before checking its size (`disk-store.ts:84-100`; `project.json` does have a stat check). A 3 GB file: `INTERNAL File size ... is greater than 2 GiB`. A script holding a BOM and invalid UTF-8 was read with U+FFFD replacement and written back by `project.save` with the bytes changed (`efbbbfefbfbdefbfbd4100efbfbdefbfbd`), no approval. Same family as H1.

### L5. Signals and leftovers (proven)

`probe-leftovers.mjs` (out/leftovers.console): with a game running, SIGTERM and SIGINT both ended `retro32 serve` after exactly 3,020 ms with code 130, Chrome processes gone but `puppeteer_dev_chrome_profile-*` and `org.chromium.Chromium.*` directories left (about 2.9 MB each run); SIGKILL the same; closing standard input exited cleanly (code 0, directories removed). `cmdServe` and `mcp <folder>` ignore the abort signal, so the 3 s backstop in `retro32.ts` ends them. The same holds for `retro32-scripts-*` (trusted runner). The builder's own earlier runs had left 7 profile and 5 Chromium directories in `/tmp` before I started (`tmp-baseline-before.txt`).

### L6 to L13

L6 `probe-pairing.mjs` (d): the fifth session was refused (`LIMIT_EXCEEDED ... 4 sessions`), a session ended, and the same code was then `PAIRING_FAILED` (`redeem` runs before the limit check, `server.ts:555-571`).
L7 `relay-link.ts:40-43`: `this.conn?.close()` runs before `connectAgent`; a wrong code leaves no session. Proven in `probe-mcp-scopes.mjs` (the working session was gone after a wrong `relay.pair`).
L8 `probe-stdin-mem.mjs`: both `serve` and `mcp <folder>`: 400 MB in 2.4 s without a newline: RSS 185 to 577 MB (591 MB for mcp), 977 MB after the newline.
L9 `probe-deep.mjs`: 4000 levels fine; 5000 levels: relay stderr "internal error: RangeError ... Maximum call stack size exceeded", that connection closed with 1011, relay and other sessions unaffected.
L10 `probe-inspect-big2.mjs`: four entities with a 1.56 MB `AnimationPlayer` each (project about 6.2 MB, under the 8,388,608 limit) were accepted; `runtime.run` failed `RUNNER_FAILED the game could not start: Error: /game/run-.../project.json`. A 390 KB component ran fine (`probe-inspect-big3.mjs`).
L11 `probe-invariants.mjs`: entity 19 was deleted and the next create got 20; after `project.save` and `project.open`, with 19 and 20 both deleted, a new entity got 19. (The probe's own "reuse: false" flag compares with the wrong number; the output lines show the reuse.) `STATUS.md:27` and `architecture.md:116` say "within a session", which is accurate; `api.describe`, `docs/commands.md:11, 299, 410` and the schemas omit it.
L12 `probe-noterminal2.mjs`: after `project.create` on a dirty project the answer says "(the confirmation you gave could not be used: not approved yet). The request is c-... and stays open for 60 seconds ... After a person has approved it in the retro32 host, repeat". stderr says "there is no terminal to ask on; it will not be approved". Relay host with the console closed does answer "denied" (checked).
L13 Suspected: `fileKind` accepted `scripts/con.ts`, `aux`, `nul`, `com1`, `lpt1`, `prn`, `replays/con.json`, `tests/nul.test.json`, and `test.write name con` (Linux). On Windows these name devices. What would confirm: run `project.save` on Windows with such a file.

### I1. Sampled hashes (proven)

`probe-transient.mjs`: in a copy of `examples/star-catcher` I made the player's y position 3 higher for exactly one tick (tick 100) and restored it at tick 101. `retro32 test` on that copy printed `pass replay win ... 8 state hashes match` and exit 0. `probe-transient2.mjs` stepped both games tick by tick: the state hash differs only at tick 101, and equals the original at ticks 60 and 120. A persistent change (`a miss counts 2`) fails ("step 240 expected ..., got ..."). Two other one-character changes I tried (ground line 186 to 187, left wall 16 to 17) passed, but I did not show that the replay ever reaches those lines, so they prove nothing either way (`out/replay-meaning2.console`). This is by design (`HASH_EVERY = 60`) and `formats.md:79-81` says hashes are "every 60 steps"; the sentence "the first step whose hash differs is where behaviour changed" means the first sampled step.

### I5. Exit scenario (see section 7)

## 4. Checked and found sound

Each line was tried by a probe unless it says "read" or "unit test".

**Baseline.** `pnpm lint` passed (247 files), `pnpm typecheck` passed, `pnpm test` passed (382 tests, 0 failed, 21 s). The repository was unchanged after my runs.

**Scopes** (`probe-scopes.mjs`, `probe-scopes2.mjs`, `probe-scopes3.mjs`, `probe-deep.mjs`, `probe-mcp-scopes.mjs`; out/scopes-raw*.console, out/mcp-scopes.console)
- The relay refuses odd method names before the host sees them: case variants, spaces, NUL, zero-width and fullwidth look-alikes, `__proto__`, `constructor`, `toString`, `hasOwnProperty`, `valueOf`, `__defineGetter__`, path-like names, `rpc.discover`, empty and 100,000-character names. The table lookup uses `Object.hasOwn` (`relay/src/scopes.ts:46, 58`).
- A `commands.batch` that hides `runtime.run`, `test.run` or `replay.play` is refused by the relay, also after malformed or null first elements, in a 201-command batch, in a nested batch and with a `__proto__` method; a read session cannot call `commands.batch` at all. The host audit log shows denied calls never reached the host.
- Frame parsing is strict: ids that are float, null, true, object, array, longer than 128 characters, 1e400 or 2^53+1; params that are an array, string, null or number; extra keys; a second hello; a bare rpc; non-JSON; two objects in one frame. Repeated bad frames close the connection; a frame over 4 MiB closes with 1009; duplicate JSON keys are handled consistently (last wins, the relay re-serialises).
- MCP in both protocol eras: a read session is offered 31 tools (no edit, batch or save); calls with unknown or odd names, and wrong argument types, are refused.
- Trusted runner: `runner: "trusted"` on `runtime.run`, `test.run` and `replay.play` from a relay session is `PERMISSION_DENIED`, also when the host was started with `--allow-trusted` (`probe-trusted.mjs`, `probe-trusted2.mjs`). `retro32 mcp <folder> --allow-trusted` also stays denied. Gate at `commands/src/defs/runtime.ts:105`, `testing.ts:65`.

**Approvals** (`probe-approvals*.mjs`, `probe-labels*.mjs`)
- A request is bound to session, method, parameters and revision; a used id is not replayable; a denied request stays denied and asking again gives no new prompt; guessed or odd ids give a new request or `INVALID_PARAMS`; `dryRun` is not accepted on `project.create`; 30 identical requests give one prompt; with the console closed requests are denied.
- Forging prompt lines through labels fails: newline, ESC, CSI, C1 controls and the bidirectional and zero-width ranges listed in L2 are replaced, and the label is cut at 64 characters.

**Pairing and sessions** (`probe-pairing.mjs`, `probe-limits.mjs`, `probe-dos-relay.mjs`, `probe-expiry.mjs`; out/pairing.console, out/limits.console, out/expiry.console)
- A code works once; a code 5 min 5 s old is refused (`PAIRING_FAILED`, new run); a session paired for 1 minute ended after 60 s with "the session expired (a session lasts at most 1 minutes)" (new run); the default session length printed by the host is 120 minutes.
- 5 wrong codes a minute per address block that address even for the correct code; the correct code from another address works; one valid code per host; 4 sessions per host; 16 connections per address (upgrade answered 503); hello within 10 s (also for a half-sent first fragment); a burst of 3,000 frames closes the connection ("too many frames"); a client that never reads is bounded (relay RSS +44 MB, closed at the 32 MiB buffer) and the relay keeps serving; a browser `Origin` is refused (403) unless allow-listed; a plain GET gets 426; when the host quits its sessions end with `HOST_UNAVAILABLE`; `revoke` ends the channel in about 1 ms when the host loop is free.

**Project folder** (`probe-files.mjs`, `probe-hostile-folder*.mjs`; out/files.console, out/hostile-folder*.console)
- Hostile names are rejected by the file regexes: traversal, absolute paths, NUL, backslash, upper case, Unicode, 300 characters (the script path parameter is limited to 128), seven segments; `asset.add` sources must match the built-in pattern; replay and test names are regex-limited.
- A symlink in place of `scripts/` is not read and `project.save` refuses; a symlinked script file is refused on save and the outside file is untouched; a symlinked `project.json` is refused; a FIFO is ignored; `project.json` nested 100,000 deep, a 60 MB `project.json` and 50,000 files are rejected cleanly. Per-file temp-file-and-rename writes hold.

**Sandbox runner** (`probe-chrome-flags.mjs`, `probe-sandbox-net.mjs`, `probe-sandbox-budgets*.mjs`, `probe-leftovers.mjs`)
- With the real `chromeArgs()`: a canary server on another loopback port is unreachable by `fetch` to `127.0.0.1`, `localhost` and `[::1]`, by WebSocket, and by top-level navigation (`ERR_PROXY_CONNECTION_FAILED`); the canary saw 0 requests. A hostile script that probes the network, code-from-string (`eval`, `Function`, the constructor chain), `postMessage`, `close` and `location` gets lockdown errors for each. The runner server answers 421 to a wrong Host.
- Both runners reproduce the recorded hashes of all four example replays (new: `retro32 test` on copies of `coin-run`, `gem-garden`, `star-catcher`, `crystal-rush`, sandbox and `--allow-trusted --runner trusted`, same "N state hashes match" lines). I did not run `pnpm runner:check` because it writes `dist/runner-report.md` into the repository.
- A normal `host.close()` leaves 0 Chrome processes and 0 profile directories.

**Confidentiality** (`probe-confidential.mjs`; out/confidential.console): relay and host audit logs and relay stdout and stderr contain no script text, entity or project names, test or replay descriptions, or the used pairing code (only the agent-chosen session label); `pair.issued` has no code; the relay package writes only the audit log (`relay/src` has no `node:fs` import; the file is written by `relay-cli.ts`).

**Document invariants** (`probe-invariants.mjs`; out/invariants.console)
- A 32-command batch with a bad last command leaves state and revision identical. Every commit validates the whole project: a missing asset reference, removing a used asset, an invalid component value and deleting the entry scene were each refused with "nothing was changed".
- 60 random edits undone and redone give identical project and files (0 mismatches). `ifRevision` with concurrent writers has exactly one winner. `dryRun` left no trace (state, files, revision, history, predicted ids) for all 21 commands that accept it. Revision numbers never decrease across `project.open`.
- Prototype pollution keys are refused: `__proto__`, `constructor`, `prototype` in params, in JSON pointers (`project.get path`, `INVALID_PARAMS ... not allowed in a pointer`) and in merge patches (`project.update settings`).

**Other**: `retro32 call` does not keep changes (a `script.write` through `call` left the folder unchanged); `commands.batch` limit 200 enforced; snapshots limited to 8 and 4,000,000 characters (`runtime.ts:20-21`); the relay and the host agree on 61 commands (generated table), ADR test counts (27, 11 and 15 tests) match the files.

## 5. Claims in the docs that are false or too strong

Verdicts: **false** (contradicted by a probe), **too strong** (true in part), **unverified** (not tested by me).

| # | Where | Claim | What I found | Verdict |
|---|---|---|---|---|
| D1 | `docs/security-model.md:231` (row 1), `:244` (A3); `protocol/commands/README.md:32` | "approval by a person for deleting or overwriting on disk", "CONFIRMATION_REQUIRED for deleting or overwriting on disk", "A command ... that overwrites data on disk answers CONFIRMATION_REQUIRED until a person approves" | Only foreign or unread disk state and file removals ask (H1). ADR 0009 item 6, `headless.md:64-66`, `docs/commands.md:877` state the narrow rule correctly. | too strong |
| D2 | `security-model.md:231` | "atomic writes" | Atomic per file only (L1). A8 on line 249 ("temporary file and rename") is accurate. | too strong |
| D3 | `security-model.md:232, 250, 284`; `headless.md:37`; ADR 0010 item 2; `sandbox-runner.ts:9-10` | "a capped JavaScript heap", "takes down its own page and not the machine", "Chrome by its heap cap" | True for JavaScript objects; ArrayBuffer memory is not capped (M3). | too strong |
| D4 | `security-model.md:233`; `headless.md:83-84`; ADR 0011 item 7 | prompt text and labels are cleaned of "control, bidirectional and invisible characters" | Many invisible and one bidirectional character survive (L2). Line and escape forging is blocked. | too strong |
| D5 | `security-model.md:272-273` | "Revoke a session that asks for what it should not." | Cannot be typed while a prompt is open (M1); late and does not stop queued work (M2). | false in practice |
| D6 | `headless.md:123`; `security-model.md:246` (A5) | the session "ends at once when you type `revoke <id>`" | About 1 ms when the host loop is free; 11 s after a 200-script batch; queued requests still run (M2). | too strong |
| D7 | `headless.md:81` | with no terminal "every approval is denied, and the error says so" | In `serve`, `call`, `mcp <folder>` the request stays pending and the agent-facing error says it stays open for 60 s; only stderr names the missing terminal (L12). True for the relay host with the console closed. | false for serve, call, mcp folder |
| D8 | `headless.md:126` | "The host binds to nothing: it connects out." | While a game runs the process listens on `127.0.0.1:<random>` (I6). | false (low impact) |
| D9 | ADR 0011 item 8 | "`notifications/cancelled` is honoured" | Only the response is dropped (L3). | too strong |
| D10 | `docs/commands.md:11, 299, 410 and more`; `commands/src/defs/api.ts:15`; `util.ts:38` | entity ids "never reused" | Reused after save and open (L11). `STATUS.md:27` says "within a session". | too strong |
| D11 | `headless.md:168`; ADR 0010:76; `roadmap.md:14`; plan line 4 | a Phase 4 report exists at `docs/reports/phase-4-report.md` | The file does not exist (`docs/reports` holds phase-1 to phase-3 only). The plan says it will be written "when the phase ends". | false (dead links) |
| D12 | `docs/STATUS.md:17-19, 54, 138-148` | Phase 4 "nothing of it exists yet"; "205 of 205" unit tests | Phase 4 is implemented (HEAD `0db43f0`); `pnpm test` runs 382 tests. | false (stale) |
| D13 | `docs/plans/phase-4-plan.md:42-44` | flag `--allow-trusted-runs`; trusted runner reachable by an MCP session the person granted it to | Flag is `--allow-trusted`; relay sessions never get it; `retro32 host --allow-trusted` is accepted and ignored (I3). The code is stricter than the plan. | false (plan out of date) |
| D14 | `security-model.md:232`, `:251`; ADR 0010 item 4 | the trusted runner "needs two opt-ins" | In `serve --allow-trusted` the second opt-in is the `runner` parameter of the call, which any caller can send. For relay sessions it is never possible (true). | too strong |
| D15 | `docs/plans/phase-4-plan.md:73-74` | `api.describe` "lists what is implemented and what is planned" | It lists the 61 implemented commands only; `scopes` has no `export` (I7). | false |
| D16 | `docs/plans/phase-4-plan.md:54` vs ADR 0009 item 6 | destructive means "not undoable with `history.undo`" | `scene.delete` is undoable and asks; the disk write is not undoable and does not ask (H1). The two documents define it differently. | inconsistent |
| D17 | `security-model.md:245` (A4), ADR 0011 item 6 | "256 connections, 16 per address" | Enforced after the WebSocket upgrade only (M4a). | too strong |
| D18 | `security-model.md:264-269` ("What is not enforced" 2) | describes the pairing allowance as per address | The global 30 a minute also lets a multi-address client lock everybody out (M4c). | incomplete |
| D19 | `headless.md:160-162` | "what was saved is byte for byte `examples/star-catcher` and `examples/crystal-rush`" | True, and circular: the scripts are read from those folders (`session.ts:169`). See section 7. | misleading as evidence |
| D20 | ADR 0009 item 4 | "The document is valid after every committed revision." | A project with problems opens (I8). | too strong |
| D21 | `protocol/commands/formats.md:79-81` | "the first step whose hash differs is where behaviour changed" | Only the first sampled step; a transient deviation is invisible (I1). | too strong |

Claims I checked and found true: `headless.md:56` (`call` does not save), `:64-66` (what needs approval), `:121-126` (limits and pairing, 120 and 30 minute defaults, relay session never gets the trusted runner), `:131-136` (limits, `retryAfterMs`, logs hold hashes only), ADR 0010 item 2 (proxy and bypass list; canary saw nothing), ADR 0010 consequence 4 (same hashes in both runners, all four examples), ADR 0011 items 1, 3, 4, 5 (no project data in the relay; the check comes before the code is looked at; scopes three times; console closed means denied), ADR 0011 test counts, ADR 0009 "61 commands", `security-model.md:242` (A1), `:243` (A2), `:247` (A6), `:248` (A7 browser origins), `:250` (network cut-off), `:251` (A10 for relay sessions).

Claims I did not test: the 660 s request timeout, the 30-minute idle expiry and the 120-minute expiry (unit tests with a fake clock only), the 256 total connections, `wss://` and a relay on another machine, the `--bind` warning (code read), terminal approval through `/dev/tty` and on Windows, `pnpm runner:check` rows, the 81 adversarial checks, any MCP client other than my own stdio client, a distributed pairing guesser.

## 6. Requirement coverage (master prompt sections 19 to 22)

Status: **Met**, **Partly**, **Not met**, **N/A** (not required in Phase 4). Evidence is from my probes unless it says "read".

### Section 19: One command API for everyone

| Requirement | Status | Evidence and what is missing |
|---|---|---|
| Editor, tests and agents call the same typed command layer | Met (editor not built) | `commands/` has no Node or browser API; CLI, host, MCP and tests all call `Dispatcher.execute`. The Phase 5 editor is not there to check. |
| JSON-RPC style contract, a JSON Schema per command in `protocol/commands/`, discoverable through `api.describe` | Met | 61 files; `api.describe` returns 61 commands, conventions and error codes; generated files are drift-tested. No list of planned commands (I7). |
| Validate parameters before changing state | Met | Own schema validator (tested against Ajv); `INVALID_PARAMS` in all odd-input probes; whole-project validation per commit. |
| Atomic or explicitly report partial behaviour | Met in memory, partly on disk | Batch is all or nothing and reports per-command errors; disk save is per-file atomic only (L1). |
| Return the new revision | Met | Every result carries `revision`. |
| Optimistic concurrency with `ifRevision` | Met | Race probe: exactly one winner. |
| Command log for undo and redo | Met | `history.list/undo/redo`; 60 random edits undone exactly. |
| Permission checks | Met | Relay table, MCP tool list, host dispatcher. |
| Destructive operations and overwrites need explicit human confirmation | **Partly** | H1: only foreign or unread disk state, file removal, unsaved-work discard and `scene.delete`; M1 for the approval channel. |

### Section 20: Command groups (61 commands exist)

| Group and commands | Status | Evidence and what is missing |
|---|---|---|
| `project.open`, `project.save`, `project.validate` | Met | Also `project.create`, `project.outline`, `project.get`, `project.schema`. Save: see H1. |
| `project.export` | Not met | Phase 7; the `export` scope has no commands (`backlog.md:125`). |
| `project.getSettings`, `project.setSettings` | Partly | `project.get` (with a JSON pointer) and `project.update`; different names. |
| `scene.list`, `scene.get` | Met | |
| `scene.query` | Partly | `entity.list` filters by name, tag, component. |
| `scene.snapshot`, `scene.diff` | Not met | `runtime.snapshot` and `runtime.diff` exist for the running game; none for authored scenes or two revisions (`history.list` lists changes only). |
| `entity.create`, `entity.delete`, `component.get/set/remove`, `commands.batch` | Met | |
| `entity.duplicate` | Not met | In the backlog. |
| `entity.reparent` | Met | As `entity.update` with `parent`. |
| `sprite.*`, `animation2D.*`, `tilemap.*`, `parallax.set`, `mesh.*`, `character.*`, `skeleton.*`, `animation3D.*` | N/A | Phase 6 (plan: "Not in Phase 4"). |
| `asset.list` | Met | Also `asset.add/update/remove/builtins`. |
| `asset.import`, `asset.bake`, `asset.report`, `asset.validate` | Not met | `asset.add` takes built-in sources only; `project.validate` checks references. In the backlog. |
| `script.list/read/write/validate` | Met | Also `script.delete`, `script.getApi`. |
| `runtime.run`, `runtime.step`, `runtime.snapshot`, `runtime.diff`, `runtime.logs`, `runtime.assert`, `replay.play`, `test.run` | Met | Verified in the exit scenario and my probes. |
| `runtime.state.get` | Met | As `runtime.state`. |
| `runtime.pause` | Not met | A game moves only on `runtime.step`; no real-time play (backlog). |
| `runtime.reset` | Partly | `runtime.run` again, with `seed`. |
| `runtime.input.inject` | Partly | Inputs are parameters of `runtime.step` (`ticks`, `sequence`); documented. |
| `runtime.errors`, `runtime.metrics` | Partly | `failure` in step and status results, log lines with a level; `stepMs`, `wallMs`, `memoryBytes`; no separate commands (backlog). |
| `runtime.screenshot` | Partly | Works; metadata incomplete (see 21.5). |
| `replay.record` | Partly | `runtime.step` records inputs and hashes; `replay.save` stores them. |
| `render.getInfo/getParams/setPreset/setParam` | Not met | Not a Phase 4 deliverable in section 29; in the backlog. |

### Section 21: Fast AI testing

| Requirement | Status | Evidence and what is missing |
|---|---|---|
| 21.1 Entity existence and ids, parent and child, transforms, component values | Met | `runtime.state` returns ids, `parent`, components, and world transforms in 3D (checked on crystal-rush: "Player body" has `parent: 3`). |
| 21.1 Active scene and camera | Partly | Scene is in the status; a camera is an entity with `Camera2D` or `Camera3D`; there is no "active camera" field. |
| 21.1 Animation clip and playback state | Met | `SpriteAnimator {clip, playing, finished, time}` in the state. |
| 21.1 Physics body state | Partly | Collider and `CharacterController3D {velocity, grounded}`; no contact or body list. |
| 21.1 Script validation status | Met | `script.validate`, diagnostics on `script.write`. |
| 21.1 Runtime errors and warnings | Met | `failure`, log levels, `warnings` in `runtime.run`. |
| 21.1 Frame number, tick, state hash | Met | `tick`, `hash`, `worldHash`. |
| 21.1 Filtered queries, compact responses | Met | `ids`, `name`, `tag`, `has`, `fields`, `limit`; 1,000,000-character result cap. |
| 21.2 Reset with a seed | Met | `runtime.run {seed}`. |
| 21.2 Step exactly N frames | Met | `ticks` with `stoppedBecause`. |
| 21.2 Timestamp-free action sequence in ticks | Met | `sequence` items with `ticks`, `move`, `look`, `buttons`; format in `formats.md`. |
| 21.2 Query after a step; record and replay | Met | `replay.save` and `replay.play`; hashes sampled (I1). |
| 21.3 Entity exists; transform within tolerance; component values; named animation state; player enters trigger; no uncaught errors; hash matches | Met | Condition subjects `entity`, `count`, `event`, `failed`, `hash`, `worldHash`; `approx` with `tolerance`. |
| 21.3 Frame-time or memory budget not exceeded | Not met | The subjects are `status, var, entity, count, tick, hash, worldHash, failed, event` (error text of an unknown subject); nothing for step time or memory. |
| 21.3 Concise pass or fail with evidence | Met | `passed`, `message`, `actual` per condition. |
| 21.4 `commands.batch` with clear transaction semantics | Met | One revision, one undo step, per-command error, 200 maximum. |
| 21.4 Incremental updates for scripts, component data, asset metadata | Met | `script.write`, `component.set`, `asset.update`. Tilemap cells: N/A. |
| 21.4 Avoid restarting the runtime when a change is hot-reloadable | Not met | Any change needs `runtime.run` again; `runtime.status` reports `stale`. By design and documented. |
| 21.4 Document reset requirements per command | Partly | `stale` flag and descriptions; no per-command table. |
| 21.5 Screenshots at small diagnostic sizes | Not met | Result sizes were 640 by 480; there is no size parameter. |
| 21.5 Metadata with frame number, backend and state hash | Partly | The result keys are `width, height, backend, png, bytes, revision`: backend yes, tick and hash no. |
| 21.6 Agent commands outside the frame-critical loop; defined safe points | Met (headless) | The game advances only on `runtime.step`; inspection runs between steps. The editor loop does not exist yet. |
| 21.6 Instrument command latency | Met | Audit `timing`, `stepMs`, `wallMs`; the exit scenario measured a median of 5.7 ms. |
| 21.6 Diagnostics do not cause frame drops | N/A | No real-time play; not measured. |

### Section 22: MCP relay

| Requirement | Status | Evidence and what is missing |
|---|---|---|
| Implemented commands exposed as MCP tools using their schemas | Met | Tool list generated from the catalog and filtered by scope; both protocol eras (read session: 31 tools; full session: 62 including `relay.pair`). The builder's check with the official SDK client was not repeated by me. |
| Short-lived pairing code | Met | 40 bits, 5 minutes (refused at 5 min 5 s), single use. |
| Authenticated session | Met | Bound to the connection; no token. The label is unauthenticated text. |
| Scopes `read`, `edit`, `run`, `export` | Partly | `export` is accepted but has no commands and is missing from `api.describe`. |
| Human confirmation for destructive actions | **Partly** | H1, M1. |
| Rate limits and message-size limits | Met for sessions | 20 per second (burst 40), 4 MiB, 1,000,000-character results, 2,000,000-character params; the path before the upgrade is not bounded (M4). |
| Session expiry and revocation | Partly | Expiry met (1-minute session ended at 60 s; idle and 120-minute only by unit tests). Revocation ends the channel but not queued work and can be late (M2). |
| Audit log for mutations | Met | Relay and host logs with hashed parameters and no content; not tamper-evident (documented); growth unbounded (M4d). |
| No persistent project data stored by the relay | Met | Only the audit log; no content in it. |
| No AI-provider-specific dependency | Met | No vendor name in `relay/`, `commands/`, `tools/src/headless/` (grep). |
| The editor (host) starts the connection; the relay is a bridge | Met (editor not built) | `retro32 host` connects out. |
| Headless mode usable in local CI without the editor; relay not needed for local runtime tests | Met | `retro32 check` and `retro32 test` need only Node and Chrome; I ran both. |

### Section 27 items touched in Phase 4

Messages schema-validated, size-limited, rate-limited: Met (except M4a). Worker loops ended by watchdog: Met. Runtime memory, entity count and message rate bounded: **Partly** (M3). No arbitrary network access: Met. Pairing authenticated and short-lived: Met. Permissions enforced server-side: Met. Destructive operations require confirmation: **Partly** (H1). Mutating operations auditable: Met.

## 7. The exit scenario

What I ran: `node tools/src/exit-scenario.ts --only 2d --json out/exit-2d.json` (relay, host and MCP server as three processes). Result: **24 of 24 checks passed in 33 s**; 62 tools offered; the agent played 432 ticks with 73 looks at the game; 169 calls, of which 108 were turned away by the rate limit (39 percent of 277 attempts); median latency 5.7 ms; `runtime.run` 488 ms; `test.run` 814 ms. I did not run the 3D game (the `permissions()` section, the approval demonstration and the read-only session checks run there).

What it demonstrates: the tool surface, the relay, the host, the MCP server and the sandbox runner are enough to build, play, test, break, undo and save a game by calls alone, and `retro32 test` and `retro32 check` then work on the saved folder with no relay and no editor. Checks that can fail do exist: with the injected bug the tests fail and say where, `history.undo` heals it, and `retro32 test` on a copy with the bug exits 1.

What it does not demonstrate:
1. **There is no agent.** The "agent" is `tools/src/scenario/*`: hard-coded commands, a hard-coded bug, a bot that plays. The scripts it writes are read from `examples/<id>/scripts/*.ts` (`session.ts:169`). The person who approves is the script typing `y`. `headless.md:166` and `backlog.md:146` say so; the exit criterion ("an external agent can build and verify") is therefore shown for the tool surface, not for an agent.
2. **The last check is circular.** "what the agent saved is exactly `examples/<id>`" (`session.ts:355-367`) compares the output with a folder that earlier `--update` runs produced from the same scripts.
3. **Weak checks.** The audit-leak check looks for only the first non-comment line longer than 40 characters of each script (three lines in the 2D game; `session.ts:316-325`); my own probe checked far more and found nothing (section 4). The screenshot check is a PNG signature, size above 4,000 bytes and a different hash; the evidence says "what they show is not judged". The approval is demonstrated once, in the 3D game, for deleting a file at `project.save`; not for overwriting (the H1 case), `scene.delete`, or `project.open`/`project.create`.
4. **Not a stress of the human controls.** The scenario never pipelines requests past a revoke or floods approvals (M1, M2).

Verdict: the exit criterion is met in the form the plan defined (a scripted client). The backlog item "A real language-model agent run of the exit scenario" (`backlog.md:146`) is the missing piece, and H1 decides what "except for required destructive confirmations" means in practice.

## 8. How I tested

Set-up: Node 22.23.5, `pnpm`, `/usr/bin/google-chrome` (158.0.8127.88) as root with `--no-sandbox`. All programs were started as `node tools/src/retro32.ts <relay|host|mcp|serve|call|test|check> ...` from `/tmp/r32review/` with `TMPDIR=/tmp/r32review/tmp` and `CHROME_PATH=/usr/bin/google-chrome`. I never used `pnpm verify` or `pnpm runner:check`, never wrote inside `/root/retro32`, and contacted nothing but `127.0.0.1` (extra loopback addresses `127.0.0.2` to `127.0.0.77` were used as extra source addresses). One 96 KB tmpfs was mounted under `/tmp/r32review/work/` for the disk-full probe and unmounted afterwards. Every process I started was stopped by its pid (listed in `pids.txt`); at the end `pgrep` found none, no mount was left and the repository was unchanged (`git status --short` empty).

Harness: `lib.mjs` (process wrapper that writes `pids.txt`, relay and host starters, a console reader for the host's prompts, a raw WebSocket client, an MCP stdio client). Probes, one per area (output in `out/`):
- Scopes and frames: `probe-scopes.mjs`, `probe-scopes2.mjs`, `probe-scopes3.mjs`, `probe-deep.mjs`, `probe-mcp-scopes.mjs`.
- Approvals: `probe-approvals.mjs`, `probe-approvals2.mjs`, `probe-flood.mjs`, `probe-flood2.mjs` (7 minutes), `probe-labels.mjs`, `probe-labels2.mjs`, `probe-empty-scene.mjs`, `probe-noterminal2.mjs`.
- Pairing and sessions: `probe-pairing.mjs`, `probe-limits.mjs`, `probe-hostslots.mjs`, `probe-expiry.mjs` (6 minutes), `probe-default-session.mjs`, `probe-revoke-queue.mjs`.
- DoS: `probe-dos-relay.mjs`, `probe-silent-count.mjs`, `probe-slowloris.mjs`, `probe-stdin-mem.mjs`, `probe-batch-cpu.mjs`, `probe-batch-cpu2.mjs`, `probe-inspect-big*.mjs`, `probe-resultcap.mjs`.
- Files: `probe-files.mjs`, `probe-hostile-folder.mjs`, `probe-hostile-folder2.mjs`, `probe-fullsave.mjs`.
- Sandbox: `probe-chrome-flags.mjs`, `probe-sandbox-net.mjs`, `probe-sandbox-budgets.mjs`, `probe-sandbox-budgets2.mjs`, `probe-leftovers.mjs`, `probe-trusted.mjs`, `probe-trusted2.mjs`, `probe-listen.mjs`.
- Confidentiality, invariants, replays: `probe-confidential.mjs`, `probe-invariants.mjs`, `probe-replay-meaning.mjs`, `probe-replay-meaning2.mjs`, `probe-transient.mjs`, `probe-transient2.mjs`, `probe-state-shape.mjs`, `probe-state-parent.mjs`, `probe-misc.mjs`.
- Whole programs: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `node tools/src/exit-scenario.ts --only 2d`, `retro32 test` on four example copies under both runners.

Limits of this review:
- One container, one Chrome, loopback only; Linux only. Chrome's own sandbox was off.
- No language-model agent and no real MCP client product were used.
- Times are from a 4-core machine with other probes sometimes running before or after; the blocked-event-loop numbers (M2) vary with machine speed.
- Items marked "suspected", "reasoned" or "read" were not run.
- I did not read every line of every file; I read all of `commands/src`, `relay/src`, `tools/src/headless`, `tools/src/scenario` and `tools/src/exit-scenario.ts`, the runner page `demo/src/runner.ts`, and the listed documents, and I did not review the Rust inspect addition line by line (I exercised it through `runtime.state`, snapshots and diffs).
