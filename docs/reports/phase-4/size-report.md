| artefact | raw | gzip -9 | brotli -11 |
|---|---:|---:|---:|
| core wasm, shipped (retro32_ffi.wasm) | 311.0 KiB (318507 B) | 115.4 KiB | 96.6 KiB |
| renderer demo bundle (main.js: renderer + protocol + demo) | 66.1 KiB (67733 B) | 22.3 KiB | 19.8 KiB |
| renderer demo page (index.html) | 3.0 KiB (3040 B) | 1.2 KiB | 0.9 KiB |
| shell page bundle (play.js: checked messages + page) | 11.0 KiB (11271 B) | 4.6 KiB | 4.1 KiB |
| shell page (play.html) | 3.2 KiB (3231 B) | 1.2 KiB | 1.0 KiB |
| runtime page bundle (run.js: renderer + runtime + Worker port) | 92.4 KiB (94605 B) | 31.3 KiB | 28.0 KiB |
| runtime page (run.html + run.css) | 0.5 KiB (463 B) | 0.3 KiB | 0.2 KiB |
| script Worker bundle (worker.js: core wrapper + script host + lockdown) | 49.1 KiB (50271 B) | 17.2 KiB | 15.3 KiB |
| Coin Run project (game/coin-run/project.json) | 43.8 KiB (44811 B) | 2.9 KiB | 2.2 KiB |
| Coin Run scripts, player (game/coin-run/scripts/player-script.js) | 1.8 KiB (1841 B) | 0.8 KiB | 0.7 KiB |
| Coin Run scripts, sparkle (game/coin-run/scripts/sparkle-script.js) | 0.2 KiB (201 B) | 0.2 KiB | 0.1 KiB |
| Gem Garden project (game/gem-garden/project.json) | 19.0 KiB (19417 B) | 2.0 KiB | 1.7 KiB |
| Gem Garden scripts, player (game/gem-garden/scripts/player-script.js) | 2.1 KiB (2196 B) | 1.0 KiB | 0.9 KiB |
| core wasm with the Rust reference rules (test builds only, not shipped) | 317.1 KiB (324703 B) | 117.9 KiB | 98.9 KiB |
| **renderer demo page total** | 380.2 KiB | 138.9 KiB | 117.4 KiB |
| **games page total (shell + runtime + Worker + core + Coin Run)** | 512.9 KiB | 174.0 KiB | 148.3 KiB |
