# ADR 0004: Checks run locally; nothing is pushed

- **Status:** the checks still run locally; "nothing is pushed" was replaced on 2026-12-27 by [ADR 0064](0064-public-engine-private-game.md)
- **Date:** 2026-12-19
- **Deciders:** the person (project owner)

## Context

Phase 0 asked for a CI pipeline, and a GitHub Actions workflow was written,
but it never ran because the project has no remote repository. Asked where CI
should run, the person answered that nothing may be pushed and there should be
no hosted git, and chose to keep git only as a local history on their PC.

## Decision

- `pnpm verify` is the project's CI. It runs every check the workflow ran:
  Rust format, Clippy and tests, lint, type check, unit tests, project
  validation, build, size report and golden images.
- Git stays local. Nothing is pushed, no remote is configured and no hosted
  service receives the code.
- The GitHub Actions workflow is removed so the repository has no unused
  hosting configuration. It can be restored from commit `0eeb2e2`.

## Alternatives considered

| Option | Pros | Cons |
|---|---|---|
| Private GitHub repository with Actions | Checks on every push, clean machine each run | Rejected by the person: nothing may be pushed |
| Self-hosted runner on the person's PC | Automatic runs | Needs a hosting service to trigger it |
| Local `pnpm verify` | No account, no upload, same checks | Runs only when someone starts it; depends on the local toolchain |

## Consequences

- "Clean CI" means a clean `pnpm verify` run, recorded with its output in the
  phase report.
- Each phase report includes a run from a fresh clone, so missing files or
  local leftovers are caught.
- There is no automatic check on another operating system; the Windows PC
  and the Linux build machine are checked when the person or the agent runs
  `pnpm verify` there.

## Verification

Every phase report attaches the `pnpm verify` output and states which
machine and toolchain produced it.
