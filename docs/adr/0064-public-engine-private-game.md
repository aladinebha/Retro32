# 0064: The engine and the game have a repository each on GitHub

- Status: accepted
- Date: 2026-12-27, changed on the same day: the game is public too
- Replaces the part of [ADR 0004](0004-local-only-checks.md) that says that nothing is pushed

## Context

Until now git was only a history on one computer, because the person wanted nothing to be pushed. On 2026-12-27 they asked for the opposite: the project goes to GitHub, under their own user. They made the
repository [Retro32](https://github.com/aladinebha/Retro32) and, asked whether it should be private before anything went in, chose to keep it public.

A large game is being made with this engine. At first it was to stay private, so that nobody reads its story before the game is out. Later on the same day the person decided that its repository is public too.

## Decision

1. **This repository holds the engine and is public.** The large game has a repository of its own, which is public too. Nothing of its story, its figures or its places belongs in here, also not in a test, a commit
   message or an example.
2. **The history was written anew once, before the first push.** The notes on the game and two pictures whose owner is not known were taken out of every step. Every commit has the person as its author, with the
   address that GitHub gives out for this, so that their own address is not shown. The lines that name Claude as a co-author stayed.
3. **After the first push the history is never written anew again.** Whatever turns out to be wrong is put right by a new commit.
4. **`main` is what works.** Work goes to a branch of its own and comes into `main` when its checks have passed.
5. **MIT or Apache 2.0**, as before. The person confirmed on the same day that anybody may use, change and sell the engine.
6. **The checks stay on a computer** (`pnpm verify`). There is no workflow on GitHub yet; see the [backlog](../backlog.md).

## Consequences

- Commits have other numbers than before 27 December 2026. Where a document or a message names one, the number was changed too. A copy of the history as it was is kept outside this repository.
- What is pushed can be copied by anybody and cannot be taken back, so every push is looked through first for keys, addresses and names.
