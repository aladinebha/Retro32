# 0030: A character is posed in the scene, and its place is known by its name

- Status: accepted
- Date: 2026-12-23

## Context

[ADR 0029](0029-characters-of-shapes-and-bones.md) says what a character is. Somebody who has never animated anything should be able to make one move, with
a mouse and with a finger on a phone, and see in the editor what the game will show.

## Decision

- **Posing happens in the 3D view of the scene**, not in a window of its own. *Pose and animate* turns the view to the character, puts a timeline under it
  (beside it on a phone that lies on its side), and leaves out the components in the Inspector. *Done* brings the view and the tool back.
- **The picture is the engine's.** The view asks the core for the movement at that moment, and lets the core run while it plays. The editor knows where
  the bones are only from the core's answer (`inspect`), so what is posed is what the game plays.
- **A limb is dragged.** It turns at its joint, about the line from the joint to the eye, so that it stays under the pointer; the three rings are there for
  exact turns. A bone that is under the pointer wins over a shape and over a ring that crosses it. The arrow keys turn it by 5 degrees, 15 with Shift.
- **A drag is one key, one command, one undo** (`animation3D.setPose`). It writes only what was dragged. Buttons write the pose of the whole body down, copy it,
  paste it, and paste it with left and right changed: that is how the second step of a walk is made from the first.
- **The timeline has two lanes**: the whole body, and the selected bone. A key is dragged along its lane. Making a movement longer makes it slower. There are no
  curves to edit; keys are joined smoothly, straight or in steps.
- **A new bone goes where bodies have it, by its name**: an arm at the side, hanging down; a leg below, and the body is raised until it stands on it; a head on top;
  a tail behind (`editor/src/build-model.ts`). Any other bone goes on where the last one ends. The command `skeleton.addBone` itself guesses nothing.
- **A hero can be played at once.** *Hero* in the Add menu also makes a floor when nothing solid is there, and lets the camera follow it when it follows nobody.
  New 3D games have a sky, a camera near enough to see a person, and a picture that fills its frame.
- **What is scaled takes its collision shape along.** The engine leaves the scale out of collisions, which nobody expects who drags a box to be wider. The editor
  changes both in one step; projects made before are played as they were.

## Consequences

- The poses of every moment come from loading a small copy of the scene into the core, so scrubbing costs a load for each step (a few milliseconds).
- What an agent does with `skeleton.addBone` is exact, and what a person does is a guess that can be undone and moved.
- There is no onion skin, no graph of curves, no inverse kinematics: a foot is put on the ground by turning the leg.
