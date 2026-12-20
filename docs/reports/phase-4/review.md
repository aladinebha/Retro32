# Independent review of Phase 4 (command API, headless runner, relay and MCP)

**Who reviewed.** A separate Claude agent, started with no memory of how Phase 4 was
built. It had the repository read-only, the master prompt's sections 18 to 22 and 29, and
one instruction: find the ways past the boundaries (scopes, approvals, the project folder, the
sandbox runner, the relay), check every claim the documents make, and prove what it
reports. It wrote its probes in a scratch directory outside the repository (they were not
kept; the output paths in its report, `out/...` and `probe-...`, refer to that directory) and
changed nothing in the repository. This is a second pair of eyes from the same family of
models, **not a human security audit and not a professional penetration test**. It found a
high-severity problem that the author's own tests had not, which is the reason to keep
the practice; it can have missed others.

The reviewer's complete report is kept unchanged in
[`review-original.md`](review-original.md). This file is the author's answer: what
was done about each finding, with the commit and the test.

**Scope.** `commands/`, `relay/`, `tools/src/headless/`, `tools/src/scenario/`,
`tools/src/exit-scenario.ts`, the runner page `demo/src/runner.ts`, and the claims in
`docs/security-model.md`, `docs/headless.md`, `docs/commands.md`, ADRs 0009 to 0011 and
`protocol/commands/`. The Rust `inspect` addition was exercised through the commands, not
read line by line.

**Result.** 27 findings: **1 high, 4 medium, 13 low, 9 informational**. The boundaries
that matter most held under every probe: scopes (checked three times, also inside
batches), approval binding, the pairing limits, the sandbox's network cut-off, confinement
of the project folder and confidentiality of the audit logs. The high finding was that a
session with the `edit` scope could replace every script, empty every scene and save it
to disk with no approval, while three documents said such a save asks a person. Every
finding has a disposition below: 20 were **fixed** (19 in code, each with a test or a measured
check; the 20th, I4, by writing the report and updating `STATUS.md`), 2 only **partly** (M4: two of its four
parts, the unauthenticated host side of the relay and the global pairing allowance, are accepted and
documented; I5: still no language-model agent) and 5 were **documented** with no change in
behaviour (L3, L11, I1, I6, I8). The reviewer also found 21 sentences in the documents that were
false or too strong; all were corrected.

## Findings

Severity is the reviewer's. "Fixed" names the commit and the test that fails without the change.

