| artefact | raw | gzip -9 | brotli -11 |
|---|---:|---:|---:|
| core wasm, shipped (retro32_ffi.wasm) | 295.2 KiB (302246 B) | 109.4 KiB | 92.0 KiB |
| renderer demo bundle (main.js: renderer + protocol + demo) | 66.1 KiB (67733 B) | 22.3 KiB | 19.8 KiB |
| renderer demo page (index.html) | 3.0 KiB (3040 B) | 1.2 KiB | 0.9 KiB |
| shell page bundle (play.js: checked messages + page) | 10.5 KiB (10723 B) | 4.4 KiB | 3.9 KiB |
| shell page (play.html) | 3.2 KiB (3231 B) | 1.2 KiB | 1.0 KiB |
| runtime page bundle (run.js: renderer + runtime + Worker port) | 91.4 KiB (93564 B) | 31.0 KiB | 27.7 KiB |
| runtime page (run.html + run.css) | 0.5 KiB (463 B) | 0.3 KiB | 0.2 KiB |
| script Worker bundle (worker.js: core wrapper + script host + lockdown) | 46.8 KiB (47901 B) | 16.4 KiB | 14.6 KiB |
| Coin Run project (game/coin-run/project.json) | 43.8 KiB (44817 B) | 2.9 KiB | 2.2 KiB |
| Coin Run scripts, player (game/coin-run/scripts/player-script.js) | 1.8 KiB (1841 B) | 0.8 KiB | 0.7 KiB |
| Coin Run scripts, sparkle (game/coin-run/scripts/sparkle-script.js) | 0.2 KiB (201 B) | 0.2 KiB | 0.1 KiB |
| Gem Garden project (game/gem-garden/project.json) | 19.0 KiB (19419 B) | 2.0 KiB | 1.7 KiB |
| Gem Garden scripts, player (game/gem-garden/scripts/player-script.js) | 2.1 KiB (2196 B) | 1.0 KiB | 0.9 KiB |
| core wasm with the Rust reference rules (test builds only, not shipped) | 301.3 KiB (308575 B) | 112.3 KiB | 94.4 KiB |
| **renderer demo page total** | 364.3 KiB | 132.8 KiB | 112.8 KiB |
| **games page total (shell + runtime + Worker + core + Coin Run)** | 493.2 KiB | 166.6 KiB | 142.4 KiB |
