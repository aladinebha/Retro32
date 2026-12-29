/**
 * Messages between the page around a game (the editor, the games page) and the runtime page, checked like those in `messages.ts`. They are in a file of
 * their own because a published game has no page around it and is to hold nothing of this.
 */
import { LIMITS } from './limits.ts';
import { bool, bytes, diagnostic, float, int, list, literal, logEntry, optional, pattern, recordInfo, recordText, shape, text, union } from './messages.ts';

/** Frame statistics the runtime page reports to the shell a few times a second. */
export const runtimeStats = shape({
  tick: int(0, 0xffff_ffff),
  hash: text(16),
  paused: bool,
  /** True once the scripts were hot-reloaded: the run can no longer be replayed from its inputs. */
  tainted: bool,
  fps: float(0, 100_000),
  droppedMs: float(0, 1e12),
  steps: int(0, 1000),
  packetBytes: int(0, 0x7fff_ffff),
  stepMs: float(0, 1e9),
  packetMs: float(0, 1e9),
  renderMs: float(0, 1e9),
  passes: int(0, 1e6),
  sprites: int(0, 1e9),
  draws3d: int(0, 1e9),
  speed: float(0, 100),
  canvas: text(32),
  status: text(LIMITS.statusChars),
});

/** A game id as the runtime page accepts it: one path segment under `/game/`. */
export const GAME_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The id of a game the editor hands over to be played: `edit-` and a name, 64 characters at most. The runtime page keeps one such game at a time. */
export const EDIT_GAME_ID_PATTERN = /^edit-[a-z0-9][a-z0-9-]{0,58}$/;
/** A script's asset id: it becomes a file name (`<id>.js`) and a path segment. */
export const ASSET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** A picture file of a project, as an asset names it: a path of lower-case names under `assets/`. */
export const PICTURE_SOURCE_PATTERN = /^assets\/[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,5}\.png$/;

/** A model of a project: a glTF file in the arrangement that the game reads. */
export const MODEL_SOURCE_PATTERN = /^assets\/[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,5}\.glb$/;

/** What a game is drawn with: a picture or a model. */
export const ART_SOURCE_PATTERN = /^assets\/[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,5}\.(png|glb)$/;

/** A sound file of a project: like a picture, with another ending. */
export const SOUND_SOURCE_PATTERN = /^assets\/[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,5}\.(wav|mp3|ogg)$/;

/** A picture or a model of a game the editor hands over: the bytes of its PNG or GLB file. */
export const editPicture = shape({
  source: pattern(ART_SOURCE_PATTERN, 128, 'a PNG or GLB file under assets/'),
  data: bytes(LIMITS.editPictureBytes),
});

/** A sound file of a game the editor hands over, as it is in the project. */
export const editSound = shape({
  source: pattern(SOUND_SOURCE_PATTERN, 128, 'a WAV, MP3 or OGG file under assets/'),
  data: bytes(LIMITS.editSoundBytes),
});

/** A script of a game the editor hands over: compiled in the editor's page, so the code comes with its source map. */
export const editScript = shape({
  id: pattern(ASSET_ID_PATTERN, 64, 'a plain name: letters, digits, "-" and "_"'),
  code: text(LIMITS.scriptBytes),
  map: optional(text(LIMITS.editMapChars)),
});
export type EditScript = ReturnType<typeof editScript>;

/** What is to be played by itself before a game is published (`player/src/try-out.ts`): the same input for a few steps, one after the other. */
const hold = shape({
  steps: int(1, 100_000),
  buttons: int(0, 0xffff_ffff),
  move: list(int(-127, 127), 2),
  look: list(int(-127, 127), 2),
  pointer: optional(list(int(0, 4096), 3)),
  device: optional(literal('keyboard', 'gamepad', 'touch')),
});
const play = shape({
  name: text(128),
  save: optional(recordText),
  holds: list(hold, 20_000),
  /** After these steps the state and a picture are asked for. */
  marks: list(int(1, 1_000_000), 32),
});

