# ADR 0010: Games run for the command API in headless Chrome, with the network blocked

- **Status:** accepted (part of the Phase 4 plan the person approved on 2026-12-20; open to revision at review)
- **Date:** 2026-12-20
- **Deciders:** implementing agent, within the approved plan

## Context

`runtime.run`, `runtime.step` and `test.run` have to run a project's scripts. An
agent writes the scripts it then runs, so they are code from elsewhere. The
security model listed "scripts run unsandboxed in Node" as a gap that Phase 4
must close before agents are offered a way to run games (item 14). Chrome is
already required by `pnpm verify` (golden images, adversarial suite).

## Decision

1. **The default and only sandboxed runner is headless Chrome.** It loads a
   runner page that only the runner's own server serves (loopback, host check,
   `GET`/`HEAD` only, the same path rules and security headers as the play
   servers), which starts the same script Worker, with the same lockdown and the
   same Content Security Policies as the play page. One browser context per run.
   The state is read through the core's `inspect` operation, which the Worker
   exposes as a validated message (`protocol/runtime-messages.md`), and the driver
   checks everything the page reports against a shape before it uses it.
2. **Chrome is started so that it cannot reach anything else.** A throwaway profile,
   a capped JavaScript heap (`--max-old-space-size`; it caps JavaScript objects, not
   `ArrayBuffer` memory, so the host also polls the script Worker's heap and buffer memory
   four times a second and ends a game over 512 MB, which can be overshot for a moment by a
   burst inside one step), background networking,
   sync and component updates off, and a proxy that nobody listens on
   (`socks5://127.0.0.1:1`) with a bypass list that holds only the runner's port
   (`<-loopback>;127.0.0.1:<port>`; loopback addresses are taken off the implicit
   bypass list). A page that escaped its Content Security Policy still could not
   reach the internet or another local port.
3. **Time and size are bounded** by a wall-clock budget per call (`maxMs`), the
   Phase 3 limits inside the Worker, and caps on what a call may return.
4. **A trusted in-process runner exists, off by default.** It runs the scripts
   in the Node process with no lockdown, for fast runs of a person's own projects.
   It needs `--allow-trusted` on a command a person runs on their own project (`serve`,
   `call`, `check`, `test`) **and** the call to ask for it (`runner: "trusted"`, `--runner trusted`)
   (in `serve` any caller of that session can send the parameter, so the flag is the
   real gate); `retro32 relay`, `host` and `mcp` refuse the flag and a session that comes through
   the relay never gets it.
5. **Not built: a `worker_threads` runner.** Node gives a Worker `import("node:fs")`,
   `process` and the network unless every route is removed one by one, and
   Node's own documentation says that threads and `vm` are not a security
   boundary. A second, weaker sandbox with its own adversarial suite is not
   worth having while Chrome is already a requirement.

## Alternatives considered

| Option | Pros | Cons |
|---|---|---|
| `worker_threads` with the Phase 3 lockdown | No browser, fast start | Not a boundary: `process`, `node:` imports and the network need removing one by one; a second sandbox to attack and maintain |
| A V8 isolate library (`isolated-vm`) | Real isolation, no browser | Native dependency per platform; a different host than the one games ship with |
| A JavaScript interpreter in WebAssembly (QuickJS) | Portable | Different semantics and speed from the browser engine that runs the game; a second determinism story |
| A container per run | Strong isolation | Not portable to a developer's laptop or Windows; heavy for a 100 ms test |
| Only the trusted runner | Fastest | Any script an agent writes could read files or open sockets |

## Consequences

- Chrome is required for `runtime.*`, `replay.play` and `test.run`; `retro32 check`
  and the document commands do not need it. A Chrome that cannot start is
  reported as `RUNNER_UNAVAILABLE`.
- The first run of a session takes about half a second to a second to start
  Chrome (`runtime.run`: 460 to 1,030 ms in the exit scenario); later runs reuse
  the browser. A test is about a quarter of a second to a second.
- In the development container Chrome runs as root, so its own sandbox is off
  (`--no-sandbox`) and only the layers above remain. That case is the one tested.
  A machine where Chrome's sandbox can be on has one more layer; that has not been run.
- A game whose files are over 16 MB (a project of three-byte characters can be, below the
  document's character limit) is refused before Chrome starts, with the file and what to do.
- Ctrl-C and `kill` end `retro32` after closing Chrome and removing its profile folder
  (measured with a game running: 1.1 s, nothing left).
- Determinism holds across runners: every replay of both sample games gives the
  same state hash at every checkpoint in the sandbox runner and in the trusted
  runner.

## Verification

`pnpm runner:check` (equivalence of the two runners, reads, the hostile scripts
of the Phase 3 suite as the command API runs them, a canary server that must see
no request from a game or from a page that is not under any policy, the runner's
own server, and what is left after `close`), `tools/src/headless/runner.test.ts`,
and the exit scenario. Results are in `docs/reports/phase-4-report.md`.
