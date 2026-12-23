# 0029: 3D characters are made of simple shapes and bones

- Status: accepted
- Date: 2026-12-23

## Context

A person without a 3D program should be able to make a hero with arms and legs who walks, in the browser, and an AI agent should be able to do the same
through commands. Early consoles drew such heroes from a few dozen stiff parts, each turning about a joint. That look is wanted here, and stiff parts need
neither vertex weights nor a mesh editor.

## Decision

- **A bone is an entity** with a `Transform3D` and the component `Bone` (`tip`: where it ends, for the tools). What hangs from it turns with it. Nothing about
  it is special in the engine: the parent hierarchy that was there does the work, and all commands for entities work on bones too.
- **A part is an entity with a mesh** that hangs from a bone. It is stiff; there is no skinning. Joints are hidden by round parts that overlap.
- **Meshes are numbers**: a box, ball, cylinder, cone or capsule with a size, corners, a taper and one or two colours (`AssetEntry.shape`). The project
  stores the numbers and the page makes the triangles when it loads. Parts share meshes and differ in `tint` and `scale`.
- **Clips find bones by their names.** One `AnimationPlayer` on the character moves everything below it: a track may have a `target`. The nearest entity of
  that name wins, and nobody looks below another player that moves things by name. So a clip can be copied from one character to another.
- **Keys are changes from the rest pose**: turns, moves and stretching are added to how the bone stands. A clip that says nothing about a bone leaves it alone,
  and a longer leg keeps its walk. Between keys, `interpolation: "smooth"` draws a curve without corners that never goes beyond a key.
- **One movement flows into the next** when the player has `blend`: the pose that was seen is mixed with the new one for that long.
- **Poses are worked out by the core only.** The command layer asks a small copy of the core where the bones are (`animation3D.preview`, `skeleton.query`),
  and the editor's view is the core's own frame. There is no second animation code in TypeScript that could disagree.
- **`character.create` puts a whole person or fox into the project** as ordinary bones, shapes and clips. The steps in their clips were worked out from the
  paths of the feet (two-bone inverse kinematics while the data is made, not in the game), so feet on the ground go back as fast as the body goes forward.
  A small script, `scripts/walker.ts`, chooses the movement of a character that the player moves; it belongs to the project and can be changed.

## Consequences

- Each part is one draw call and one entity: a person has 13 bones and 22 parts. Ten of them are cheap; hundreds are not what this is for.
- A bone should not be stretched unevenly: what hangs from it at an angle would come out too long or too short, because scales are multiplied one axis at a time.
- Characters of one kind share their meshes. `mesh.setGeometry` changes all of them; giving one its own look means giving it its own mesh.
- A copy of a character has its own copy of the clips (10 KB for the ready-made person). Prefabs with children would share them; there are none yet.
- No skinning, no inverse kinematics in the game, no import of models made elsewhere, no retargeting between different bodies.
