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

The 4×4 ordered-dither matrix is the standard Bayer matrix (B. E. Bayer, "An
optimum method for two-level rendition of continuous-tone pictures", 1973).

Demo art (hero sprite, tiles, crate and checker textures) is generated
procedurally in `demo/src/assets.ts` and is part of this repository.

Third-party software is listed with licences in `docs/dependencies.md`.
