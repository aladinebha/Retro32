# Headless mode, the command line and agents

Everything the editor of Phase 5 will do to a project is a **command**
(`entity.create`, `script.write`, `runtime.step`, ...). The commands are
defined once, in `commands/`; the reference is [`commands.md`](commands.md)
(generated; `pnpm gen:commands`) and `retro32 describe` prints the same from
a terminal. This page is about the ways to call them without an editor:

| You want to | Use | Needs |
|---|---|---|
| check a project, or run its tests in a script or a CI job | `retro32 check`, `retro32 test` | Node 22, Chrome |
| call one command from a shell script | `retro32 call` | same |
| drive a project from your own program over JSON-RPC | `retro32 serve` | same |
| let an AI agent work on a project on **this machine** | `retro32 mcp <folder>` | an MCP client |
| let an AI agent work on a project **through a relay**, with you approving | `retro32 relay`, `retro32 host`, `retro32 mcp --relay` | an MCP client |

Run `pnpm retro32 help` for the options. All commands are `node
tools/src/retro32.ts ...`; the examples below write `retro32` for that.
Exit codes: **0** everything passed, **1** something failed (a test, a
validation), **2** it could not run (bad usage, no Chrome, no project).

## Local CI: `retro32 check` and `retro32 test`

```
retro32 check examples/crystal-rush      # opens the project, validates it, compiles its scripts
retro32 test  examples/crystal-rush      # runs tests/*.test.json and replays/*.json
```

`test` runs every test file and every replay of the project and prints one
line each (`pass`/`FAIL`, time, ticks, and for a failure the step, the tick and
what was found). A project with no tests or replays is an error unless you
pass `--allow-empty`. `--json` prints the same as JSON. This is how
`pnpm examples:test` runs the examples that have tests (ten projects); no relay, no editor, no network.

Games run in the **sandbox runner** by default: headless Chrome, the same
script Worker, lockdown and Content Security Policies as the play page,
a throwaway profile, a capped JavaScript heap with a memory watchdog (a game
that holds more than 512 MB of script memory, buffers included, is stopped; the
check runs four times a second, so a burst inside one step can overshoot for a
moment), and a proxy setting that leaves
only the runner's own loopback port reachable (so even a page that got out of
its policy could not reach the network or another local port). Chrome is found
the way the other browser tools find it (`CHROME_PATH`). The **trusted
runner** runs the scripts inside the Node process with no protection at all; it
is meant for fast runs of projects you wrote, and it is off unless you pass
`--allow-trusted` and then `--runner trusted`. Both runners give the same
hashes (checked for every replay of both sample games by `pnpm runner:check`).

## One command: `retro32 call`

```
retro32 call project.outline --folder examples/coin-run
echo '{"scene":"level-1"}' | retro32 call scene.get - --folder examples/coin-run
```

The result is JSON on standard output. The call opens the project from the
folder first, runs the one command, and the process ends. It is for reads and
one-off checks (`project.validate`, `project.outline`, `entity.list`,
`script.validate`). A change made by `retro32 call` is **not** kept: each call
is its own process and `call` does not save. To edit a project from a program,
keep one process open with `retro32 serve <folder>`, which speaks JSON-RPC 2.0
(one message per line on standard input and output) and ends with
`project.save`; or use the MCP server or the host below.

`history.undo` takes back the newest change of the one who asks, and never the work of somebody else. `dryRun: true` lists every place that a command
would change, with what is there and what would be there.

A project folder has `project.json`, and a file for every scene, dialogue and prefab ([ADR 0032](adr/0032-a-project-in-many-files.md)). An older project is
converted when it is opened; the first save keeps its files in `before-version-1/`.

## Approvals

A few commands need a **person** to approve them: saving when the folder holds
something this session has not read or that changed on disk since, saving when that
deletes files from the project folder, saving when it would lose content (entities,
scenes, assets or prefabs that the folder has and the project does not, or a file that
becomes less than half its size; one request names every reason, and says how much it leaves out when the text is longer than 800 characters), opening or creating
a project while the open one has unsaved changes, and deleting a scene. A save that only
adds or changes things never asks. The command answers `CONFIRMATION_REQUIRED`
with a request id and changes nothing. Where the CLI runs, it asks the person
at the terminal:

```
retro32 asks for approval [c-3f9a2b1c07de] (project.save, session relay:s-1b2c... "agent (crystal-rush)"):
  delete 1 file from the project folder "crystal-rush" that this project no longer has: scripts/notes-draft.ts
  call: {}
Approve? [y/N]
```

and the agent repeats the exact call with `"confirmation": "<id>"`. A request
is single use, bound to the method, the parameters, the project revision, the
session and the text the person was shown, and lives 60 seconds (300 seconds in
the host console). A session can have 3 requests waiting; a fourth is denied at
once and never shown. A request a person denied stays denied: asking again returns
the same id, state `denied`, and the words "do not ask again unless the person tells
you to". With no terminal (CI, a pipe) every approval is denied the moment it is asked,
and the error says so; `--yes` approves everything, which removes the person from the
loop and is only for your own CI. The prompt text is sanitised (control, format,
separator, private-use and unassigned characters and a list of blank-looking letters
become spaces) so that a file name cannot forge a second prompt. The agent cannot
approve its own request: the approval path is not a command.

## An agent on this machine: `retro32 mcp <folder>`

Register it as a stdio MCP server in your client:

```
node /path/to/retro32/tools/src/retro32.ts mcp /path/to/my-game --scopes read,edit,run
```

