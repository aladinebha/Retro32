# Credits and references

retro32's visual targets are inspired by these platforms. The references are
for understanding visual characteristics only; no code, data or assets are
taken from them, and retro32 does not emulate their hardware.

- Neo Geo MVS hardware overview and display characteristics — System 16:
  https://www.system16.com/hardware.php?gid=18355&id=869
- Neo Geo MVS service manual overview of sprites, backgrounds and colour:
  https://retronik.silicium.org/DOCUMENTS/Arcade/SNK/SNK%20Neo%20Geo%20MVS%20Upright%20Service%20Manual%20%28Electrocoin%29.pdf

Techniques used in the 3D pipeline (vertex snapping, affine texture
interpolation, ordered dithering, colour quantisation, vertex lighting and
linear fog) are widely documented general graphics techniques; the
implementations in `renderer/src/shaders` were written for this project.

Edges that are smoothed after a picture was drawn follow the idea of FXAA
(Timothy Lottes, NVIDIA, 2009). A picture that is shown larger than it was drawn
follows the published method of AMD FidelityFX Super Resolution 1 (Timothy
Lottes, AMD, 2021): the way an edge is found, and the numbers of its filter.
That looking at green alone is enough is also an idea of Qualcomm's Snapdragon
Game Super Resolution.
Both were written anew here (`evened` and `enlarged` in
`renderer/src/shaders`). The original of the second one has this licence:

> Copyright (c) 2021 Advanced Micro Devices, Inc. All rights reserved.
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
> THE SOFTWARE.

The 4×4 ordered-dither matrix is the standard Bayer matrix (B. E. Bayer, "An
optimum method for two-level rendition of continuous-tone pictures", 1973).

Demo and sample-game art (hero sprite, tiles, level blocks, coin, flag,
bitmap font, banners, crate and checker textures) and meshes (gem, disc) are
generated procedurally in `runtime/src/art.ts` and `runtime/src/meshes.ts`
and are part of this repository. The 5×7 font glyphs were drawn for this
project in the common dot-matrix letter style.

The sample games (Coin Run, Gem Garden) are original designs for this
repository; they do not reproduce any existing game's levels, characters or
art.

Third-party software is listed with licences in `docs/dependencies.md`.
