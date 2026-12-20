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
| webgl2 | replay coin-run-clear (WebAssembly in Chrome) | pass | 772 steps; 13 state hashes and all status checks match the native run (final d3f8fb60bd9773b4) |
| webgl2 | replay coin-run-fall (WebAssembly in Chrome) | pass | 290 steps; 5 state hashes and all status checks match the native run (final 139223d15bcc4d00) |
| webgl2 | replay gem-garden-clear (WebAssembly in Chrome) | pass | 734 steps; 13 state hashes and all status checks match the native run (final c7312f76a7851b2f) |
| webgl2 | replay gem-garden-fall (WebAssembly in Chrome) | pass | 230 steps; 4 state hashes and all status checks match the native run (final f40aa85977ea558f) |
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
| webgpu | replay coin-run-clear (WebAssembly in Chrome) | pass | 772 steps; 13 state hashes and all status checks match the native run (final d3f8fb60bd9773b4) |
| webgpu | replay coin-run-fall (WebAssembly in Chrome) | pass | 290 steps; 5 state hashes and all status checks match the native run (final 139223d15bcc4d00) |
| webgpu | replay gem-garden-clear (WebAssembly in Chrome) | pass | 734 steps; 13 state hashes and all status checks match the native run (final c7312f76a7851b2f) |
| webgpu | replay gem-garden-fall (WebAssembly in Chrome) | pass | 230 steps; 4 state hashes and all status checks match the native run (final f40aa85977ea558f) |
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
| interactive | holding ArrowRight moves the player right | pass | x 48.0 -> 109.8 |
| interactive | Space makes the player jump | pass | y 192.0 -> 156.3 after 150 ms (y grows downwards) |
| interactive | P pauses the simulation | pass | paused=true, tick 152 -> 152 over 400 ms |
| interactive | P again resumes it | pass | paused=false, tick 152 -> 170 |
| interactive | dragging the on-screen stick (pointer events) moves the player | pass | x 114.0 -> 181.5 |
| interactive | console clean during interactive play | pass | no errors or retro32 warnings |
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
