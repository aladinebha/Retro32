# 0080: A fine picture over a large one

- Status: accepted
- Date: 2026-12-29

## Context

Who walks up to a house sees that its picture was made for looking at it from across the street: one picture covers the whole front, and a hand's breadth of wall is three or four of its points. Smooth looks make
a blur of that, and its relief (ADR 0063) makes the blur look like wax. Larger pictures are no answer: a project has a limit for them, a page has to load them, and four times the picture is only twice as sharp.

## Decision

1. **A texture may name another texture that is laid over it**, `detail`, with the metres that this one covers (`size`) and how much of it is seen (`strength`). It belongs to the texture and not to the things
   that show it: what is plaster is plaster everywhere. No scene has to be changed for it, and nothing in the core, in the frame packet or in the state hash knows about it.
2. **It is laid on in metres**, and not where the texture lies: each triangle takes the side (from above, from the front or from the side) that it looks to most, and the place on the thing itself. A model that came
   from photographs or from a generator has its texture in hundreds of scattered pieces, each turned and scaled another way; a fine picture that followed them would be cut at the edge of every piece.
3. **It makes the texture brighter and darker** by as much as it is brighter and darker than its own middle, twice as bright at most. The middle is its smallest copy. So the colour of a house stays what it is, and from far
   away nothing is seen of it, without a distance that somebody would have to choose.
4. **Its relief takes the place of the blurred one.** Where the texture is seen larger than it was made, up to three quarters of its own relief go, and that of the fine picture comes instead.
5. It is left out in the quality `low` and in what wet ground mirrors. A fine texture that is not loaded yet is not waited for.

## Consequences

- A surface between two sides stretches the fine picture, by 1.8 at most. On a round thing there is a seam where one side ends and the next begins. Taking the average of three sides would hide it, for three times the work.
- It is on everything that the texture is on. A picture of cut stone also puts its joints on a door that is in the same texture; a rough one without joints does not.
- For each point of such a surface the graphics card looks two more times into a picture, and two more for the relief. **Not timed on a real device.**
- While this was built, a mistake came to light: the quick check, which looks only at what has changed, let somebody remove a picture that an effect names. Both checks ask now.
