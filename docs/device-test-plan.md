# Device test plan

Automated tests run in headless Chrome with software rendering (SwiftShader).
They prove that both backends produce the expected images from validated
packets on that software stack. They do **not** prove behaviour on real
GPUs, browsers other than Chrome, or mobile devices. This plan covers those.

Results are recorded in `docs/STATUS.md` under "Device results" with the
date, tester, device, OS, browser version and outcome. Simulated or automated
results must never be recorded as device results.

## Matrix (minimum before Phase 1 sign-off on real devices)

| # | Device class | OS | Browser | Expected backend |
|---|---|---|---|---|
| D1 | Desktop, discrete or integrated GPU | Windows 11 | Chrome stable | WebGPU |
| D2 | same as D1 | Windows 11 | Firefox stable | WebGPU if enabled, else WebGL2 |
| D3 | Mac (Apple silicon) | macOS current | Safari | WebGPU (Safari 26+) or WebGL2 |
| D4 | Mac (Apple silicon) | macOS current | Chrome stable | WebGPU |
| D5 | Android phone, mid-range | Android 14+ | Chrome | WebGPU or WebGL2 |
| D6 | iPhone | iOS current | Safari | WebGPU or WebGL2 |
| D7 | Low-end laptop | ChromeOS or Linux | Chrome | WebGL2 forced (`backend=webgl2`) |

## Procedure per device

1. `pnpm build && pnpm serve` on a development machine, or open a static copy
   of `demo/dist/` from any HTTPS or localhost server (WebGPU needs a secure context).
2. Open `/?backend=auto`. Record the backend and adapter notes shown under the canvas.
3. For each mode (2D, 3D, hybrid):
   - Visual check against `tests/golden/webgpu/*.png` at the same frame
     (`/?mode=2d&frame=200&autoplay=0`, etc.). Expect matching layout,
     colours and pixel grid; small rasterisation differences are acceptable.
   - 2D: sprites stay on whole pixels while the camera scrolls; no blurring
     when the window is resized; letterboxing is black.
   - 3D: vertex wobble visible with Snap > 0; texture warping visible with
     Affine = 1 and gone at 0; banding at low colour bits, dithering pattern
     visible when Dither is on; fog fades distant pillars.
4. Repeat with `/?backend=webgl2` and `/?backend=webgpu` where supported, and
   compare the two visually.
5. Let the demo run for 5 minutes per mode. Record the FPS shown (browser
   rAF rate, not a benchmark), any warnings, and whether the tab stays responsive.
6. Resize the window, rotate mobile devices, and switch tabs away and back;
   rendering must recover without errors.
7. Note any console errors or WebGPU uncaptured errors.

## Pass criteria

- Both backends render all three modes with the documented look.
- No uncaptured WebGPU errors, no WebGL errors, no device loss during the run.
- Fallback to WebGL2 occurs with a visible warning when WebGPU is missing.
