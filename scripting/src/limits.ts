import { MAX_PROJECT_BYTES, MAX_RECORD_BYTES, MAX_SOUND_FILE_BYTES } from '@retro32/protocol/limits';

/**
 * Limits on what scripts and the Worker that runs them may do. Everything
 * here is enforced by code that does not trust the script: the core (entity,
 * variable and request sizes), the script host (calls, time between
 * callbacks, log volume) and the page (time per frame, message sizes and
 * rates). A limit that cannot be enforced is not listed; see
 * `docs/security-model.md` for what is not.
 */
export const LIMITS = {
  /** Calls into the core (reads, writes, requests) one fixed step may make. */
  callsPerStep: 20_000,
  /** Time one step's callbacks may take in total; checked between callbacks (ms). */
  stepBudgetMs: 250,
  /** A callback slower than this is reported as a warning (ms). */
  slowCallbackMs: 40,
  /** The page terminates a Worker that does not answer a request within this time (ms). */
  watchdogMs: 1500,
  /** The page allows the first requests (loading the game) this long (ms). */
  initWatchdogMs: 10_000,
  /**
   * Log lines per second a script may write: the script host enforces it, and the page applies the same limit to
   * the log messages the Worker sends on its own. The log lines that ride on a frame answer are bounded by
   * `logLinesPerFrame` and, on their way to the shell, by the page's batching (see `docs/security-model.md`).
   */
  logLinesPerSecond: 200,
  /** Characters kept of one log line. */
  logLineChars: 500,
  /** Log lines one frame may carry. */
  logLinesPerFrame: 100,
  /** Messages per second the page accepts from the Worker before it stops listening. */
  messagesPerSecond: 600,
  /** Largest frame packet the page hands to the renderer (bytes). */
  packetBytes: 8 * 1024 * 1024,
  /** Largest JSON text in one message (characters). */
  textChars: 64 * 1024,
  /** Characters of the game status the runtime page shows the shell (the shell draws it every few frames). */
  statusChars: 4096,
  /** Source files: size of one compiled script and of all of a project's (bytes). */
  scriptBytes: 256 * 1024,
  totalScriptBytes: 2 * 1024 * 1024,
  /** Fixed steps one frame request may ask for. */
  stepsPerFrame: 16,
  /** Scripts per project. */
  scripts: 256,
  /** Characters of the project file the editor may hand to the runtime page to play (the same cap as the Worker's `init` message, and as the engine's). */
  editProjectChars: MAX_PROJECT_BYTES,
  /** Characters of `effekseer.js`, Effekseer with its WebAssembly in it. */
  effekseerChars: 4 * 1024 * 1024,
  /** Characters of `jolt.js`, Jolt Physics with its WebAssembly in it. */
  joltChars: 8 * 1024 * 1024,
  /** Characters of what a game keeps when it ends: its saved game and its best scores (the engine counts bytes, and refuses more than this many). */
  recordChars: MAX_RECORD_BYTES,
  /** Characters of one script's source map, and of all of a game's together, in a game the editor hands over. */
  editMapChars: 2 * 1024 * 1024,
  editMapsTotalChars: 8 * 1024 * 1024,
  /** Pictures and sound files of a game the editor hands over, the bytes of one, and the bytes of all of them together: what a project may hold. */
  editPictures: 600,
  editPictureBytes: 17 * 1024 * 1024,
  editSounds: 600,
  editSoundBytes: MAX_SOUND_FILE_BYTES,
  editAssetsTotalBytes: 256 * 1024 * 1024,
} as const;

export type Limits = { -readonly [K in keyof typeof LIMITS]: number };

/** `world.pace`: how slow and how fast a script may let the game go, and for how long at most (seconds on the player's clock). */
export const PACE = { slowest: 0.02, fastest: 4, longest: 10 } as const;
