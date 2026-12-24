# Golden images and browser checks, run of 2026-12-24

From the log of the full run ([`verify-output-run1.txt`](verify-output-run1.txt)). SwiftShader (software) in headless Chrome 158.

| backend | case | result | detail |
|---|---|---|---|
| webgl2 | console | pass | no errors or retro32 warnings |
| webgl2 | 2d-f0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | 2d-f200 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | 2d-f600-flipped | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | 3d-authentic-f0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | 3d-authentic-f240 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | 3d-clean-f240 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | hybrid-f120 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | games console | pass | no errors or retro32 warnings |
| webgl2 | replay coin-run-clear (scripts in a Worker, in Chrome) | pass | 772 steps with 2 script(s) in a Worker; 13 state hashes and all status checks match the recorded scripted run (final 3eaff93b034b61c2) |
| webgl2 | replay coin-run-fall (scripts in a Worker, in Chrome) | pass | 290 steps with 2 script(s) in a Worker; 5 state hashes and all status checks match the recorded scripted run (final e240855fa69d8dbe) |
| webgl2 | replay gem-garden-clear (scripts in a Worker, in Chrome) | pass | 734 steps with 1 script(s) in a Worker; 13 state hashes and all status checks match the recorded scripted run (final e0dd3cb83b178e70) |
| webgl2 | replay gem-garden-fall (scripts in a Worker, in Chrome) | pass | 230 steps with 1 script(s) in a Worker; 4 state hashes and all status checks match the recorded scripted run (final be674bc8cebad4a8) |
| webgl2 | replay stairs-in-the-fog (scripts in a Worker, in Chrome) | pass | 280 steps with 0 script(s) in a Worker; 5 state hashes and all status checks match the recorded scripted run (final 007914b2837d6e89) |
| webgl2 | replay tap-and-read (scripts in a Worker, in Chrome) | pass | 240 steps with 0 script(s) in a Worker; 4 state hashes and all status checks match the recorded scripted run (final f3151d292717d1fb) |
| webgl2 | replay tile-walk (scripts in a Worker, in Chrome) | pass | 568 steps with 0 script(s) in a Worker; 10 state hashes and all status checks match the recorded scripted run (final 95641c9efa5e7347) |
| webgl2 | replay two-endings-home (scripts in a Worker, in Chrome) | pass | 585 steps with 0 script(s) in a Worker; 10 state hashes and all status checks match the recorded scripted run (final 8183475a526b4f95) |
| webgl2 | replay two-endings-tea (scripts in a Worker, in Chrome) | pass | 818 steps with 0 script(s) in a Worker; 14 state hashes and all status checks match the recorded scripted run (final 3b0b3e1db7533838) |
| webgl2 | replay walk-wave-run (scripts in a Worker, in Chrome) | pass | 240 steps with 0 script(s) in a Worker; 4 state hashes and all status checks match the recorded scripted run (final 36a58a39bb6bd995) |
| webgl2 | game-coin-run-s0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-coin-run-s150 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-coin-run-s700-clear | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-gem-garden-s0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-gem-garden-s450 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-gem-garden-s690-clear | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-tile-walk-s0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-tile-walk-s196 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-tile-walk-s568 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-tap-and-read-s40 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-tap-and-read-s240 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-two-endings-s50 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-two-endings-s415 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-two-endings-s740 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-two-endings-s320 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-two-endings-s500 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-walk-wave-run-s20 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-walk-wave-run-s107 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-stairs-in-the-fog-s60 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-stairs-in-the-fog-s150 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | style snap-off | pass | 3.1836% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgl2 | style affine-off | pass | 10.0534% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgl2 | style quantize-off | pass | 59.4180% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgl2 | style dither-off | pass | 39.1745% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgl2 | style fog-off | pass | 37.8385% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | console | pass | no errors or retro32 warnings |
| webgpu | 2d-f0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | 2d-f200 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | 2d-f600-flipped | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | 3d-authentic-f0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | 3d-authentic-f240 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | 3d-clean-f240 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | hybrid-f120 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | games console | pass | no errors or retro32 warnings |
| webgpu | replay coin-run-clear (scripts in a Worker, in Chrome) | pass | 772 steps with 2 script(s) in a Worker; 13 state hashes and all status checks match the recorded scripted run (final 3eaff93b034b61c2) |
| webgpu | replay coin-run-fall (scripts in a Worker, in Chrome) | pass | 290 steps with 2 script(s) in a Worker; 5 state hashes and all status checks match the recorded scripted run (final e240855fa69d8dbe) |
| webgpu | replay gem-garden-clear (scripts in a Worker, in Chrome) | pass | 734 steps with 1 script(s) in a Worker; 13 state hashes and all status checks match the recorded scripted run (final e0dd3cb83b178e70) |
| webgpu | replay gem-garden-fall (scripts in a Worker, in Chrome) | pass | 230 steps with 1 script(s) in a Worker; 4 state hashes and all status checks match the recorded scripted run (final be674bc8cebad4a8) |
| webgpu | replay stairs-in-the-fog (scripts in a Worker, in Chrome) | pass | 280 steps with 0 script(s) in a Worker; 5 state hashes and all status checks match the recorded scripted run (final 007914b2837d6e89) |
| webgpu | replay tap-and-read (scripts in a Worker, in Chrome) | pass | 240 steps with 0 script(s) in a Worker; 4 state hashes and all status checks match the recorded scripted run (final f3151d292717d1fb) |
| webgpu | replay tile-walk (scripts in a Worker, in Chrome) | pass | 568 steps with 0 script(s) in a Worker; 10 state hashes and all status checks match the recorded scripted run (final 95641c9efa5e7347) |
| webgpu | replay two-endings-home (scripts in a Worker, in Chrome) | pass | 585 steps with 0 script(s) in a Worker; 10 state hashes and all status checks match the recorded scripted run (final 8183475a526b4f95) |
| webgpu | replay two-endings-tea (scripts in a Worker, in Chrome) | pass | 818 steps with 0 script(s) in a Worker; 14 state hashes and all status checks match the recorded scripted run (final 3b0b3e1db7533838) |
| webgpu | replay walk-wave-run (scripts in a Worker, in Chrome) | pass | 240 steps with 0 script(s) in a Worker; 4 state hashes and all status checks match the recorded scripted run (final 36a58a39bb6bd995) |
| webgpu | game-coin-run-s0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-coin-run-s150 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-coin-run-s700-clear | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-gem-garden-s0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-gem-garden-s450 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-gem-garden-s690-clear | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-tile-walk-s0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-tile-walk-s196 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-tile-walk-s568 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-tap-and-read-s40 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-tap-and-read-s240 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-two-endings-s50 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-two-endings-s415 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-two-endings-s740 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-two-endings-s320 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-two-endings-s500 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-walk-wave-run-s20 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-walk-wave-run-s107 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-stairs-in-the-fog-s60 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-stairs-in-the-fog-s150 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | style snap-off | pass | 3.1836% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | style affine-off | pass | 10.0534% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | style quantize-off | pass | 59.4180% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | style dither-off | pass | 39.1745% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | style fog-off | pass | 37.8385% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| interactive | the fixed-step loop runs | pass | tick 0 -> 31 in 500 ms (wall clock, headless) |
| interactive | holding ArrowRight moves the player right | pass | x 48.0 -> 108.2 |
| interactive | Space makes the player jump | pass | y 192.0 -> 153.0 after 150 ms (y grows downwards) |
| interactive | P pauses the simulation | pass | paused=true, tick 154 -> 154 over 400 ms |
| interactive | P again resumes it | pass | paused=false, tick 154 -> 172 |
| interactive | dragging the on-screen stick (pointer events) moves the player | pass | x 114.0 -> 181.5 |
| interactive | the shell's Pause button pauses the game in the frame | pass | paused=true, tick 217 -> 217; button reads "Resume" |
| interactive | the shell's Step button runs exactly one step while paused | pass | tick 217 -> 218 |
| interactive | the shell's Resume button resumes it | pass | paused=false, tick 218 -> 236 |
| interactive | the speed menu reaches the game | pass | game: Coin Run (coin-run), 2 script(s) / tick 369 / hash 9e7ae7449e060c84 / running 2× / 60 fps (browser rAF, not a benchmark) |
| interactive | Restart starts a new Worker and a new run | pass | tick 383 -> 25; frame still the same page: true |
| interactive | choosing the other game in the shell loads it in the frame | pass | game: Gem Garden (gem-garden), 1 script(s) / tick 112 / hash 5ee60dbe04a801db / running 1× / 60 fps (browser rAF, not a benchmark) |
| interactive | console clean during interactive play | pass | no errors or retro32 warnings (shell page and runtime frame) |
| fallback | auto without WebGPU uses WebGL2 and warns | pass | backend=webgl2; warnings=["WebGPU unavailable (WebGPU is not available in this browser); falling back to WebGL2"] |
| fallback | webgpu requested without WebGPU fails loudly | pass | error=WebGPU was requested but failed: WebGPU is not available in this browser |
| fallback | auto with a failing WebGPU pipeline uses WebGL2 and warns | pass | backend=webgl2; warnings=["WebGPU unavailable (WebGPU pipeline setup failed: scene3d.wgsl:1:54 unresolved value 'undefined_symbol'; Error while par"] |
| fallback | webgpu requested with a failing pipeline fails loudly | pass | error=WebGPU was requested but failed: WebGPU pipeline setup failed: scene3d.wgsl:1:54 unresolved value 'undefined_symbol'; Error while parsing WGSL: :1:54 error: unr |
| resources | webgl2: 12 resolutions keep <= 4 cached targets | pass | 4 cached |
| resources | webgpu: 12 resolutions keep <= 4 cached targets | pass | 4 cached |
| fallback | auto with WebGPU available uses WebGPU | pass | backend=webgpu; warnings=[] |
| webgl2 vs webgpu | 2d-f0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | 2d-f200 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | 2d-f600-flipped | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | 3d-authentic-f0 | pass | 0.0117% pixels differ, max channel delta 42 |
| webgl2 vs webgpu | 3d-authentic-f240 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | 3d-clean-f240 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | hybrid-f120 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-coin-run-s0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-coin-run-s150 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-coin-run-s700-clear | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-gem-garden-s0 | pass | 0.0065% pixels differ, max channel delta 33 |
| webgl2 vs webgpu | game-gem-garden-s450 | pass | 0.0182% pixels differ, max channel delta 41 |
| webgl2 vs webgpu | game-gem-garden-s690-clear | pass | 0.0026% pixels differ, max channel delta 33 |
| webgl2 vs webgpu | game-tile-walk-s0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-tile-walk-s196 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-tile-walk-s568 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-tap-and-read-s40 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-tap-and-read-s240 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-two-endings-s50 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-two-endings-s415 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-two-endings-s740 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-two-endings-s320 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-two-endings-s500 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-walk-wave-run-s20 | pass | 0.0013% pixels differ, max channel delta 157 |
| webgl2 vs webgpu | game-walk-wave-run-s107 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-stairs-in-the-fog-s60 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | game-stairs-in-the-fog-s150 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style snap-off | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style affine-off | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style quantize-off | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style dither-off | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style fog-off | pass | 0.0000% pixels differ, max channel delta 0 |