The tools are the commands the session may call (their descriptions come from
the command reference), plus nothing else: no file, shell or network tool. The
project is opened at start; approvals are asked at the terminal that started
the process, or denied if it has none. The server speaks both MCP eras
(2026-07-28 stateless; `initialize` with 2025-11-25, 2025-06-18, 2025-03-26 or
2024-11-05).

## An agent through a relay, with you at the host

When the agent and the project are not in the same place, or when you want one
console that shows every approval, use three programs:

1. `retro32 relay` listens (default `127.0.0.1:7600`) and passes messages. It
   keeps no project data and writes nothing to disk except an audit log if
   you give `--audit-log`.
2. `retro32 host --relay ws://127.0.0.1:7600 /path/to/my-game --scopes read,edit,run`
   keeps the folder on the relay and prints a **pairing code** such as
   `4NFM-28Y8`. The host is where approvals appear, one at a time; the prompt says
   how many more are waiting. Its console accepts `y` or `n` (and `y <request id>`)
   for the request showing and, at any time, `pair [scopes] [minutes]` (a new code;
   never more scopes than `--scopes`), `sessions`, `revoke <id>`, `help` and `quit`.
3. The agent's client starts `retro32 mcp --relay ws://127.0.0.1:7600 --code 4NFM-28Y8`
   (or sets `RETRO32_PAIRING_CODE`; without a code the server offers a
   `relay.pair` tool the agent calls with the code you tell it).

A pairing code is 8 characters of an alphabet without look-alikes (40 bits),
valid 5 minutes, single use, and only one is valid per host at a time. The
relay answers five wrong codes a minute from one address and refuses the sixth. A session lasts at
most 120 minutes, ends after 30 idle minutes, and ends when you type
`revoke <id>` or leave the host: the requests it has waiting for approval are
cancelled, calls it has queued are refused when their turn comes, and a
`commands.batch` it is running stops after the command it is in. The **host decides the scopes** and checks
them again; so does the relay, before the host sees a call (a `commands.batch`
is checked command by command; an unknown method is refused). A session never
gets the trusted runner (`retro32 relay`, `host` and `mcp` refuse `--allow-trusted`).
The host connects out to the relay and listens for nothing from the network; while a game runs it
does listen on `127.0.0.1` on a random port, for the Chrome it started (see
[the security model](security-model.md#what-is-not-enforced)).
`ws://` is accepted only for this machine; anything else needs `wss://` (or
`--allow-insecure`, and then the traffic and the codes are readable on the
network). The relay refuses browser origins that are not allow-listed.

Limits per session: 4 MiB per message, 20 requests a second (bursts of 40), 16
in flight, 660 s per request, 4 sessions per host. A call turned away for rate
carries `retryAfterMs`; the client waits and repeats. The logs
(`--audit-log` of the relay and of the host) list calls with method, scope,
result code, revisions, timing and a **hash** of the parameters, never their
content.

## What an agent can do, and how it finds out

An agent that has only the tools can learn everything it needs from them:
`api.describe` (commands and conventions), `project.schema` (every field of
every component, setting and asset), `script.getApi` (the TypeScript
declarations of the script API). It builds with `commands.batch` (one atomic
change, one undo step, `ifRevision` to refuse a stale change), looks with
`runtime.state` and `runtime.screenshot`, plays with `runtime.step` (inputs are
ticks, never wall-clock time, so a run is repeatable), asserts with
`runtime.assert`, records with `replay.save`, writes tests with `test.write`
and runs them with `test.run`. When a game has saved, `runtime.run` with `goOn`
goes on there, with `from` it begins at a chapter (see [progress.md](progress.md)), and `runtime.saved` gives what a test or a replay begins from
(see [saving.md](saving.md)). Formats: [`protocol/commands/formats.md`](../protocol/commands/formats.md).

## The exit scenario

`pnpm exit-scenario` (the last step but one of `pnpm verify`) is the proof that this
works end to end. It starts a relay, a host and an MCP server as three
processes and plays the agent through the MCP tools only: builds a 2D game
(Star Catcher) and a 3D game (Crystal Rush), plays each to a win, records a
replay, writes and runs tests, breaks a script on purpose and undoes it, saves,
and in the 3D session asks to delete a file so that the host console shows an
approval. Then it runs `retro32 check` and `retro32 test` on the saved folders
as CI would, checks that a copy with the bug fails with exit code 1, that a
read-only session and the relay refuse more than they should, that the audit
logs hold no script text (every script line of 30 or more characters is looked for),
and that a repeat run saves exactly the files kept in `examples/star-catcher` and
`examples/crystal-rush`. That last check shows the run is repeatable, not that the
games are good: the scenario types the scripts it writes from those same folders, and
`--update` is how they were produced in the first place. `--update` takes the new
files into `examples/`; `--keep` keeps the working folder; `--only 2d|3d`
runs one game; `--json file` writes the numbers.

The agent in it is a program, not a language model, and the person who
approves is the script typing `y`. Results are in
[`reports/phase-4-report.md`](reports/phase-4-report.md).

## Not verified

- A terminal approval on **Windows** (the code asks `\\.\CONIN$`); it was
  written, not run.
- Any MCP client other than the scripted one and the official TypeScript SDK
  client (a scratch check with v1.32.3 over stdio: tool list, calls, errors).
  No AI product was tried.
- Browsers other than Chrome 158; machines other than the Linux container used
  for development. Chrome's own sandbox is off in that container (it runs as
  root), so the runner's `--no-sandbox` case is the one that was exercised.
- A relay on a network. All runs used `127.0.0.1`.
