# Phase 4 plan: command API, headless testing and MCP

**Status: in progress (started 2026-12-20).** The result will be in
`../reports/phase-4-report.md` when the phase ends. The text below is the plan as it
was written; the report lists what differs.

Approved by the person on 2026-12-20 ("continue with next phases"; Phase 3 had just been
reported). Scope and exit criterion come from `docs/MASTER_PROMPT.md` sections 19 to 22
and 29.

**Exit:** an external agent can build and verify one small 2D game and one small 3D game
without editor UI clicks, except for required destructive confirmations.

## Objective

One typed command layer that the future editor, automated tests and external agents all
call; a headless mode that runs on a developer machine or in local CI without the visual
editor; and an MCP relay that exposes the implemented commands to an agent with a short
pairing step, permission scopes and a human in the loop for destructive actions.

## Decisions that shape the plan

1. **The sandboxed headless runner comes first.** Before any command can run a project, the
   scripts must run where a hostile one cannot hurt the machine (security model, "What is
   not enforced", item 14). An agent writes the scripts it then runs, so they count as
   code from elsewhere.
   - *Default and only sandboxed runner: headless Chrome.* It runs the same Worker, the same
     lockdown and the same Content Security Policies that the 81 adversarial checks cover,
     on a page that only the runner serves. Chrome starts with a throwaway profile, with a
     capped JavaScript heap, and with a dead proxy that has every address except the
     runner's own port on its bypass list, so even a page that escaped its Content
     Security Policy could not reach another local port or the internet (spiked: a page-level `fetch`
     to a loopback canary was blocked, 0 hits, with `--proxy-server=socks5://127.0.0.1:1
     --proxy-bypass-list="<-loopback>;127.0.0.1:<port>"`).
   - *Not built: a `worker_threads` Worker.* Node gives scripts `import("node:fs")`, `process`
     and the network unless every route is removed one by one, and Node's own documentation
     says that threads and `vm` are not a security boundary. A second, weaker sandbox
     that would need its own adversarial suite is not worth having while Chrome is already
     a requirement of `pnpm verify`. It goes to the backlog with the reasons.
   - *Opt-in, off by default: a trusted in-process runner* (the Phase 3 test path: scripts run in
     the host's Node process with no lockdown). It exists for fast CI runs of a person's
     own projects, is refused unless the person who starts the host passes
     `--allow-trusted-runs`, and is never reachable from an MCP session that the person did not
     grant it to.
2. **Command layer = JSON-RPC 2.0 over any transport.** `protocol/commands/<method>.json` holds
   each command's metadata and JSON Schemas (params, result); `commands/` (new package, no
   Node or browser API) implements the registry, the dispatcher and the handlers. The
   editor of Phase 5 reuses it unchanged.
3. **The project is a document with a revision.** Commands change the document through
   small operations (`set`, `insert`, `remove`, `file`) that carry their own inverse, so
   one mechanism gives atomic batches, dry runs, rollback after a failed validation,
   undo/redo and the command log. The document is valid after every committed
   revision; scripts are compiled when asked (`script.validate`, `runtime.run`).
4. **Destructive means "not undoable with `history.undo`, or overwrites data on disk, or
   discards unsaved work"**: `project.open` and `project.create` with unsaved changes,
   `project.save` over a file that changed on disk since it was read or that the
   session did not read, and `scene.delete`. The agent cannot approve: a destructive call returns a
   confirmation id, the human approves it where the host runs (a terminal prompt, later
   the editor), the agent repeats the call with the id (single use, 60 s, bound to the
   exact method and parameters).
5. **The relay is a bridge.** The agent speaks MCP over stdio to `relay/`; the host (headless
   now, the editor later) connects out to the relay with a short-lived pairing code; the
   host decides the scopes and enforces them again. Both MCP protocol eras are served
   (2026-07-28 stateless and the `initialize` revisions 2025-11-25 and 2025-06-18). The
   relay stores no project data.

## Contracts first

1. `protocol/commands/README.md`: the envelope (JSON-RPC 2.0), error codes and what each
   asks the caller to do, `ifRevision`, revision rules, batch semantics, confirmation
   flow, scopes, limits.
2. One file per implemented command in `protocol/commands/` (metadata, params and result
   schemas, examples) plus `common.json` for shared definitions. `api.describe` is built from
   these files and lists what is implemented and what is planned.
3. `protocol/commands/formats.md`: input sequences (ticks, never wall-clock time), the state
   view of `runtime.state.get`, snapshots and diffs, assertion conditions, replay files,
   test specs.
4. A core operation `inspect` (read-only, between steps) and the Worker messages that carry
   it, added to `protocol/runtime-messages.md` with their validators.

## Architecture

```
agent (MCP client) ──stdio──► relay/            pairing, scopes, rate and size limits, no project data
                                 ▲  WebSocket, opened by the host with the pairing code
                                 │
                       tools/src/headless/      host: project store on disk (confined), CLI, test runner
                                 │
                       commands/                registry, dispatcher, project document, history, batch,
                                 │              assertions, snapshots and diffs, replay recording
                     ┌───────────┴──────────┐
              sandbox runner           trusted runner (opt-in)
   headless Chrome, runner origin       Simulation in the Node process
   page → Worker (lockdown, CSP)        (no lockdown)
   WASM core + scripts
```

## Implementation order (vertical slices; each ends with tests and a commit)

1. **State inspection and the sandboxed runner.** Core `inspect` operation (Rust),
   `Simulation.inspect`, the `inspect` Worker message, log lines with a tick, a bounded log
   of trigger and animation events; the runner page and its server (`dist/headless/`); the
   Chrome driver with the egress block; a small adversarial group for the runner (loop, memory
   bomb, network probes against a canary, escape probes) and a determinism check (the
   same replay gives the same hashes in the runner and in the trusted path).
2. **Command contract and document.** Schema subset validator (checked against Ajv),
   registry, dispatcher (scopes, revisions, confirmation, audit, latency), document and
   operations, history, batch, canonical writer. In-memory only.
3. **Document commands.** `project.*`, `scene.*`, `entity.*`, `component.*`, `asset.*`,
   `script.*`, `history.*`, `commands.batch`, `api.describe`.
4. **Runtime commands.** `runtime.run`, `reset`, `stop`, `step`, `input.inject`,
   `state.get`, `snapshot`, `diff`, `logs`, `errors`, `metrics`, `screenshot`, `assert`,
   `replay.record`, `replay.play`, `test.run`.
5. **Host and CLI.** Disk store with path confinement, atomic writes, `retro32 describe | call |
   serve | test | host`; `pnpm retro32`.
6. **MCP relay.** Stdio MCP server for both protocol eras, WebSocket bridge to the host,
   pairing, session expiry and revocation, scopes, rate and size limits, audit log.
7. **Exit scenario.** A scripted MCP client (not a language model) builds and verifies a 2D and
   a 3D game using only tools, with one destructive confirmation by a simulated human;
   command latency measured.
8. Documentation, ADRs 0009 to 0011, security model and architecture updated, review by an
   independent agent, `pnpm verify`, fresh clone check, report.

## Files and modules expected to change

- Rust: `core/crates/engine/src/{script.rs,inspect.rs (new)}`; the FFI is unchanged (ABI 3).
- `scripting/src/{simulation,host,messages,worker,worker-port}.ts`; `protocol/runtime-messages.md`.
- New: `commands/` (package `@retro32/commands`), `relay/` (package `@retro32/relay`),
  `protocol/commands/`, `demo/runner.html` and `demo/src/runner.ts`, `tools/src/headless/`.
- Moved: `tools/src/project-validate.ts` to `protocol/src/` (the commands and the tools both
  need it; subpath export, no browser import).
- `tools/src/{build-demo,runtime-build,adversarial}.ts`, root `package.json`, `docs/*`.

## Tests to run

- Rust: `inspect` unit tests (shape, filters, paging, byte budget, hostile requests).
- Schema validator against Ajv on a corpus; every command file valid and its examples valid.
- Document: random operation sequences, undo to the start gives the original, redo gives
  the result; batch atomicity; revision conflicts; confirmation single use and binding;
  scopes; audit entries; `__proto__` and path escapes rejected.
- Runtime commands on both sample games: same replay, same hash, in the sandbox runner and in
  the trusted path; assertions with passing and failing evidence; snapshot and diff.
- Relay: pairing (wrong, expired, reused, brute-force attempts), scopes, rate and size limits,
  expiry, revocation, both MCP eras, malformed lines, no project data on disk.
- Browser: hostile scripts and probes through the runner; Chrome crash and recovery.
- `pnpm verify` stays green; a fresh clone passes.

## Assumptions

- One open project and one runtime session per host; commands run one at a time.
- The project stays one `project.json` plus `scripts/*.ts`; the multi-file layout of section
  23 stays in the backlog.
- `asset.import` accepts built-in sources only; files come with the asset pipeline.
- Chrome for Testing 158 or a Chrome of the same generation is available, as for `pnpm verify`.
- The MCP specification revisions were read on 2026-12-20 from modelcontextprotocol.io.

## Risks and decisions to state in the report

- The sandbox is Chrome's: with `--no-sandbox` (needed as root in a container) Chrome's own
  sandbox is off and only the layers of Phase 3 plus the egress block remain.
- Only Chrome has been tried; nothing here was run on another browser or a real device.
- Script-private fields are not part of the state hash, snapshots or diffs.
- MCP clients differ; only a scripted client written from the specification was tested.
- Dependency added: `ws` (MIT, no dependencies, 159 KB) for the relay's WebSocket server.
- Not in Phase 4: `project.export`, sprite, tilemap, mesh, character and animation commands
  (Phases 6 and 7), real-time `runtime.pause`, file import and baking of assets.
