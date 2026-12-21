| artefact | raw | gzip -9 | brotli -11 |
|---|---:|---:|---:|
| core wasm, shipped (retro32_ffi.wasm) | 311.0 KiB (318507 B) | 115.4 KiB | 96.6 KiB |
| renderer demo bundle (main.js: renderer + protocol + demo) | 66.1 KiB (67733 B) | 22.3 KiB | 19.8 KiB |
| renderer demo page (index.html) | 3.0 KiB (3040 B) | 1.2 KiB | 0.9 KiB |
| shell page bundle (play.js: checked messages + page) | 11.6 KiB (11830 B) | 4.8 KiB | 4.3 KiB |
| shell page (play.html) | 3.2 KiB (3231 B) | 1.2 KiB | 1.0 KiB |
| runtime page bundle (run.js: renderer + runtime + Worker port) | 95.1 KiB (97375 B) | 32.3 KiB | 28.9 KiB |
| runtime page (run.html + run.css) | 0.5 KiB (463 B) | 0.3 KiB | 0.2 KiB |
| script Worker bundle (worker.js: core wrapper + script host + lockdown) | 49.6 KiB (50830 B) | 17.5 KiB | 15.6 KiB |
| Coin Run project (game/coin-run/project.json) | 43.8 KiB (44811 B) | 2.9 KiB | 2.2 KiB |
| Coin Run scripts, player (game/coin-run/scripts/player-script.js) | 1.8 KiB (1841 B) | 0.8 KiB | 0.7 KiB |
| Coin Run scripts, sparkle (game/coin-run/scripts/sparkle-script.js) | 0.2 KiB (201 B) | 0.2 KiB | 0.1 KiB |
| Gem Garden project (game/gem-garden/project.json) | 19.0 KiB (19417 B) | 2.0 KiB | 1.7 KiB |
| Gem Garden scripts, player (game/gem-garden/scripts/player-script.js) | 2.1 KiB (2196 B) | 1.0 KiB | 0.9 KiB |
| core wasm with the Rust reference rules (test builds only, not shipped) | 317.1 KiB (324703 B) | 117.9 KiB | 98.9 KiB |
| editor entry (editor.js) | 533.8 KiB (546592 B) | 130.4 KiB | 102.9 KiB |
| editor chunk imported at once (chunk-XXH22J7P.js) | 2.6 KiB (2633 B) | 1.4 KiB | 1.3 KiB |
| editor chunk imported at once (chunk-W25ANFEN.js) | 1.2 KiB (1216 B) | 0.6 KiB | 0.6 KiB |
| editor chunk imported at once (chunk-BDYLPWT3.js) | 1.0 KiB (977 B) | 0.6 KiB | 0.5 KiB |
| editor chunk imported at once (chunk-7I4DWOTX.js) | 17.5 KiB (17957 B) | 6.8 KiB | 6.0 KiB |
| editor styles (editor.css) | 20.5 KiB (21007 B) | 4.9 KiB | 4.3 KiB |
| editor page (index.html) | 0.9 KiB (914 B) | 0.4 KiB | 0.3 KiB |
| editor, lazy: opening a 2D project (viewport-controller) | 14.7 KiB (15069 B) | 5.0 KiB | 4.5 KiB |
| editor, lazy: opening a 3D project (viewport3d-controller) | 41.6 KiB (42629 B) | 14.7 KiB | 13.2 KiB |
| editor, lazy: opening a script (code editor with CodeMirror) | 496.4 KiB (508360 B) | 167.2 KiB | 141.0 KiB |
| editor, lazy: the first Play (compile-worker.js, the TypeScript compiler) | 3968.0 KiB (4063260 B) | 1056.3 KiB | 816.4 KiB |
| editor, lazy: the core, when a viewport opens (retro32_ffi.wasm) | 311.0 KiB (318507 B) | 115.4 KiB | 96.6 KiB |
| editor service worker (sw.js) | 1.7 KiB (1710 B) | 0.9 KiB | 0.8 KiB |
| **renderer demo page total** | 380.2 KiB | 138.9 KiB | 117.4 KiB |
| **games page total (shell + runtime + Worker + core + Coin Run)** | 516.7 KiB | 175.3 KiB | 149.6 KiB |
| **editor initial JavaScript (the entry and the chunks it imports at once)** | 556.0 KiB | 139.7 KiB | 111.3 KiB |
| **editor first load (initial JavaScript, styles and page)** | 577.4 KiB | 145.1 KiB | 115.9 KiB |
| **editor with a 2D project open (first load, the 2D viewport and the core)** | 969.6 KiB | 287.6 KiB | 236.8 KiB |
| **editor with a 3D project open (first load, the 3D viewport and the core)** | 996.5 KiB | 297.3 KiB | 245.5 KiB |
