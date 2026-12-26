# Sprite sheets: colours, tiles that move, and movements that sit well

How to bring in a picture and make a hero of it is in [characters.md](characters.md#in-two-dimensions). This is about what else the sprite editor (*Assets*, a sheet, *Edit frames and clips*) does.

## One picture in several colours

**Colours**, **New palette**: the sheet beside it is seen in other colours at once. Each colour of the picture has a field with what it is shown as; *Turn the colours* takes all of them a step around the colour
wheel. **Use on …** puts the palette on the selected thing. In the Inspector a sprite and a tile map have the field *Palette*. In a script:

```ts
this.entity.sprite!.palette = 'red';      // '' is the picture as it was drawn
```

- A palette names colours exactly. It is made for pixel art, where a picture has few of them; the 64 that are used most are shown. How much is seen through a pixel stays as it is.
- A sheet has at most 32 palettes. Each takes as much graphics memory as the picture itself.
- When the picture is replaced by one with other colours, the palette stays, and colours that are gone from the picture are marked.
- This is not the palette of a [look](looks.md), which is about the finished picture.

## Water, torches, grass

Make a clip of the frames, say `water`, and switch on **As a tile: it moves on a map**. Wherever the first frame of the clip is painted on a map, it shows the clip over and over. All of them move together, and a
tile is as solid as before. Nothing has to be painted again.

## The frames before and after

In the clip, **Before and after** stops the preview and shows the frame before (yellow) and the one after (blue) through the one that is shown. Drag the picture, or use the arrow keys, to put it between them.
What changes is the pivot of that frame, so the drawing itself is never touched.

## For agents

`sprite.colors` lists the colours and palettes of a sheet, `sprite.setPalette` makes one, `sprite.renamePalette` renames it with everybody who wears it, and `sprite.setFrameMetadata` with `clip` makes a tile move.
See [commands.md](commands.md) and [ADR 0057](adr/0057-palettes-and-tiles-that-move.md).