| # | Finding | Severity | Disposition | Evidence |
|---|---|---|---|---|
| H1 | `project.save` asked only for foreign or unread disk state and for file removals, so an `edit` session could replace scripts and empty scenes (`entity.delete`, also in a batch; `scene.delete` asked, deleting its entities one by one did not) and save with no prompt. Three documents said otherwise. | High | **Fixed** (`635817e`). A save that would lose content asks a person: entities, scenes, assets or prefabs that the folder has and the project does not, a `project.json` under half its size, a file under half its size. One request names every reason (overwrite, deletions, losses) and is bound to the text the person saw. A save that only adds or changes never asks. | `commands/src/losses.test.ts` (7); `tools/src/commands.test.ts` "a save that would lose content asks a person once, says everything it loses, and the approval covers only what was shown"; `commands/src/dispatcher.test.ts` "an approval holds only for what the person saw..." |
| M1 | One session could open unlimited distinct approval requests; the console prompted for each, and while a prompt was open every typed line was the answer, so `sessions` and `revoke` could not be used. Prompts did not name the target; answers were not bound to a request. | Medium | **Fixed** (`635817e`). At most 3 requests wait per session (the fourth is denied at once and never shown), the console queues at most 8 and shows one at a time with its id, session, summary and the call, `y <id>` names a request, and `revoke`, `sessions`, `pair`, `help` and `quit` work while a prompt shows. Remaining race: a bare `y` typed at the moment a different request replaces the one on screen answers the new one (security model, "What is not enforced" 3). | `dispatcher.test.ts` "one session cannot bury the person in requests: three wait at a time, the rest are denied at once and never shown", "a request that was denied without asking a person says why, and cancelling a session denies what it had waiting"; `relay-cli.test.ts` "the host console shows requests one at a time with the call they are about, and takes console commands and stray lines without answering", "revoking a session at the console, while one of its requests is showing, takes all of its requests off the screen and ends its work", "an agent cannot bury the person in requests..." |
| M2 | Revocation was late and did not cancel queued work. One `commands.batch` of 200 `script.write` blocked the host's event loop about 10 s; requests queued before `revoke` still ran, including `project.save`. | Medium | **Fixed** (`635817e`). A session ends through an abort signal: its waiting approvals are cancelled, calls queued for it are refused at their turn and each command inside a running batch checks it; a batch yields to the event loop every 20 ms, so the console and other sessions are served during a long batch. No per-session CPU budget exists (backlog). | `dispatcher.test.ts` "a session that has ended takes its queued calls with it, and a batch that is running stops with nothing committed", "a long batch gives the process a turn between commands..."; `relay-cli.test.ts` "revoke stops what a session has queued: a long batch is cut short between commands, and a save sent behind it does not run" (the audit log shows `PERMISSION_DENIED`) |
| M3 | The heap cap covers only the JavaScript heap: 2.5 GB of `ArrayBuffer`s were allocated with no cap hit. | Medium | **Fixed** (`07eb7de`). The host polls the Worker's heap and buffer memory four times a second (`Runtime.getHeapUsage`) and ends a game over 512 MB, saying so. A burst inside one step can overshoot for a moment: measured, a script adding 64 MB per step was stopped at 833 MB against the 512 MB limit and 641 MB against a 600 MB limit, in 526 ms. Documented (security model, "What is not enforced" 7). | `pnpm runner:check` rows `adv-buffer-bomb` (stopped after 700 ms, the next game on the same Chrome runs); probe: peak Chrome resident memory 1,500 MB, no Chrome left after close |
| M4 | Unauthenticated denial of service at the relay: (a) sockets before the upgrade were counted by nothing; (b) anyone can fill the 64 host slots; (c) 30 wrong codes a minute from any addresses block all pairing; (d) blocked attempts grew the audit log without bound. | Medium | **(a) and (d) fixed, (b) and (c) documented** (`07eb7de`). Every socket is counted from accept (256 + 64, 16 + 8 per address), header and request timeouts of 10 s, a socket silent for 10 s is dropped; refused connections and blocked attempts are logged as one line per 10 s with a count of what was left out; 4 hosts per address. (b) Registering as a host needs no secret: a stranger gets no access to a project but can use the slots (4 per address, 64 in all). (c) The global 30 a minute is kept, so a client with six or more addresses can stop pairing while it keeps sending wrong codes; both are accepted for a relay on the person's own machine and are in the security model and the backlog. | `relay.test.ts` "sockets that say nothing are counted from the start and dropped...", "one address may have only so many hosts on the relay", "a flood of attempts from a blocked address writes one audit line, then one more that says how many it left out" |
| L1 | A save that ran out of disk or crashed was not atomic: new `project.json` with old scripts, a leftover temporary file, and a confusing request on the next save. | Low | **Fixed** (`635817e`). All temporary files are written first (`project.json` last), temporaries are removed and the error says that the files that were there are unchanged; then the renames. A crash in the middle of the renames could still leave a mixture (said so). | `tools/src/commands.test.ts` "a save is all or nothing for the files: when writing fails, no file has been replaced and no temporary file is left behind" |
| L2 | `printable()` left invisible and bidirectional characters (U+061C, U+2800, U+3164, U+FFA0, soft hyphen, variation selectors) in labels shown on the host console. | Low | **Fixed** (`c53efb1`). Control, format, separator, private-use, unassigned and surrogate categories, plus Braille blank, Hangul fillers, Khmer vowels, Mongolian and other variation selectors, the combining grapheme joiner and the object replacement character, become spaces. | `relay/src/printable.test.ts` (3) |
| L3 | MCP `notifications/cancelled` only dropped the response; the command still ran. ADR 0011 said it was honoured. | Low | **Documented** (`47d590b`). ADR 0011 item 8 now says the answer is dropped and the command is not interrupted. | |
| L4 | A hostile folder: a whole file was read before its size was checked (a 600 MB script cost 547 MB of memory); a script that is not valid UTF-8 was rewritten with U+FFFD on save without approval. | Low | **Fixed** (`635817e`). `stat` before read; strict UTF-8 (a file that is not valid UTF-8 is refused with its name, because saving would change its bytes). | `tools/src/commands.test.ts` "files that cannot be read as the project means them are refused before they are read: too large, or not UTF-8..." |
| L5 | `SIGINT`/`SIGTERM` left Chrome profile folders behind and the process ended by `exit(130)` after 3 s; `serve` and `mcp <folder>` ignored the abort signal. | Low | **Fixed** (`36cac21`). Every host registers what it must close; the entry point closes it one second after the signal and ends with 130. Measured with a game running in real Chrome: before 3.5 s with two folders left, after 1.1 s with nothing left, for SIGTERM and SIGINT. | `pnpm runner:check` group `signals` (4 rows) |
| L6 | A pairing refused because the host already had 4 sessions still burned the code. | Low | **Fixed** (`07eb7de`): the code is looked at without being used until a slot is free. | `relay.test.ts` "a host that is full does not use the pairing code up: the same code works once a session has ended" |
| L7 | `relay.pair` with a wrong code closed the working session first and then said no code had been given. | Low | **Fixed** (`07eb7de`): the new session is made first and the old one closed only when it works. The tool is still offered when the server started with `--code` (it lets a person pair again); a failed pairing now answers `PAIRING_FAILED` with the relay's own explanation and nothing else changes. | `relay.test.ts` "a wrong code given to a link that is paired leaves the working session as it was; a good one replaces it" |
| L8 | Unbounded line buffering on standard input and in the host console (400 MB without a newline raised memory to 577 MB before the limit was reported). | Low | **Fixed** (`07eb7de`). `boundedLines` stops buffering at the limit and discards the rest of the line. The host console still reads with `readline`, whose line is bounded by what a person types. | `relay/src/lines.test.ts` (6) |
| L9 | A request nested about 5,000 deep overflowed the stack in `JSON.stringify` at the relay. | Low | **Fixed** (`07eb7de`): the size of the received frame is used, and a nesting failure is answered `INVALID_PARAMS`. | `relay.test.ts` "parameters nested thousands of levels deep are answered with an error, not passed on, and the session goes on" |
| L10 | The document accepts 8,388,608 characters but the runner page read 4 MiB, so `runtime.run` failed with no reason. | Low | **Fixed** (`36cac21`). The page accepts 16 MiB, the command layer refuses a larger game before Chrome starts and names the file; a test keeps the two numbers equal. (A project of three-byte characters can exceed 16 MB below the document's character limit.) | `commands/src/runner.test.ts` (2), `tools/src/headless/limits.test.ts` |
| L11 | Entity ids are reused after `project.save` and `project.open`; the API text said "never reused". | Low | **Documented** (`c53efb1`). The text now says: not given out again while the project stays loaded; after save and open, numbers above the highest one left can be used again. Persisting the next id is in the backlog. | `pnpm gen:commands` drift test |
| L12 | With no terminal (`serve`, `call`, `mcp <folder>`) an approval stayed pending and the agent was told it stays open for 60 s. | Low | **Fixed** (`635817e`). Denied at once with a note that says there is no terminal. | `cli.test.ts` "serve without a terminal never approves, and --yes is the person saying yes to everything"; `relay-cli.test.ts` "without a terminal a local MCP server says that it cannot ask a person" |
| L13 | Windows device names (`con`, `aux`, `nul`, `com1`, `lpt1`, `prn`) accepted as file names. Suspected only. | Low | **Fixed** (`36cac21`): refused as a file or folder name, with or without an extension. Not run on Windows. | `commands/src/document.test.ts` "files: kinds, limits and the rule that a script asset needs its file" (eleven device names refused, six near misses accepted) |
| I1 | Replay and test hashes are sampled every 60 ticks, so a short deviation between checkpoints passes. | Info | **Documented** (`47d590b`): `formats.md` and the `replay.play` description say it; a denser mode is in the backlog. | |
| I2 | A test with no conditions passes. | Info | **Fixed** (`47d590b`): `test.write` returns `checks` and a warning, `test.run` reports `checks` per test and a note, `retro32 test` prints it. It still passes. | `runtime-commands.test.ts` "a test with no conditions says so when it is written and when it is run, because it passes whatever the game does" |
| I3 | `retro32 host --allow-trusted` accepted and ignored; the agent-facing error pointed at it; the plan calls the flag `--allow-trusted-runs`. | Info | **Fixed** (`c53efb1`): `relay`, `host` and `mcp` refuse the flag with a usage error; the error text says which commands take it. The plan is left as written; the report lists the deviation. | `cli.test.ts` "--allow-trusted is refused for relay, host and mcp: an agent that arrives through them never gets the unprotected runner" |
| I4 | The Phase 4 report did not exist and `STATUS.md` was stale. | Info | **Fixed** at close-out (report and STATUS written). | |
| I5 | The exit scenario is a script and its last check is circular; the leak check looked at one line per script. | Info | **Partly fixed** (`47d590b`): the leak check looks for every script line of 30 characters or more in both logs; the last check is labelled as repeatability. **Not fixed:** no language-model agent was used, and the scenario's screenshot check does not judge what a picture shows. | exit scenario, group `session` |
| I6 | The host listens on a random loopback port while a game runs; the guide said it binds to nothing. | Info | **Documented** (`47d590b`, `headless.md`, security model "What is not enforced" 11). | |
| I7 | `api.describe` lists implemented commands only (the plan says planned ones too) and its `scopes` has no `export`. | Info | **Fixed** (`c53efb1`): a convention line says that unlisted commands do not exist yet. The plan is left as written. | `pnpm gen:commands` drift test |
| I8 | `project.open` loads a project with problems; "valid after every committed revision" holds from the first change. | Info | **Documented** (`47d590b`, ADR 0009 item 4). | |
| I9 | A `read` session could change shared runtime state (`runtime.logs` with `clear`, `runtime.snapshot`). | Info | **Fixed** (`c53efb1`): both need the `run` scope. | `tools/src/commands.test.ts` "a read-only session can look at everything and change nothing..."; `tools/src/runtime-commands.test.ts` "the scopes decide who may start, step and read a game" |

## Claims in the documents that were false or too strong

The reviewer checked every claim it could against the code and found 21 that were false, too
strong, incomplete or inconsistent (D1 to D21 in `review-original.md`, section 5). All were
corrected in `47d590b`, apart from two kept on purpose and listed in the report as deviations
from the plan: the plan's flag name (`--allow-trusted-runs`) and its sentence that `api.describe` lists
planned commands; the plan is the text that was approved, so it is left as written.

## What the reviewer checked and found sound

Scopes (also in batches, with odd method names and through the relay's table), approval
binding (single use, method, parameters, revision, session), forging a prompt through
labels (control characters and escape sequences), the pairing limits and single use, the
Chrome flags and the network cut-off (a canary server saw nothing), confinement of the project
folder (links, `..`, names), confidentiality of the audit logs (hashes only, no content), the
trusted runner never offered through the relay, equal hashes in both runners for the four
examples, and 33 of the documents' claims it ran (list in `review-original.md`, section 4 and 5).

## Limits of the review

One container, one Chrome, loopback only, Linux only, Chrome's own sandbox off. No language-model
agent and no MCP client product. The 660 s request timeout, the 30 and 120 minute session limits, 256
total connections, `wss://`, terminal approval on Windows, and a distributed pairing guesser were not
run. The reviewer did not read every line of every file. After the fixes above the author
re-ran the affected tests, `pnpm runner:check` and the full `pnpm verify`; the reviewer did not
review the fixes.
