# 0073: A model can have the movements of its figures

- Status: accepted
- Date: 2026-12-29

## Context

A movement was always kept by the figure that plays it (`AnimationPlayer.clips`). Ten soldiers with thirty movements had them ten times, and once more in every scene that they stand in. In the first
large game, 96 % of the project were movements, most of them copies: 1,950,911 values of the 2,100,000 that a project may have, for four places. A street with thirty people in it could not be written down at all.

## Decision

1. A mesh asset may have `moves`: clips in the form of `AnimationPlayer.clips`, with the same rules. They name what they move by its name below the figure, as clips always did, so they fit every figure
   that is built like the model.
2. `AnimationPlayer.model` names that mesh. The figure can play all of its movements, and `clips` may be left out. Clips of its own go before those of the model with the same name, and both can go on
   with each other.
3. The core keeps the movements of a model once and hands every figure a reference. Which entity a name means is still looked up for each figure.
4. Two commands move them: `animation3D.share` takes the movements of a figure, and the very same ones of all others that show this model, into the model; `animation3D.unshare` gives a figure its own copy.
   Commands that change a movement refuse to change a shared one and name `unshare`: nobody changes thirty figures by changing one.
5. The editor shows them like others. Before one can be changed it has to be taken for this figure alone, with one press; an own one can be given to the model from the same menu.
6. The version of the project format stays. Projects without `moves` mean what they meant.

## Consequences

- The size of a project no longer grows with the number of its figures. The game above gets room for a city.
- A bone whose name is used by shared movements cannot be renamed in one figure while it depends on them; the refusal says what to do.
- Movements in 2D were shared already: the sheet has them (ADR 0022).
