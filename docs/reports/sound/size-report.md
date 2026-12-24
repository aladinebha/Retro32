| artefact | raw | gzip -9 | brotli -11 |
|---|---:|---:|---:|
| core wasm, shipped (retro32_ffi.wasm) | 517.7 KiB (530142 B) | 189.4 KiB | 156.9 KiB |
| renderer demo bundle (main.js: renderer + protocol + demo) | 80.4 KiB (82287 B) | 27.0 KiB | 23.9 KiB |
| renderer demo page (index.html) | 3.0 KiB (3040 B) | 1.2 KiB | 0.9 KiB |
| shell page bundle (play.js: checked messages + page) | 12.3 KiB (12629 B) | 5.1 KiB | 4.5 KiB |
| shell page (play.html) | 3.2 KiB (3231 B) | 1.2 KiB | 1.0 KiB |
| runtime page bundle (run.js: renderer + runtime + Worker port) | 141.7 KiB (145128 B) | 50.0 KiB | 44.3 KiB |
| runtime page (run.html + run.css) | 0.5 KiB (463 B) | 0.3 KiB | 0.2 KiB |
| script Worker bundle (worker.js: core wrapper + script host + lockdown) | 72.4 KiB (74164 B) | 25.2 KiB | 22.1 KiB |
| Coin Run project (game/coin-run/project.json) | 54.0 KiB (55291 B) | 4.0 KiB | 3.1 KiB |
| Coin Run scripts, player (game/coin-run/scripts/player-script.js) | 1.9 KiB (1979 B) | 0.9 KiB | 0.8 KiB |
| Coin Run scripts, sparkle (game/coin-run/scripts/sparkle-script.js) | 0.2 KiB (211 B) | 0.2 KiB | 0.1 KiB |
| Gem Garden project (game/gem-garden/project.json) | 26.8 KiB (27461 B) | 3.1 KiB | 2.6 KiB |
| Gem Garden scripts, player (game/gem-garden/scripts/player-script.js) | 2.3 KiB (2368 B) | 1.1 KiB | 1.0 KiB |
| core wasm with the Rust reference rules (test builds only, not shipped) | 523.9 KiB (536492 B) | 192.1 KiB | 159.3 KiB |
| editor entry (editor.js) | 87.6 KiB (89709 B) | 25.8 KiB | 22.7 KiB |
| editor chunk imported at once (chunk-YGX4WSFT.js) | 39.5 KiB (40490 B) | 13.2 KiB | 11.5 KiB |
| editor chunk imported at once (chunk-3ZBZCPD7.js) | 3.3 KiB (3365 B) | 1.5 KiB | 1.3 KiB |
| editor chunk imported at once (chunk-ONUA2HNF.js) | 13.4 KiB (13710 B) | 5.6 KiB | 5.1 KiB |
| editor chunk imported at once (chunk-VZH4CICR.js) | 0.9 KiB (874 B) | 0.5 KiB | 0.5 KiB |
| editor chunk imported at once (chunk-OE3LXDBC.js) | 0.8 KiB (794 B) | 0.5 KiB | 0.4 KiB |
| editor chunk imported at once (chunk-SCT4EXTI.js) | 441.7 KiB (452324 B) | 151.5 KiB | 127.0 KiB |
| editor chunk imported at once (chunk-4O5PJ7LF.js) | 63.2 KiB (64705 B) | 25.1 KiB | 22.1 KiB |
| editor chunk imported at once (chunk-DCA2NIQC.js) | 2.7 KiB (2786 B) | 1.2 KiB | 1.0 KiB |
| editor chunk imported at once (chunk-H4VJHFMX.js) | 5.0 KiB (5101 B) | 2.0 KiB | 1.8 KiB |
| editor chunk imported at once (chunk-I5YIO54H.js) | 2.8 KiB (2838 B) | 1.5 KiB | 1.4 KiB |
| editor chunk imported at once (chunk-3PUC44RG.js) | 0.1 KiB (121 B) | 0.1 KiB | 0.1 KiB |
| editor styles (editor.css) | 36.5 KiB (37409 B) | 7.9 KiB | 7.1 KiB |
| editor page (index.html) | 0.9 KiB (914 B) | 0.4 KiB | 0.3 KiB |
| editor, lazy: opening any project (schema-check, asked for as soon as the list of projects is shown) | 419.5 KiB (429544 B) | 52.2 KiB | 32.1 KiB |
| editor, lazy: opening a 2D project (viewport-controller) | 23.6 KiB (24126 B) | 8.1 KiB | 7.3 KiB |
| editor, lazy: opening a 3D project (viewport3d-controller) | 38.0 KiB (38935 B) | 13.4 KiB | 12.1 KiB |
| editor, lazy: opening a script (code editor with CodeMirror) | 498.9 KiB (510917 B) | 168.1 KiB | 141.7 KiB |
| editor, lazy: the first Play (compile-worker.js, the TypeScript compiler) | 3982.7 KiB (4078236 B) | 1060.8 KiB | 820.3 KiB |
| editor, lazy: the core, when a viewport opens (retro32_ffi.wasm) | 517.7 KiB (530142 B) | 189.4 KiB | 156.9 KiB |
| editor service worker (sw.js) | 3.2 KiB (3238 B) | 1.3 KiB | 1.1 KiB |
| **renderer demo page total** | 601.0 KiB | 217.6 KiB | 181.7 KiB |
| **games page total (shell + runtime + Worker + core + Coin Run)** | 803.9 KiB | 276.2 KiB | 233.2 KiB |
| **editor initial JavaScript (the entry and the chunks it imports at once)** | 661.0 KiB | 228.4 KiB | 194.9 KiB |
| **editor first load (initial JavaScript, styles and page)** | 698.4 KiB | 236.8 KiB | 202.3 KiB |
| **editor with a 2D project open (first load, the 2D viewport and the core)** | 1762.2 KiB | 525.0 KiB | 433.2 KiB |
| **editor with a 3D project open (first load, the 3D viewport and the core)** | 1826.0 KiB | 548.4 KiB | 454.4 KiB |

Initial editor JavaScript: 199593 B with Brotli; the budget is 250000 B (250 KB): met
