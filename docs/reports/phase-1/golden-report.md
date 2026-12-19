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
| webgpu | style snap-off | pass | 3.1276% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | style affine-off | pass | 10.0638% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | style quantize-off | pass | 59.3047% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | style dither-off | pass | 38.8190% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
| webgpu | style fog-off | pass | 41.6797% pixels change vs 3d-authentic-f240 (minimum 0.1%) |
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
| webgl2 vs webgpu | style snap-off | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style affine-off | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style quantize-off | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style dither-off | pass | 0.0000% pixels differ, max channel delta 0 |
| webgl2 vs webgpu | style fog-off | pass | 0.0000% pixels differ, max channel delta 0 |
