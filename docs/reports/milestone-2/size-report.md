| artefact | raw | gzip -9 | brotli -11 |
|---|---:|---:|---:|
| core wasm, shipped (retro32_ffi.wasm) | 517.7 KiB (530142 B) | 189.4 KiB | 156.9 KiB |
| renderer demo bundle (main.js: renderer + protocol + demo) | 62.6 KiB (64091 B) | 20.8 KiB | 18.5 KiB |
| renderer demo page (index.html) | 3.0 KiB (3040 B) | 1.2 KiB | 0.9 KiB |
| shell page bundle (play.js: checked messages + page) | 12.3 KiB (12629 B) | 5.1 KiB | 4.5 KiB |
| shell page (play.html) | 3.2 KiB (3231 B) | 1.2 KiB | 1.0 KiB |
| runtime page bundle (run.js: renderer + runtime + Worker port) | 141.7 KiB (145095 B) | 50.0 KiB | 44.3 KiB |
| runtime page (run.html + run.css) | 0.5 KiB (463 B) | 0.3 KiB | 0.2 KiB |
| script Worker bundle (worker.js: core wrapper + script host + lockdown) | 50.9 KiB (52161 B) | 17.2 KiB | 15.4 KiB |
| Coin Run project (game/coin-run/project.json) | 54.0 KiB (55291 B) | 4.0 KiB | 3.1 KiB |
| Coin Run scripts, player (game/coin-run/scripts/player-script.js) | 1.9 KiB (1979 B) | 0.9 KiB | 0.8 KiB |
| Coin Run scripts, sparkle (game/coin-run/scripts/sparkle-script.js) | 0.2 KiB (211 B) | 0.2 KiB | 0.1 KiB |
| Gem Garden project (game/gem-garden/project.json) | 26.8 KiB (27461 B) | 3.1 KiB | 2.6 KiB |
| Gem Garden scripts, player (game/gem-garden/scripts/player-script.js) | 2.3 KiB (2368 B) | 1.1 KiB | 1.0 KiB |
| core wasm with the Rust reference rules (test builds only, not shipped) | 523.9 KiB (536492 B) | 192.1 KiB | 159.3 KiB |
| editor entry (editor.js) | 28.1 KiB (28759 B) | 9.3 KiB | 8.4 KiB |
| editor chunk imported at once (chunk-4ATMVCNA.js) | 16.2 KiB (16552 B) | 6.5 KiB | 5.7 KiB |
| editor chunk imported at once (chunk-BHMFY5TA.js) | 2.7 KiB (2786 B) | 1.2 KiB | 1.0 KiB |
| editor chunk imported at once (chunk-2S2PE6JO.js) | 13.5 KiB (13773 B) | 5.7 KiB | 5.1 KiB |
| editor chunk imported at once (chunk-OJDCV42H.js) | 8.0 KiB (8143 B) | 3.0 KiB | 2.6 KiB |
| editor chunk imported at once (chunk-EY763DHV.js) | 5.9 KiB (6009 B) | 2.6 KiB | 2.2 KiB |
| editor chunk imported at once (chunk-OE3LXDBC.js) | 0.8 KiB (794 B) | 0.5 KiB | 0.4 KiB |
| editor chunk imported at once (chunk-VZH4CICR.js) | 0.9 KiB (874 B) | 0.5 KiB | 0.5 KiB |
| editor chunk imported at once (chunk-B47YWA5Y.js) | 12.3 KiB (12637 B) | 5.0 KiB | 4.5 KiB |
| editor chunk imported at once (chunk-BZAD5AHE.js) | 9.1 KiB (9362 B) | 4.0 KiB | 3.6 KiB |
| editor styles (editor.css) | 51.6 KiB (52802 B) | 10.5 KiB | 9.4 KiB |
| editor page (index.html) | 0.9 KiB (914 B) | 0.4 KiB | 0.3 KiB |
| editor, lazy: opening any project (open-project, asked for as soon as the start page is shown) | 609.8 KiB (624418 B) | 109.6 KiB | 71.3 KiB |
| editor, lazy: opening a 2D project (viewport-controller) | 26.6 KiB (27236 B) | 9.1 KiB | 8.2 KiB |
| editor, lazy: opening a 3D project (viewport3d-controller) | 40.5 KiB (41499 B) | 14.1 KiB | 12.8 KiB |
| editor, lazy: Story and Code (the text editor, CodeMirror) | 499.1 KiB (511104 B) | 168.1 KiB | 141.8 KiB |
| editor, lazy: Animate, for a sheet (sheet-editor) | 30.5 KiB (31267 B) | 11.1 KiB | 10.0 KiB |
| editor, lazy: the first Play (compile-worker.js, the TypeScript compiler) | 3982.7 KiB (4078236 B) | 1060.8 KiB | 820.2 KiB |
| editor, lazy: the core, when a viewport opens (retro32_ffi.wasm) | 517.7 KiB (530142 B) | 189.4 KiB | 156.9 KiB |
| editor service worker (sw.js) | 3.3 KiB (3331 B) | 1.4 KiB | 1.1 KiB |
| **renderer demo page total** | 583.3 KiB | 211.3 KiB | 176.3 KiB |
| **games page total (shell + runtime + Worker + core + Coin Run)** | 782.4 KiB | 268.3 KiB | 226.4 KiB |
| **editor initial JavaScript (the entry and the chunks it imports at once)** | 97.4 KiB | 38.2 KiB | 34.1 KiB |
| **editor first load (initial JavaScript, styles and page)** | 149.8 KiB | 49.1 KiB | 43.7 KiB |
| **editor with a 2D project open (first load, the 2D viewport and the core)** | 1997.4 KiB | 603.8 KiB | 493.0 KiB |
| **editor with a 3D project open (first load, the 3D viewport and the core)** | 2015.2 KiB | 610.3 KiB | 498.9 KiB |
