# 0036: Licences come with what is given away

- Status: accepted (milestone 1). The name of the holder of retro32's own licence is a question to the person.
- Date: 2026-12-24

## Context

The editor contains parts of about 20 packages. Their licences (MIT, BSD, ISC, Apache-2.0) allow that and ask for one thing: that the licence and the names of the authors
come with it. They did not.

## Decision

Every build writes `LICENSES.txt` with the text of every package that is in it (`tools/src/notices.ts`). The list comes from the bundler's own list of what it put in, so
a new dependency cannot be forgotten. A package whose licence is not on the project's list, or that has no licence text, stops the build. The editor's first screen links to it.
What the engine contains (parts of the Rust standard library) is in `tools/notices/engine.txt`.

Every package of retro32 already named "MIT OR Apache-2.0". The two texts are now in the repository, with "the retro32 authors" as the holder.

## Consequences

- If the person chooses another licence or another name, two files and the `license` line of each package change.
- Games and pictures that somebody makes with retro32 are theirs; the file says so.
