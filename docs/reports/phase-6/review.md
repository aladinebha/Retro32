# Phase 6 review: the author's answer to every finding

The work of Phase 6 was reviewed by a second Claude agent that worked alone on a copy of the repository at commit `22f030f`. It is a second look
from the same model family as the author, **not a human audit**; no real phone, no person and no browser other than headless Chrome 158 took part. Its
report, unchanged, is [`review-original.md`](review-original.md) (what it found with reproductions, what held, what it did not look at).

**What it found:** 0 high, 8 medium and 4 low findings. Nothing it found loses saved work or opens a security hole. **All twelve are repaired in code**, in
commits `88ff5de` (R2), `5a87deb` (R5) and `d309b1b` (the rest). To show that the new tests notice the faults, they were also run against the code from before the
repairs: 15 of the new or changed tests fail there, and all pass now.

| # | Severity | Finding in one line | Answer | Checked by |
|---|---|---|---|---|
| R1 | medium | Some keys of the ready-made walk could not be moved or deleted, and posing there made a second key half a millisecond later | **Fixed.** The timeline carries the times as they are stored and rounds only what it shows | unit tests of the character model; a new row of the `characters` group goes to every ready-made key |
| R2 | medium | Undo of a deleted clip put it at the end of its list, which changed the state hash, so a recorded game failed after delete, Undo and save | **Fixed.** Undo puts a removed member back where it was | the random undo test now removes members too and compares the text, order included |
| R3 | medium | After a bone was deleted, a movement that used it could not be copied, nor its moments dragged | **Fixed.** Only the names that the caller gives are checked | command tests |
| R4 | medium | Cutting a sheet anew left painted levels showing other pictures | **Fixed.** Tiles are renumbered in scenes and prefabs, and leaving out a frame that a map uses is refused | command tests |
| R5 | medium | A story that goes round in a circle without a line was accepted and stood still for good | **Fixed as a warning.** Reading the text warns of the circle and names its passages; the story still loads. ADR 0027 is corrected | command tests with silent circles and with circles that wait or ask |
| R6 | medium | Renaming the clip `walk` stopped a ready-made hero from walking | **Fixed.** The settings of scripts that name a clip follow the rename; deleting a clip lists the settings that name it, and the editor says so | command and editor tests |
| R7 | medium | A new hero could not be deleted, because the camera follows it | **Fixed.** The editor lets the camera go in the same change; the command says how to do it | editor and command tests |
| R8 | medium | A drawn hero in a 3D game was made and never seen | **Fixed.** Refused with a sentence, for 2D things in 3D games and the reverse | command and editor tests |
| R9 | low | Renaming a part to the name of a bone took the movement away from the bone | **Fixed.** Refused, with the reason | command tests |
| R10 | low | "Use as hero" twice put two heroes on the same spot | **Fixed.** The second one stands beside the first and the message says that there are two | editor tests |
| R11 | low | A sheet without the usual clip names became a hero that plays its first clip for ever, without a word | **Fixed.** The result and the message say which clips are missing | command and editor tests |
| R12 | low | Two checks looked as if they covered R1 and R2 and could not see them | **Fixed**, see R1 and R2 | the two checks themselves |

## What the audit of the same day found besides

On 2026-12-24 the person asked for an audit of the whole repository for a new direction of the product. It found defects that this review had not seen. They are **not repaired**
in Phase 6, because the person asked that no code is changed before the proposal is approved; they are the first items of its first milestone:

- A story that stores a new variable when all 64 are in use loses it without a word (`core/crates/engine/src/story.rs`).
- A project can grow over 4 MiB through the story commands and be saved; the engine then refuses to load it.
- The text of an approval is cut at 800 characters without saying so, so a list of deleted files can hide a later reason.
- A game with 2D and 3D at 1080p and a HUD can exceed the packet budget and stop while the editor shows no problem.
- There is one undo history for everybody who works on a project, so an agent's undo can take back a person's change.
- The repository has no LICENSE file, and the licence texts of the packages in the editor do not ship with it.
