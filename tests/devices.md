# Device test plan

Automated tests run in headless Chrome with software rendering (SwiftShader).
They prove that both backends produce the expected images from validated
packets on that software stack. They do **not** prove behaviour or
performance on real GPUs, other browsers or phones. This plan covers those
(master prompt section 26).

Results go in `docs/STATUS.md` under "Device results" with date, tester,
device, OS, browser version, method and outcome. Automated, simulated and
real-device results are always kept separate.

## Reference devices

The master prompt asks for named reference devices before any performance
claim. The person confirmed this list on 2026-12-19. Where a row names a
class of device, the exact model is recorded with the first measurement on
it. Nothing has been measured on these devices yet.

| ID | Role | Device | OS / browser to record |
|---|---|---|---|
| R1 | Reference phone (budgets in section 26) | a mid-range Android phone from 2023–2024, for example Samsung Galaxy A54 or Google Pixel 7a | Android version, Chrome version |
| R2 | Reference iPhone | iPhone 13 or newer | iOS version, Safari version |
| R3 | Development desktop | the maintainer's Windows 11 x64 PC | Chrome and Firefox versions, GPU model and driver |
| R4 | Mac | any Apple-silicon Mac | macOS, Safari and Chrome versions |
| R5 | Low end | a ChromeOS or Linux laptop with integrated graphics | Chrome version; run with `backend=webgl2` |

## Budgets to validate (section 26)

| Metric | Target | Measured so far | Where measured |
|---|---:|---|---|
| Core WASM | ≤ 500 KB Brotli | 83.4 KiB (266,553 B raw), end of Phase 2, 2026-12-19 (Phase 1: 12.7 KiB) | build output |
| Runtime + renderer JS | ≤ 180 KB Brotli | 24.5 KiB for the whole games bundle `play.js` (renderer + protocol + runtime + page), 2026-12-19 | build output |
| First playable frame | ≤ 3 s on R1 + network profile below | not measured | R1 |
| 2D profile | 60 FPS at 320×224 on R1 | not measured | R1 |
| Authentic 3D | 60 FPS at 320×240 on R1 | not measured | R1 |
| Enhanced 3D | ≥ 30 FPS on R1 | not measured | R1 |
| Tab memory | < 300 MB on R1 | not measured | R1 |

## Test scenes

The Phase 1 demo (`demo/dist`) provides the scenes, selected by URL:

| Scene | URL parameters |
|---|---|
| 2D arcade | `?mode=2d` |
| 3D authentic | `?mode=3d` (preset `authentic-3d-retro`) |
| 3D enhanced | `?mode=3d`, then choose `enhanced-3d-retro` (640×480 internal) |
| Hybrid | `?mode=hybrid` |
| Fixed frame for visual comparison | add `&frame=200&autoplay=0` |
| Force a backend | add `&backend=webgl2` or `&backend=webgpu` |

### Sample games (Phase 2)

The games page is `demo/dist/play.html`:

| Scene | URL parameters |
|---|---|
| Coin Run (2D platformer) | `play.html?game=coin-run` |
| Gem Garden (3D arena) | `play.html?game=gem-garden` |
| Force a backend | add `&backend=webgl2` or `&backend=webgpu` |
| Show the touch overlay on a desktop | add `&touch=1` (shown automatically on coarse pointers) |

Controls: arrows or WASD to move, Space or Z to jump, Enter to confirm
(restart after a win), P or Escape to pause. Gamepads use the standard
mapping (left stick or d-pad, A to jump, Start to confirm, Select to pause).

## Network profile

For first-frame measurements use Chrome DevTools network throttling
"Fast 4G" (or the closest named preset in the browser used), cache disabled,
serving `demo/dist` from a static HTTPS host. Record the exact preset name.
WebGPU is only available in secure contexts (HTTPS or `localhost`), so a
phone reaching the demo over plain HTTP on the LAN can only test WebGL2.
`pnpm serve` binds to 127.0.0.1 and is meant for the machine it runs on.

## Procedures

### Cold start

1. Close the browser completely (on phones, swipe it away) and clear the site's data.
2. Open the URL with the network profile applied.
3. Record the time from navigation start to the first rendered frame using
   the Performance panel (`navigationStart` → first frame with the canvas
   drawn) or a screen recording at 60 FPS.

### Warm start

Same as cold start, but reload the page once first so the HTTP cache and
compiled WASM are warm. Record both numbers.

### Frame rate and stability

1. Let each scene run for 5 minutes.
2. Record FPS from the Performance panel (not the demo's own rAF counter,
   which only shows the browser's callback rate).
3. Record the memory of the tab (Chrome task manager, or Safari Web Inspector).
4. Note any console errors, WebGPU uncaptured errors, context loss, or thermal throttling.

### Visual check

1. For each scene, open the fixed-frame URL and compare with the matching
   image in `tests/golden/webgpu/` (and `webgl2/` when forced). Expect the
   same layout, colours and pixel grid; small rasterisation differences on
   real GPUs are acceptable and should be described.
2. 2D: sprites stay on whole pixels while the camera scrolls; no blurring
   after resizing; letterbox bars are black.
3. 3D: vertex wobble with Snap > 0; texture warping with Affine = 1 that
   disappears at 0; banding at low colour bits; dither pattern when enabled;
   fog fades distant pillars.
4. Resize the window, rotate phones, switch tabs away and back; rendering must recover.

## Measurement tools

- Chrome DevTools Performance and Memory panels; `chrome://gpu` for the GPU and driver.
- Safari Web Inspector Timelines on macOS/iOS.
- `pnpm bench` for CPU-side frame timings in headless Chrome (software only;
  never reported as device results).
- `pnpm size` for artefact sizes.

### Input (Phase 2)

Automated tests cover the input mapping with simulated keyboard events,
fake gamepads and mouse-driven pointer events on the touch overlay. On each
device, also check:

1. Keyboard: every bound key works, holding a direction never sticks after
   switching tabs or windows, and the page does not scroll while playing.
2. Gamepad (R3, R4 with a standard-mapping controller; record its model):
   stick with dead zone, d-pad, A to jump, Start to confirm, Select to pause.
3. Touch (R1, R2): the on-screen stick and buttons appear, respond with
   several fingers at once, and the page does not zoom or scroll.
4. Pause on hidden tab: switch away for 10 s and back; the game must not
   fast-forward.

## Pass criteria for Phase 1 on devices

- Both backends render all three scenes with the documented look.
- No uncaptured WebGPU errors, no WebGL errors, no device loss in 5 minutes.
- Fallback to WebGL2 happens with a visible warning when WebGPU is missing.

## Pass criteria for Phase 2 on devices

- Both games run to their win screen on both backends with keyboard, and
  with gamepad or touch where the device has one.
- Steady 60 steps per second with no dropped time reported in the
  diagnostics (`dropped 0 ms`) during normal play.
- No console errors or retro32 warnings in 5 minutes of play.
