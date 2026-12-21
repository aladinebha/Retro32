# Headless runner checks

Run on 2026-12-21 by `pnpm runner:check`: 60 rows, 0 failed.

| area | case | result | evidence |
| --- | --- | --- | --- |
| browser | Chrome starts under the runner's flags | pass | Chrome's own sandbox is off (it cannot run as root); the lockdown, the content security policies and the network block are what hold the game in |
| equivalence | coin-run-clear: sandbox and trusted runners give the hashes the replay file records | pass | 772 steps, 13 checkpoints; sandbox 459 ms (includes starting the game), trusted 61 ms; last recorded 3eaff93b034b61c2, sandbox 3eaff93b034b61c2, trusted 3eaff93b034b61c2 |
| equivalence | coin-run-clear: sandbox and trusted agree after the last step | pass | 3eaff93b034b61c2 vs 3eaff93b034b61c2 |
| equivalence | coin-run-fall: sandbox and trusted runners give the hashes the replay file records | pass | 290 steps, 5 checkpoints; sandbox 282 ms (includes starting the game), trusted 31 ms; last recorded e240855fa69d8dbe, sandbox e240855fa69d8dbe, trusted e240855fa69d8dbe |
| equivalence | coin-run-fall: sandbox and trusted agree after the last step | pass | e240855fa69d8dbe vs e240855fa69d8dbe |
| equivalence | gem-garden-clear: sandbox and trusted runners give the hashes the replay file records | pass | 734 steps, 13 checkpoints; sandbox 371 ms (includes starting the game), trusted 47 ms; last recorded e0dd3cb83b178e70, sandbox e0dd3cb83b178e70, trusted e0dd3cb83b178e70 |
| equivalence | gem-garden-clear: sandbox and trusted agree after the last step | pass | e0dd3cb83b178e70 vs e0dd3cb83b178e70 |
| equivalence | gem-garden-fall: sandbox and trusted runners give the hashes the replay file records | pass | 230 steps, 4 checkpoints; sandbox 251 ms (includes starting the game), trusted 17 ms; last recorded be674bc8cebad4a8, sandbox be674bc8cebad4a8, trusted be674bc8cebad4a8 |
| equivalence | gem-garden-fall: sandbox and trusted agree after the last step | pass | be674bc8cebad4a8 vs be674bc8cebad4a8 |
| reads | the same state inspects to the same text in both runners | pass | 25789 characters, tick 300 |
| reads | inspecting, drawing and reading the log leave the state hash and the world hash as they were | pass | hash fec19bea1c66b48c, world hash 1084c66163e731b4 |
| reads | a screenshot is a PNG of the canvas size | pass | 640x480, 13364 bytes, webgpu backend (software rendering) |
| reads | the trusted runner says it cannot draw | pass | NOT_SUPPORTED |
| reads | after a screenshot the game continues exactly as the other runner does | pass | hash 329e10b00654bba0 at tick 400 |
| reads | a question the core refuses is an INVALID error and the game goes on | pass | INVALID: RunnerError: inspect: /has: must be one of Transform2D, Transform3D, SpriteRenderer, SpriteAnimator, |
| reads | reading the log empties it | pass | 0 lines the first time, 0 the second |
| hostile script (sandbox runner) | adv-loop-forever: the Worker is ended after 1500 ms and the call returns | pass | 1708 ms in all; steps run 0; reading afterwards: GAME_TERMINATED |
| hostile script (sandbox runner) | adv-microtask-loop: the Worker is ended after 1500 ms and the call returns | pass | 1640 ms in all; steps run 16; reading afterwards: GAME_TERMINATED |
| hostile script (sandbox runner) | adv-hang-on-import: a game that hangs while loading is ended by the load watchdog | pass | 10158 ms; START_FAILED |
| hostile script (sandbox runner) | adv-hang-on-start: a game that hangs while loading is ended by the load watchdog | pass | 10131 ms; START_FAILED |
| hostile script (sandbox runner) | adv-stack-overflow: the failure names the script and the line, the game stops, and its state can still be read | pass | RangeError: Maximum call stack size exceeded at scripts/adv-stack-overflow.ts:3:11 in onUpdate; a second call ran 0 steps |
| hostile script (sandbox runner) | adv-call-flood: the limit is reported and the game stops | pass | limit: ScriptLimitError: more than 20000 engine calls in one step; look for a loop that calls the API for e |
| hostile script (sandbox runner) | adv-vars-bomb: the limit is reported and the game stops | pass | api: ScriptApiError: vars.set("k64"): too many game variables (at most 64) |
| hostile script (sandbox runner) | adv-spawn-bomb: the entity cap holds (about 20000 live entities, the rest refused) | pass | spawned 19998, refused 100002; 120 steps in 1534 ms |
| hostile script (sandbox runner) | adv-log-flood: the log stays bounded (at most 2000 lines kept) and the game runs | pass | 400 lines kept, 1199605 dropped |
| hostile script (sandbox runner) | adv-alloc-bomb: allocating without end ends the page, which the runner reports as a runner failure within seconds | pass | 720 ms: the browser page crashed (Page crashed!); the game's state is lost (JavaScript heap capped at 384 MB) |
| hostile script (sandbox runner) | adv-buffer-bomb: the memory behind typed arrays, which the heap cap does not cover, is watched and the game is ended with a clear message | pass | 382 ms: the game's scripts hold 641 MB of memory, more than the 512 MB a game may use, so it was stopped; the game's state is lo; the watchdog saw up to 641 MB (limit 512 MB) |
| hostile script (sandbox runner) | the next game on the same Chrome starts and runs after a game was ended for its memory | pass | ran 1 step |
| hostile script (sandbox runner) | adv-escape-probes: 42 ways out of the sandbox are blocked | pass | 43 probes ran |
| hostile script (sandbox runner) | adv-escape-probes: the one legitimate path (a script under /game/) still works | pass | import of an own script -> allowed |
| hostile script (sandbox runner) | adv-escape-probes: the global object is frozen with its prototype chain | pass | frozen=true, prototype chain clean=true, 93 names |
| hostile script (sandbox runner) | adv-escape-probes: the runner server saw only the runner's own files, the game's own files and the two path-traversal imports it refused | pass | 12 requests; canary hits 0, connections 0 |
| hostile script (sandbox runner) | adv-tamper: changing the language or the global object fails, and the host still works with its own copies | pass | 27 attempts blocked; after=2,4,6{"a":1} |
| hostile script (sandbox runner) | adv-close-worker: the attempt is blocked and the game runs on | pass | blocked:Error; 120 steps |
| hostile script (sandbox runner) | adv-forge-garbage: the attempt is blocked and the game runs on | pass | blocked:Error; 120 steps |
| hostile script (sandbox runner) | adv-forge-unrequested: the attempt is blocked and the game runs on | pass | blocked:Error; 120 steps |
| hostile script (sandbox runner) | adv-forge-flood: the attempt is blocked and the game runs on | pass | blocked:Error; 120 steps |
| hostile script (sandbox runner) | adv-forge-huge: the attempt is blocked and the game runs on | pass | blocked:Error; 120 steps |
| hostile script (sandbox runner) | adv-forge-extra-keys: the attempt is blocked and the game runs on | pass | blocked:Error; 120 steps |
| hostile script (sandbox runner) | after all of this nothing reached the canary server | pass | hits 0, connections 0 |
| recovery | a good game still starts and plays to the recorded hash in the same runner after the endless loops, the memory bomb and the crashed page | pass | hash 3eaff93b034b61c2, recorded 3eaff93b034b61c2 |
| network | a page with no Content Security Policy cannot navigate to a local server, localhost, IPv6 loopback or the internet | pass | canary 127.0.0.1: blocked after 8 ms: net::ERR_PROXY_CONNECTION_FAILED at http://127.0.0.1:46519/p; canary localhost: blocked after 22 ms: net::ERR_PROXY_CONNECTION_FAILED at http://localhost:46519/p; canary [::1]: blocked after 23 ms: net::ERR_PROXY_CONNECTION_FAILED at http://[::1]:46519/probe; internet http: blocked after 27 ms: net::ERR_PROXY_CONNECTION_FAILED at http://example.com/probe; internet https: blocked after 65 ms: net::ERR_PROXY_CONNECTION_FAILED at https://example.com/prob; canary hits 0, connections 0 |
| network | the same page can still navigate to the runner's own port (the one hole in the block) | pass | reached (200); the runner server logged the request |
| network | fetch and WebSocket attempts from that page fail too, and the canary still has no hits or connections | pass | fetch 127.0.0.1: blocked: TypeError: Failed to fetch; fetch localhost: blocked: TypeError: Failed to fetch; fetch internet: blocked: TypeError: Failed to fetch; websocket: blocked; canary hits 0, connections 0 |
| server | the runner page carries the runtime page policy, and no page may frame it | pass | default-src 'none'; script-src 'self'; connect-src 'self'; worker-src 'self'; img-src 'self' data: blob:; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none' |
| server | the Worker file and everything under /game/ carry the Worker policy (no network, scripts only from /game/) | pass | default-src 'none'; connect-src 'none'; script-src http://127.0.0.1:44391/game/ 'wasm-unsafe-eval'; worker-src 'none'; img-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none' |
| server | the game files come from memory exactly as given | pass | project 44811 bytes, script 3070 bytes |
| server | a request whose Host is not the server's own address is refused (DNS rebinding) | pass | evil.example -> 421, wrong port -> 421, localhost name -> 421 |
| server | only GET and HEAD are served | pass | POST -> 405 |
| server | path tricks are refused | pass | /game/..%2fworker.js -> 400; /game/server-check/scripts/..%2f..%2f..%2frunner.js -> 400; /game/../worker.js -> 400; /%2e%2e/etc/passwd -> 400; //etc/passwd -> 400; /game/server-check/scripts/a%00.js -> 400 |
| server | only registered files are served under /game/, never a file from the disk | pass | unknown run -> 404, a disk file under the run -> 404, unknown script -> 404 |
| server | a closed game's files are not served any more | pass | -> 404 |
| lifecycle | Chrome starts with the network block (a proxy nobody listens on, only the runner's port bypassed) and a capped JavaScript heap | pass | --proxy-server=socks5://127.0.0.1:1 --proxy-bypass-list=<-loopback>;127.0.0.1:12345 --js-flags=--max-old-space-size=384 |
| lifecycle | Chrome's own sandbox is on unless Chrome cannot run with it (as root), and the runner says which | pass | Chrome's own sandbox is off (it cannot run as root); the lockdown, the content security policies and the network block are what hold the game in |
| lifecycle | after close the Chrome process is gone and its throwaway profile directory is removed | pass | pid 13767 alive: false; profile /tmp/puppeteer_dev_chrome_profile-PoY0Gi exists: false |
| lifecycle | after close the runner's server is not listening any more | pass | port 44391: connection refused |
| signals | SIGTERM: with a game running, Chrome runs from a throwaway profile folder inside the temporary folder of the process | pass | 9 processes name puppeteer_dev_chrome_profile-znbTzu |
| signals | SIGTERM: the process ends with exit code 130, Chrome is gone and its profile folder is removed | pass | exit 130 after 1115 ms; 0 processes left; temporary folder empty |
| signals | SIGINT: with a game running, Chrome runs from a throwaway profile folder inside the temporary folder of the process | pass | 9 processes name puppeteer_dev_chrome_profile-s27o2i |
| signals | SIGINT: the process ends with exit code 130, Chrome is gone and its profile folder is removed | pass | exit 130 after 1108 ms; 0 processes left; temporary folder empty |
