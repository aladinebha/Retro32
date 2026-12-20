# Golden images and browser checks (Phase 4 verify run)

Output of `pnpm golden` in the fresh clone of commit 8f698cc (the full run is in verify-output.txt).


browser: Chrome/158.0.8127.88
webgl2: {"requested":"webgl2","backend":"webgl2","notes":["renderer: ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)"],"warnings":[]}
webgpu: {"requested":"webgpu","backend":"webgpu","notes":["adapter: google swiftshader","WebGPU is running on a software fallback adapter"],"warnings":[]}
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
| webgl2 | game-coin-run-s0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-coin-run-s150 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-coin-run-s700-clear | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-gem-garden-s0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-gem-garden-s450 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | game-gem-garden-s690-clear | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 | style snap-off | pass | 3.1276% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgl2 | style affine-off | pass | 10.0638% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgl2 | style quantize-off | pass | 59.3047% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgl2 | style dither-off | pass | 38.8190% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgl2 | style fog-off | pass | 41.6797% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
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
| webgpu | game-coin-run-s0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-coin-run-s150 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-coin-run-s700-clear | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-gem-garden-s0 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-gem-garden-s450 | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | game-gem-garden-s690-clear | pass | 0.0000% pixels differ, max channel delta 0 |
| webgpu | style snap-off | pass | 3.1276% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | style affine-off | pass | 10.0638% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | style quantize-off | pass | 59.3047% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | style dither-off | pass | 38.8190% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | style fog-off | pass | 41.6797% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| interactive | the fixed-step loop runs | pass | tick 0 -> 29 in 500 ms (wall clock, headless) |
| interactive | holding ArrowRight moves the player right | pass | x 48.0 -> 107.9 |
| interactive | Space makes the player jump | pass | y 192.0 -> 153.0 after 150 ms (y grows downwards) |
| interactive | P pauses the simulation | pass | paused=true, tick 152 -> 152 over 400 ms |
| interactive | P again resumes it | pass | paused=false, tick 152 -> 170 |
| interactive | dragging the on-screen stick (pointer events) moves the player | pass | x 112.2 -> 179.7 |
| interactive | the shell's Pause button pauses the game in the frame | pass | paused=true, tick 214 -> 214; button reads "Resume" |
| interactive | the shell's Step button runs exactly one step while paused | pass | tick 214 -> 215 |
| interactive | the shell's Resume button resumes it | pass | paused=false, tick 215 -> 233 |
| interactive | the speed menu reaches the game | pass | game: Coin Run (coin-run), 2 script(s) / tick 355 / hash bd3a1dbf3703b2e9 / running 2× / 60 fps (browser rAF, not a benchmark) |
| interactive | Restart starts a new Worker and a new run | pass | tick 381 -> 25; frame still the same page: true |
| interactive | choosing the other game in the shell loads it in the frame | pass | game: Gem Garden (gem-garden), 1 script(s) / tick 110 / hash 19cfdc6832d9794c / running 1× / 60 fps (browser rAF, not a benchmark) |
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
| webgl2 vs webgpu | style snap-off | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style affine-off | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style quantize-off | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style dither-off | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style fog-off | pass | 0.0000% pixels differ, max channel delta 0 |

