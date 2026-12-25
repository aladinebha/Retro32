/**
 * How large a project may be. The engine holds these two (`core/crates/engine/src/project.rs` and `json.rs`), and everybody who writes, passes on
 * or takes a project holds the same ones, so that nothing is kept that the engine would refuse. A test compares the numbers.
 */

/** Bytes of a project as one text. */
export const MAX_PROJECT_BYTES = 16 * 1024 * 1024;
/**
 * Values in a project: every number, text, `true`, list and object counts one. The memory that a project takes depends on this more than on its
 * bytes: a list of single digits needs two bytes for each value in the file, and sixteen in memory.
 */
export const MAX_PROJECT_VALUES = 2_100_000;

/** Bytes of what a game keeps when it ends (its saved game, and its best scores), as one text. The engine holds the same number (`save.rs`). */
export const MAX_RECORD_BYTES = 256 * 1024;

/** Bytes of one sound file of a project. */
export const MAX_SOUND_FILE_BYTES = 8 * 1024 * 1024;
