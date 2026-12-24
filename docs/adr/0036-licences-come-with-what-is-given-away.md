# 0036: Licences come with what is given away

- Status: accepted (milestone 1). The licence of retro32 itself is **not decided**; it is a question to the person.
- Date: 2026-12-24

## Context

The editor contains parts of about 20 packages. Their licences (MIT, BSD, ISC, Apache-2.0) allow that and ask for one thing: that the licence and the names of the authors
come with it. They did not.

## Decision

Every build writes `LICENSES.txt` with the text of every package that is in it (`tools/src/notices.ts`). The list comes from the bundler's own list of what it put in, so
a new dependency cannot be forgotten. A package whose licence is not on the project's list, or that has no licence text, stops the build. The editor's first screen links to it.
Rust crates are listed with the core.

## Consequences

- Until the person chooses a licence for retro32, nobody else has the right to use it. The proposal recommends a permissive one.
