# ADR 0011: A relay that passes messages, pairing codes, scoped sessions, and an MCP server on the agent's side

- **Status:** accepted (part of the Phase 4 plan the person approved on 2026-12-20; open to revision at review)
- **Date:** 2026-12-20
- **Deciders:** implementing agent, within the approved plan

## Context

Section 21 and 22 of the master prompt ask for an MCP relay so that an external
agent can work on a project that lives in the editor (or, for now, in a headless
host): a short-lived pairing code, an authenticated session, scopes enforced on
the server side, a human confirmation for destructive actions, rate and message
size limits, expiry and revocation, an audit log of mutations, **no persistent
project data in the relay**, no dependency on one AI provider, a connection that
the editor or host starts, and a headless mode that works in local CI without
the editor. A browser page cannot listen for connections, and a person's laptop
usually cannot be reached from outside, so neither side can call the other
directly.

## Decision

1. **Topology.** Three programs, and the two ends both connect *out* to the
   middle. `retro32 relay` listens (loopback by default). `retro32 host` (the headless
   host; the editor later) connects to it, owns the project and the people, and
   shows the pairing code and the approvals. The agent's side is `retro32 mcp
   --relay`, an MCP server over standard input and output that connects to the
   relay with the code. The relay forwards JSON-RPC requests from a session to its
   host and the answers back, and keeps nothing: no project data, no files, no
   history (the relay's code has no write to disk except an optional audit log
   that holds hashes).
2. **Wire protocol `retro32-relay/1`.** WebSocket, JSON text frames, one parser per
   direction that refuses anything unknown (extra keys, wrong types, oversize).
   The clients use the platform's `WebSocket`, so the same client code runs in a
   browser. The only dependency is `ws` (MIT) for the server, in `relay/`.
3. **Pairing.** The host asks for a code with the scopes and the session length it
   is willing to give. A code is 8 characters of Crockford base32 (40 bits;
   shown `ABCD-EFGH`, look-alike letters read as their digits), valid 5 minutes,
   single use, and only one is valid per host at a time. An address that gets 5
   codes wrong in a minute (30 in all, from anywhere) is not answered again until
   the window passes, and the check happens before the code is looked at. A
   session that opens is bound to that connection; there is no token to carry
   elsewhere and no resume: if the agent's process ends, the host makes a new code.
4. **Scopes are checked three times, from one table.** The MCP server offers only
   the tools of the commands the session may call (and says which change things
   or need approval). The relay refuses a call outside the session's scopes before
   the host sees it, from a table generated from the command catalog (unknown
   methods are refused too; a `commands.batch` is checked command by command). The
   host's dispatcher checks again. The host also caps the scopes it hands out at
   what it was started with (`--scopes`), and a session through the relay never gets
   the trusted runner.
5. **Approvals are at the host.** A destructive call answers `CONFIRMATION_REQUIRED`
   (ADR 0009). The host console shows who asked (session id and label, sanitised)
   and what (the summary the command wrote), a person types `y` or `n`, and
   the agent repeats the call with the id. With the console closed, approvals are
   denied. The agent has no way to answer for the person.
6. **Limits and lifetime.** 4 MiB a frame; per session 20 requests a second (bursts of 40)
   and 16 in flight, 660 s to answer one; 4 sessions per host, 64 hosts, 256
   connections, 16 per address; 10 s to say hello; a ping every 30 s; a session
   ends after 120 minutes, after 30 idle minutes, when the person revokes it, or when
   the host leaves. Browser origins are refused unless allow-listed (the editor will be).
7. **Audit.** The relay and the host each write one record per call (and per pairing
   event, refusal and rate-limit turn-away): who, method, scope, outcome, revisions,
   timing and a **hash** of the parameters, never their content. Labels and
   summaries are cleaned of control, bidirectional, zero-width and tag characters
   before they are shown or logged.
8. **MCP server.** One server for two protocol eras: the stateless 2026-07-28 revision
   (each request carries its version and capabilities; `server/discover`) and the older
   `initialize` handshake (2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05), over standard
   input and output only. The tools are the commands (name, description, input schema, and
   annotations: `readOnlyHint` for commands that only read, `destructiveHint` for those
   that may need approval, `openWorldHint` false). Results are text plus structured
   content; a screenshot is an image content; a failed command is a tool result with
   `isError` and the command's error (code, message, data), so the agent can read what
   to do next; an unknown tool is a protocol error. `notifications/cancelled` is honoured.
   Nothing in it names a model or a vendor.
9. **Without a relay.** `retro32 mcp <folder>` serves the same tools directly on a folder on
   the same machine, with approvals at the terminal that started it. `retro32 test`
   and `retro32 check` need neither a relay nor MCP, which is the headless CI mode.

## Alternatives considered

| Option | Pros | Cons |
|---|---|---|
| The editor serves MCP over HTTP itself | One less program | A browser page cannot listen; a desktop shell would need an inbound port and certificates |
| A hosted relay with accounts and OAuth | Familiar | A service to run and secure; project data would pass through someone's server and users would need accounts; the master prompt asks for short pairing |
| A long pairing token (or one in a URL) | Strong against guessing | Leaks through history, logs and screenshots; a short code with a hard attempt limit and 5 minutes is enough and easier to type |
| End-to-end encrypted sessions now | The relay could be untrusted | Key exchange, resume and a second review; not needed while the relay runs on the person's own machine. In the backlog |
| WebRTC or direct connections | No middle | NAT traversal, signalling server anyway |
| Server-sent events or streamable HTTP in the MCP server | Remote MCP | The client starts the process and speaks stdio in all current clients; the relay is already the network part |

## Consequences

- The relay is a **trusted component**: it sees every request and answer and can
  alter them. Plain `ws://` is accepted only for loopback; anything else needs
  `wss://` or an explicit flag. It is meant to run on the person's own machine or on
  a server they control. This is documented in `docs/security-model.md`.
- A code that is read over a shoulder in its 5 minutes can be used once. The host
  shows who paired and revoking is one command.
- A restart of the agent's process needs a new code. That is deliberate (no tokens to
  steal); resume tokens are in the backlog.
- `ws` is the first non-development third-party dependency in the repository; it never ships with a game (`docs/dependencies.md`).

## Verification

`relay/src/relay.test.ts` (27 tests: pairing, single use, expiry, the attempt limit,
scopes, a batch that hides an edit, rate and size limits, expiry and idle with a fake clock,
revocation, host leaving, request timeout, audit without content, origin refusal, malformed
frames), `relay/src/mcp/mcp.test.ts` (11), `tools/src/headless/relay-cli.test.ts` (15, through
the real command line and sockets, including approval prompt forgery), a scratch check with the
official TypeScript MCP SDK client (v1.32.3, outside the repository), and the exit scenario
(real processes; a read-only session and a raw relay client are refused; audit logs hold no script text).