export const toRuntime = union({
  /** Loads a game and plays it: from the start, or with `goOn` where `record` was saved. */
  load: shape({ type: literal('load'), game: text(64), record: optional(recordText), goOn: optional(bool) }),
  /**
   * Hands over a game that is not on the server (the editor's project, with its scripts compiled in the page), to be
   * played with `load`. The runtime page keeps it in a cache of its own origin, which only its service worker reads.
   */
  putGame: shape({
    type: literal('putGame'),
    game: pattern(EDIT_GAME_ID_PATTERN, 64, 'edit- and a name of lower-case letters, digits and "-"'),
    project: text(LIMITS.editProjectChars),
    scripts: list(editScript, LIMITS.scripts),
    /** What it is drawn with: pictures and models. */
    pictures: optional(list(editPicture, LIMITS.editPictures)),
    sounds: optional(list(editSound, LIMITS.editSounds)),
  }),
  pause: shape({ type: literal('pause'), paused: bool }),
  step: shape({ type: literal('step') }),
  speed: shape({ type: literal('speed'), value: float(0.1, 8) }),
  /** How loud the game is for the person who plays, 0 for silent. It is kept for the games that are loaded later. */
  volume: shape({ type: literal('volume'), value: float(0, 1) }),
  restart: shape({ type: literal('restart') }),
  hotReload: shape({ type: literal('hotReload') }),
  dump: shape({ type: literal('dump') }),
  /** Plays a game that was handed over by itself, as fast as it goes, each play in a new game. Every play is answered with `played`, and all with `tried`. */
  tryOut: shape({ type: literal('tryOut'), game: text(64), plays: list(play, 8) }),
});
export type ToRuntime = ReturnType<typeof toRuntime>;

export const fromRuntime = union({
  /** The page is up and has chosen a renderer backend. */
  ready: shape({ type: literal('ready'), backend: text(64), diagnostics: text(8000) }),
  /** A game is loaded and its Worker answered. */
  loaded: shape({
    type: literal('loaded'),
    game: text(64),
    name: text(200),
    scripts: int(0, LIMITS.scripts),
    controls: text(1000),
    abi: int(0, 1000),
    packetVersion: text(16),
    /** What could be done with the `record` that came with `load`. */
    record: optional(recordInfo),
  }),
  /** What is to be kept when the game ends has changed. The shell stores it, and hands it in with the next `load`. */
  record: shape({ type: literal('record'), game: text(64), record: recordText }),
  /** The answer to `putGame`: the game can be loaded now (`ok`), or `message` says why not. */
  gamePut: shape({ type: literal('gamePut'), game: text(64), ok: bool, message: text(2000) }),
  stats: shape({ type: literal('stats'), stats: runtimeStats }),
  logs: shape({ type: literal('logs'), logs: list(logEntry, LIMITS.logLinesPerFrame), droppedLogs: int(0, 0x7fff_ffff) }),
  /** `terminated`: the Worker was ended, so only a restart helps; otherwise a reload of the scripts may. */
  error: shape({ type: literal('error'), diagnostic, terminated: bool }),
  paused: shape({ type: literal('paused'), paused: bool }),
  dump: shape({ type: literal('dump'), text: text(200_000) }),
  played: shape({
    type: literal('played'),
    game: text(64),
    name: text(128),
    steps: int(0, 10_000_000),
    /** The pictures are PNG files in the game's own pixels. */
    marks: list(shape({ step: int(1, 1_000_000), hash: text(32), picture: bytes(8 * 1024 * 1024) }), 32),
    failure: optional(diagnostic),
  }),
  tried: shape({ type: literal('tried'), game: text(64), ok: bool, message: text(2000) }),
  reloaded: shape({ type: literal('reloaded'), scripts: int(0, LIMITS.scripts), ok: bool, message: text(2000) }),
});
export type FromRuntime = ReturnType<typeof fromRuntime>;
