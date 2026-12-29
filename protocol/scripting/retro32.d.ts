/**
 * The retro32 scripting API (contract version 1).
 *
 * Gameplay scripts are TypeScript files that `import ... from "retro32"`.
 * They run in an isolated Worker with no access to the page, the network,
 * storage, the clock or unseeded randomness, so that the same inputs always
 * give the same game. Everything a script can do to the game goes through
 * this module. Names are stable within contract version 1; additions are
 * backwards compatible, removals and changes bump the version.
 *
 * Rules every script follows:
 * - The default export of a script file is a class that extends `Behavior`. A
 *   file without one is code for other scripts: they take what it exports with
 *   `import { hurt } from './fight'`, and each of them has its own copy of it.
 * - The API can only be used while the engine is calling the script (inside
 *   `onStart`, `onUpdate` and the other callbacks, or code they call), never
 *   while the module loads and never from promises or later callbacks.
 * - Callbacks run in a fixed order, so scripts must not depend on anything
 *   else for order: events first (in the order the engine reports them),
 *   then `onUpdate` for every script, by entity id.
 * - Angles are radians; 2D units are pixels with +y down; 3D units are
 *   metres with +y up. Entity numbers are never reused within a session.
 */
declare module 'retro32' {
  /** A value in a script's `props`: a number, boolean, string or a flat array of them. */
  export type PropValue = number | boolean | string | readonly number[] | readonly boolean[] | readonly string[];

  /** Properties authored on the entity's `Script` component. */
  export type Props = Readonly<Record<string, PropValue | undefined>>;

  export interface Vec2 {
    x: number;
    y: number;
  }

  export interface Vec3 {
    x: number;
    y: number;
    z: number;
  }

  /** Local position, rotation and scale of an entity with a `Transform2D`; the `world*` fields are read-only results of the last transform update. */
  export interface Transform2DAccess {
    x: number;
    y: number;
    rotation: number;
    scaleX: number;
    scaleY: number;
    readonly worldX: number;
    readonly worldY: number;
    readonly worldRotation: number;
  }

  /** Local transform of an entity with a `Transform3D`. `yaw` is the rotation about +y; setting it replaces the whole rotation, so use it for entities that only turn left and right. It also turns a character with a controller. */
  export interface Transform3DAccess {
    x: number;
    y: number;
    z: number;
    yaw: number;
    scaleX: number;
    scaleY: number;
    scaleZ: number;
    readonly worldX: number;
    readonly worldY: number;
    readonly worldZ: number;
  }

  export interface SpriteAccess {
    /** Frame index in the atlas. A playing sprite clip overwrites it every step. */
    frame: number;
    /** Lower layers are drawn first, -32768 to 32767; what is below 0 is behind everything that names no layer. */
    layer: number;
    /** The order within a layer, -32768 to 32767. */
    order: number;
    /** 0xRRGGBBAA as an unsigned number. */
    tint: number;
    flipX: boolean;
    flipY: boolean;
    visible: boolean;
    /** The palette of the sheet that it wears: another set of colours for the same picture. "" is the picture's own. */
    palette: string;
  }

  /** The words of an entity with a `Text2D`. */
  export interface Text2DAccess {
    /**
     * What is written. `{name}` stands for the game variable of that name, and `{name:5}` for a number that is filled up to five digits with zeros.
     * Setting another text starts it from its first letter.
     */
    text: string;
    /** How many letters it has, line breaks and spaces included, with the values of the variables in it. */
    readonly length: number;
    /** How many of its letters are shown so far (all of them when `speed` is 0). */
    readonly shown: number;
    /** Whether all of its letters are shown. */
    readonly done: boolean;
    /** Shows all of its letters now. */
    finish(): void;
    /** Letters for each second; 0 shows all of them at once. */
    speed: number;
    /** Pixels after which a line ends, before the word that does not fit; 0 for no limit. */
    width: number;
    layer: number;
    order: number;
    /** 0xRRGGBBAA as an unsigned number. */
    tint: number;
    /** The colour of the shadow, 0xRRGGBBAA; 0 for none. */
    shadow: number;
    visible: boolean;
  }

  /** The talk that an entity with a `DialoguePlayer` plays. */
  export interface DialogueAccess {
    /** Whether somebody talks. */
    readonly playing: boolean;
    /** Whether the rest of the game gets no input while somebody talks. A tap on something with the tag "button" is always for the game: the dialogue does not hear it. */
    freeze: boolean;
    /** What it waits for: `line` until the words are read, `choice` until something is picked, `wait` in a pause. `starting` in the step in which `play` was called, `idle` when nothing plays. */
    readonly moment: 'idle' | 'starting' | 'line' | 'choice' | 'wait';
    /** The id of the dialogue that plays, and of the passage in it; empty when nothing plays. */
    readonly dialogue: string;
    readonly passage: string;
    /** The id of the character who says the words in the box; empty when nobody does. */
    readonly who: string;
    /** The words in the box, with the values of the variables in them. */
    readonly line: string;
    /** The choices that can be picked now. */
    readonly choices: readonly string[];
    /** Which of them is selected, from 0; -1 when there is nothing to choose. */
    readonly selected: number;
    /** Starts a dialogue in the next step: the one of the component, or another one of the project, at its first passage or at `passage`. */
    play(dialogue?: string, passage?: string): void;
    /** Ends the talk at once. There is no `onDialogueEnd` for it. */
    stop(): void;
    /** Does what a press does: finishes the words, goes on, or picks the choice that is selected. */
    next(): void;
    /** Picks a choice, counted from 0 in `choices`. Does nothing when there is nothing to choose. */
    choose(index: number): void;
  }

  /** The sound of an entity with a `SoundSource`: a fire, an engine, somebody who hums. It comes from where the entity is. */
  export interface SoundAccess {
    /** Whether it sounds. Set it to start the sound or to end it. It turns false by itself when a sound that plays once is over. */
    playing: boolean;
    /** 0 to 2; 1 is as loud as the sound was made. */
    volume: number;
    /** How fast and how high, 0.25 to 4: 2 is twice as fast and an octave higher. */
    pitch: number;
  }

  export interface MeshAccess {
    tint: number;
    visible: boolean;
    /** How strongly the parts shine that its `glow` texture says, 0 to 4. Windows go dark one after the other, a lamp flickers. */
    glowStrength: number;
  }

  export interface Controller2DAccess {
    /** A controller that is switched off does not listen to the stick and the buttons. It still falls, moves with the velocity that a script gives it, and is stopped by walls: this is how a script moves an enemy. */
    enabled: boolean;
    velocityX: number;
    velocityY: number;
    /** True while standing on something. The controller updates it every step; a script may set it, for example to false after launching or teleporting the entity into the air. */
    grounded: boolean;
    coyote: number;
    readonly facingLeft: boolean;
    speed: number;
    acceleration: number;
    jumpSpeed: number;
    gravity: number;
    maxFallSpeed: number;
    coyoteTime: number;
  }

  /** The movements of an entity with an `AnimationPlayer`, its own and those of its model: of itself, and of the bones and parts below it that they name. */
  export interface AnimationAccess {
    /** The clip that is playing, or that was played last. */
    readonly clip: string;
    /** False when a clip that plays once is over. */
    readonly playing: boolean;
    /** Seconds into the clip. Setting it jumps there; the events in between are not sent. */
    time: number;
    /** How fast it moves, 0 to 16: 1 is as the clip was made, 2 twice as fast, and 0 stands still. */
    speed: number;
    /** Seconds in which one movement turns into the next one, 0 to 10. */
    blend: number;
    /** Goes over to a clip. One that is playing already goes on, so this may be called in every step. Returns false if the entity has no such clip.
     * A clip that is made for one bone (`over`) plays over the one of the whole body, which goes on: the arm waves while the legs walk. `clip` stays the name of the other one. */
    play(clip: string): boolean;
    /** Ends a clip that plays over the others, such as an aim that lasts until the button is let go. One that plays once ends by itself. Returns false if it does not play. */
    stop(clip: string): boolean;
  }

  export interface Controller3DAccess {
    enabled: boolean;
    velocityX: number;
    velocityY: number;
    velocityZ: number;
    /** See `Controller2DAccess.grounded`. */
    grounded: boolean;
    coyote: number;
    yaw: number;
    speed: number;
    acceleration: number;
    jumpSpeed: number;
    gravity: number;
    maxFallSpeed: number;
    turnSpeed: number;
    coyoteTime: number;
    /** The highest edge in metres that is walked up and down without a jump. */
    stepHeight: number;
  }

  /** A cell of a tile map: columns go to the right and rows go down; both may be negative. */
  export interface Cell {
    column: number;
    row: number;
  }

  /** The tiles of an entity with a `Tilemap2D`. The entity's position is the top-left corner of cell 0, 0. */
  export interface Tilemap2DAccess {
    /** Width and height of a cell in world units. */
    readonly cellWidth: number;
    readonly cellHeight: number;
    visible: boolean;
    /** Whether the solid tiles stop characters and rays. */
    solid: boolean;
    /** 0xRRGGBBAA as an unsigned number. */
    tint: number;
    /** The palette of the sheet that the map wears, or "" for the colours of the picture: a level by night. */
    palette: string;
    /** The tile in a cell: the number of its frame in the sheet, or -1 when the cell is empty. */
    get(column: number, row: number): number;
    /** Puts a tile into a cell, or takes it out with -1. */
    set(column: number, row: number, tile: number): void;
    /** The cell at a point of the world, for example at an entity's `transform2D.worldX` and `transform2D.worldY`. */
    cellAt(x: number, y: number): Cell;
    /** The point of the world in the middle of a cell. */
    centerOf(column: number, row: number): Vec2;
  }

  /** A layer that follows the camera only in part (see the component `Parallax2D`). It changes only how things are drawn. */
  export interface Parallax2DAccess {
    factorX: number;
    factorY: number;
    /** World units per second that the layer moves by itself. */
    scrollX: number;
    scrollY: number;
  }

  export interface Camera2DAccess {
    zoom: number;
    offsetX: number;
    offsetY: number;
  }

  export interface Camera3DAccess {
    /** Vertical field of view in radians (10 to 120 degrees). */
    fovY: number;
    offsetX: number;
    offsetY: number;
    offsetZ: number;
  }

  /** The sun of the scene, or a lamp: an entity with a `Light`. */
  export interface LightAccess {
    /** The colour of what it shines on, 0xRRGGBBAA. */
    color: number;
    /** The colour of what lies in the shade, or of what looks up there when `ground` is another one. */
    ambient: number;
    /** The colour of what looks down in the shade: light that the street or the sea throws back. As long as nothing has set it, it is that of `ambient`. */
    ground: number;
    /** The way it shines: (0, -1, 0) is straight down. Its length does not matter. */
    directionX: number;
    directionY: number;
    directionZ: number;
    /** How far a lamp shines, in metres or, in a 2D scene, in pixels. 0 for the sun, which has none that could be set. */
    range: number;
    /** How bright a lamp is, 0 to 16; 1 is as it was made. A torch flickers when this changes a little in every step. */
    intensity: number;
  }

  /** The particles of an entity with a `ParticleEmitter`: smoke, sparks, snow. For some at once, see `entity.burst`. */
  export interface ParticlesAccess {
    /** Whether new ones come. Those that are there already go on. */
    playing: boolean;
    /** How many come in a second, 0 to 1000. */
    rate: number;
  }

  /** The ribbon that an entity with a `Trail` leaves behind it. */
  export interface TrailAccess {
    /** Whether it grows. What is there already goes on and vanishes. */
    playing: boolean;
  }

  /** A loose thing, an entity with a `Body3D`: it falls, rolls, and gives way to whoever walks. */
  export interface Body3DAccess {
    /** Its weight in kilograms. */
    readonly mass: number;
    /** Whether it moves. What lies still is asleep until something touches it. */
    readonly awake: boolean;
    /** Where it goes, in metres a second. */
    readonly velocity: Vec3;
    /** Throws it: makes it faster by `velocity`, in metres a second, whatever it weighs. `spin` turns it, in radians a second about each axis. Works on something that was spawned a moment ago, too. */
    push(velocity: Vec3, spin?: Vec3): void;
  }

  /**
   * The sky and the fog of the scene that is running. A scene begins with what the project says. It changes only how things are drawn: weather, an
   * evening, a fog that lifts.
   */
  export interface EnvironmentApi {
    /** The colour behind everything, 0xRRGGBBAA. */
    clearColor: number;
    /** The colour that things take on far away. Most often that of the sky. */
    fogColor: number;
    /** Metres from the camera where the fog begins, and where nothing but fog is left. */
    fogNear: number;
    fogFar: number;
    /** In a 2D scene: what is left of the picture where no lamp shines. White is all of it. */
    light: number;
    /** In a 3D scene: how wet the ground is, 0 to 1. Rain begins, a street dries. How it looks when it is wet is up to `wet` in the scene. */
    wetness: number;
  }

  /** What is done to the whole picture of the scene that is running. A scene begins with what the project says. It changes only how things look. */
  export interface LookApi {
    /** How much bright parts shine over what is around them, 0 to 4. */
    glow: number;
    /** Grain as in an old film, 0 to 1. */
    grain: number;
    /** How dark the corners are, 0 to 1. */
    vignette: number;
    /** How much of the picture has gone into `fadeColor`: 0 is nothing, 1 is all. For a flash, a dream, a night. */
    fade: number;
    /** 0xRRGGBBAA. Black from the start. */
    fadeColor: number;
  }

  /**
   * An entity in the running game. Objects are cheap handles: keep the entity
   * (not its numbers) and read it again when you need it. Component accessors
   * are `undefined` when the entity has no such component.
   */
  export interface Entity {
    /** Engine-assigned number, unique for the whole session. */
    readonly id: number;
    /** False once the entity was destroyed (or its scene was left). Reading a dead entity gives `undefined` accessors and empty values. */
    readonly alive: boolean;
    readonly name: string;
    readonly parent: Entity | undefined;
    readonly tags: readonly string[];
    hasTag(tag: string): boolean;
    readonly transform2D: Transform2DAccess | undefined;
    readonly transform3D: Transform3DAccess | undefined;
    readonly sprite: SpriteAccess | undefined;
    readonly tilemap2D: Tilemap2DAccess | undefined;
    readonly parallax2D: Parallax2DAccess | undefined;
    readonly text2D: Text2DAccess | undefined;
    readonly dialogue: DialogueAccess | undefined;
    readonly animation: AnimationAccess | undefined;
    readonly mesh: MeshAccess | undefined;
    readonly sound: SoundAccess | undefined;
    readonly controller2D: Controller2DAccess | undefined;
    readonly controller3D: Controller3DAccess | undefined;
    readonly camera2D: Camera2DAccess | undefined;
    readonly camera3D: Camera3DAccess | undefined;
    readonly light: LightAccess | undefined;
    readonly particles: ParticlesAccess | undefined;
    readonly trail: TrailAccess | undefined;
    readonly body3D: Body3DAccess | undefined;
    /** Lets go of so many particles at once, 0 to 1000. Returns false if the entity has no `ParticleEmitter`. */
    burst(count: number): boolean;
    /** The nearest entity below this one with the name: `hero.find('Hand right')` is the hand of this hero and not of another one. */
    find(name: string): Entity | undefined;
    /** Switches the sprite animation to the clip, restarting it only if it is a different clip. Returns false if the entity has no such clip. */
    playSprite(clip: string): boolean;
    /** Starts a keyframe clip from its beginning. Returns false if the entity has no such clip. For a character that walks and stands, see `animation.play`. */
    playAnimation(clip: string): boolean;
    /** Moves the entity (and its children) without smoothing the jump on screen. Pass `z` for 3D entities. */
    teleport(x: number, y: number, z?: number): void;
    /** Removes the entity and its children at the end of the current callback. Behaviors of removed entities get `onDestroy`. */
    destroy(): void;
    /** True when `other` is the same entity. */
    equals(other: Entity | undefined): boolean;
  }

  export interface SpawnOptions {
    /** Starting position. 2D prefabs use `x` and `y`, 3D prefabs `x`, `y` and `z`. */
    x?: number;
    y?: number;
    z?: number;
    /** Replaces the prefab's entity name. */
    name?: string;
    /** Makes the new entity a child of this one. */
    parent?: Entity;
  }

  export interface WorldApi {
    /** Id of the scene that is running. */
    readonly scene: string;
    /** The name of the thing at which the player came into this scene (see `loadScene` and `saves.save`), or an empty text. */
    readonly entered: string;
    /** Its sky and its fog. */
    readonly environment: EnvironmentApi;
    /** Its glow, its grain, and how far it has faded. */
    readonly look: LookApi;
    /** The first entity (lowest id) with this name. */
    find(name: string): Entity | undefined;
    /** Entities with the tag, by id (at most 8192). */
    withTag(tag: string): Entity[];
    /** The entity with this number, if it is alive. */
    get(id: number): Entity | undefined;
    /**
     * Creates an entity from a prefab declared in the project. Returns
     * `undefined` when the game already has too many entities (20,000 alive
     * or 1,000 spawned in one step); throws for unknown prefabs and bad
     * options. A spawned entity's `Script` starts (`onStart`) when the
     * current callback returns.
     */
    spawn(prefab: string, options?: SpawnOptions): Entity | undefined;
    /**
     * Switches to another scene when the current step ends. `at` is the name of a thing in that scene, such as a door, and the player comes in there
     * instead of where the scene has them. The player is the entity with the tag `player`, or the only one with a character controller.
     */
    loadScene(id: string, at?: string): void;
    /** Restarts the current scene when the current step ends. */
    reloadScene(): void;
    /**
     * Begins a new game when the current step ends: the project's first scene, every variable as it is at the start, and no chapter, quest or
     * ending done. Variables that are always kept stay as they are. The saved game stays too, until the game is saved again or
     * `saves.forget()` is called.
     */
    newGame(): void;
    /**
     * Says that this game is over and the player wants the one that follows it (`next` in what the project says about the published game). On the
     * website the page goes on with that one when the current step ends. Where nothing follows, which is also so in the editor and in tests, a new
     * game begins, as with `newGame()`.
     */
    nextGame(): void;
    /**
     * Shakes the picture and lets it come to rest. `strength` is how far the camera moves at first: pixels in 2D (3 is a
     * hit), metres in 3D (0.1 is one); `seconds` how long it takes (0.4 when left out, at most 60). A new shake takes the place of the last one.
     */
    shake(strength: number, seconds?: number): void;
    /**
     * Plays an effect of the project (an asset of the kind `effect`, made with Effekseer) at a place in a 3D scene: a hit, sparks, smoke. It is only to be
     * seen: nothing meets it, and it is not in the state of the game. At most 128 play at once, and the oldest makes room. A new scene begins without any.
     */
    effect(id: string, at: Vec3, options?: EffectOptions): Effect;
    /**
     * Lets the whole game go slower (or faster) for a moment, and then as before: `world.pace(0.2, 0.5)` is a fifth of its speed for half a second on the
     * player's clock. `rate` is from 0.02 to 4. Nothing changes inside the game: the steps are the same and only come more slowly, with pictures between
     * them, so a test or a record of it stays the same. A new pace takes the place of the last one; `world.pace(1)` ends it. Sounds keep their speed.
     */
    pace(rate: number, seconds?: number): void;
  }

  /**
   * The mouse, or the finger that was put on the picture last. Only for projects with `"pointer": true` in `settings.input` (or an action that is
   * bound to the pointer); such a game is shown without the on-screen stick and buttons.
   */
  export interface PointerApi {
    /** Where it is, or where it was last: pixels of the picture from its top left corner. This is where `space: "screen"` counts. */
    readonly x: number;
    readonly y: number;
    /** The place in the level that is under it, as the 2D camera shows it. */
    readonly worldX: number;
    readonly worldY: number;
    /** Whether a mouse is on the picture or a finger touches it. */
    readonly here: boolean;
    /** True while the mouse button or the finger is down. */
    readonly down: boolean;
    /** True only in the first step of a press. */
    readonly pressed: boolean;
    /** True only in the first step after a press. */
    readonly released: boolean;
    /** Whether it is on what the entity shows (its sprite, its text, a tile of its map) or on its collider. Also true in the step in which a finger is lifted from it. */
    over(entity: Entity): boolean;
  }

  export interface InputApi {
    /** True while the action's button is held, in this step. */
    down(action: string): boolean;
    /** True only in the first step the button is held. */
    pressed(action: string): boolean;
    /** True only in the first step after the button was let go. */
    released(action: string): boolean;
    /**
     * The `move` or `look` stick, each axis from -1 to 1, +y up. In a game that looks around with the mouse (`"look": { "mouse": true }`), `look` is how far
     * to turn in this step, as a part of 12 degrees: `yaw -= input.axis('look').x * 12`.
     */
    axis(action: 'move' | 'look'): Vec2;
    /** The mouse or a finger on the picture. */
    readonly pointer: PointerApi;
    /**
     * What the player used last: the keyboard (with the mouse), a gamepad, or the stick and buttons on a touch screen. Ask for it when you tell the
     * player what to press, and ask again in every step: somebody may take the gamepad in the middle of a game. Before anything was pressed it is
     * `'touch'` on a phone or tablet and `'keyboard'` elsewhere.
     */
    readonly device: 'keyboard' | 'gamepad' | 'touch';
  }

  export interface TimeApi {
    /** Fixed steps since the game started. */
    readonly tick: number;
    /** Seconds per step. */
    readonly dt: number;
    /** Simulated seconds since the game started. */
    readonly seconds: number;
    readonly stepHz: number;
  }

  /** Random numbers from the game's seeded generator: the same seed and inputs give the same numbers. */
  export interface RngApi {
    /** A number in [0, 1). */
    float(): number;
    /** An integer in [0, limit). `limit` is a positive integer below 2^32. */
    int(limit: number): number;
    /** A number in [min, max). */
    range(min: number, max: number): number;
    /** True with probability `p`. */
    chance(p: number): boolean;
    /** A random item of a non-empty array. */
    pick<T>(items: readonly T[]): T;
    /**
     * Mixes a number into the generator, so that the random numbers go on another way. Without it, a game has the same luck every time it is opened.
     * `rng.stir(time.tick)` when the player presses Start makes each game another one, because nobody presses in the same step twice; a replay does,
     * and is still the same.
     */
    stir(value: number): void;
  }

  /** Math that gives the same result in every browser. `Math.sin`, `Math.pow` and the other functions that differ between browsers are not available in scripts. */
  export interface MathApi {
    readonly PI: number;
    readonly TAU: number;
    sin(x: number): number;
    cos(x: number): number;
    tan(x: number): number;
    atan2(y: number, x: number): number;
    sqrt(x: number): number;
    clamp(x: number, min: number, max: number): number;
    lerp(a: number, b: number, t: number): number;
  }

  export interface RayOptions {
    /** Farthest hit, in world units (default 1000, at most 1,000,000). */
    maxDistance?: number;
    /** Collision layers to hit, bit n is layer n (default all). */
    mask?: number;
    /** Also hit trigger colliders (default false). */
    includeTriggers?: boolean;
    /** An entity to skip, typically the caster. */
    ignore?: Entity;
  }

  export interface RayHit2D {
    /** The entity that was hit; for a solid tile, the entity with the tile map. */
    entity: Entity;
    distance: number;
    point: Vec2;
    /** Surface normal; the opposite of the ray when it started inside. */
    normal: Vec2;
  }

  export interface RayHit3D {
    entity: Entity;
    distance: number;
    point: Vec3;
    normal: Vec3;
  }

  export interface Path3D {
    /** The corners of the way, at most 64. The first one is where it begins. */
    readonly points: readonly Vec3[];
    /** Whether it gets there. Otherwise it leads as near as one can come. */
    readonly reaches: boolean;
  }

  /** A loose thing that was hit, or that fell on something, in the last step. */
  export interface Knock3D {
    readonly entity: Entity;
    /** By how much its speed changed, in metres a second: 2 is a chair that tips over, 8 one that is thrown at a wall. */
    readonly speed: number;
    readonly x: number;
    readonly y: number;
    readonly z: number;
  }

  export interface EffectOptions {
    /** How it is turned, in radians; with `yaw` it looks where a figure with the same `yaw` looks. */
    yaw?: number;
    pitch?: number;
    roll?: number;
    /** 2 is twice as large as it was made. */
    size?: number;
    /** Every spark is multiplied by it: `#rrggbb` or `#rrggbbaa`. */
    color?: string;
    /** 2 is twice as fast as it was made. */
    speed?: number;
  }

  /** An effect that was started. One that is over does nothing any more. */
  export interface Effect {
    /** Whether anything of it is still there. */
    readonly exists: boolean;
    /** Puts it somewhere else, and turns it if `yaw` is given: a torch that is carried. */
    move(at: Vec3, yaw?: number): void;
    /** Nothing new comes out of it, and what is there goes on to its end. */
    end(): void;
    /** It is gone at once. */
    stop(): void;
  }

  export interface PhysicsApi {
    /**
     * Throws everything loose (`Body3D`) within `radius` metres away from a point, the nearest with `speed` metres a second, and what is heavier than
     * ten kilograms less far. `lift` is how much of it goes up, 0.5 if you leave it out.
     */
    blast(at: Vec3, radius: number, speed: number, lift?: number): void;
    /** The loose things that were hit in the last step, for the noise that they make. */
    knocks(): readonly Knock3D[];
    raycast2D(origin: Vec2, direction: Vec2, options?: RayOptions): RayHit2D | undefined;
    raycast3D(origin: Vec3, direction: Vec3, options?: RayOptions): RayHit3D | undefined;
    /**
     * The shortest way for somebody who walks, round everything that stands still in the scene. The scene needs a surface to walk on for this:
     * `retro32 navigation <folder>` makes it, once, and again when something has been moved. `undefined` when `from` is more than three metres beside it.
     * A search costs far more than a ray: ask for a way a few times a second, not in every step.
     */
    path3D(from: Vec3, to: Vec3): Path3D | undefined;
  }

  /** What sounds belong to, so that a game can change the loudness of all of them at once: a slider for the music in its menu. */
  export type SoundGroup = 'effects' | 'music' | 'ambience' | 'voice' | 'interface';

  export interface PlayOptions {
    /** Where it comes from: an entity, which it follows, or a point of the level. Without it, it is heard everywhere in the same way. */
    at?: Entity | Vec2 | Vec3;
    /** It is as loud as it can be up to `near`, and not heard any more from `far`: metres in 3D, world units in 2D. */
    near?: number;
    far?: number;
    /** 0 to 2, default 1. */
    volume?: number;
    /** 0.25 to 4, default 1. */
    pitch?: number;
    /** Again and again, until it is stopped or its entity is gone. Default: as the sound was made. */
    loop?: boolean;
    /** Seconds in which it comes in, default 0. */
    fade?: number;
  }

  export interface TrackOptions {
    /** Seconds in which the old one goes and the new one comes, default 1. */
    fade?: number;
    /** 0 to 2, default 1. */
    volume?: number;
  }

  /** A sound that was started. When it is over, or was never heard because there were too many, `playing` is false and the rest does nothing. */
  export interface PlayingSound {
    readonly playing: boolean;
    /** Seconds that it has played. */
    readonly time: number;
    volume: number;
    pitch: number;
    /** Ends it, in so many seconds (default at once). */
    stop(fade?: number): void;
  }

  /**
   * Sounds and music. Sounds are assets of the project and are named by their ids. What is heard is a part of the game like everything else: it is the
   * same in every run, and tests can ask for it. The most sounds at one time are 32, and four of the same one.
   *
   * Many sounds need no script: a scene names its music, a `SoundSource` gives an entity a sound and sounds for its animation events, and a story has
   * steps for them.
   */
  export interface AudioApi {
    /** Starts a sound: `audio.play('slash', { at: this.entity })`. */
    play(sound: string, options?: PlayOptions): PlayingSound;
    /** Ends every one of this sound, or all sounds but the music and the ambience, in `fade` seconds. */
    stop(sound?: string, fade?: number): void;
    /** Whether the sound is heard now. */
    playing(sound: string): boolean;
    /** Goes over to other music. The same music again just goes on. With `undefined` it ends. */
    music(sound: string | undefined, options?: TrackOptions): void;
    /** The same for the sound of a place: wind, a market, rain. */
    ambience(sound: string | undefined, options?: TrackOptions): void;
    /** The loudness of a group, 0 to 2, after changing it to `value` in `fade` seconds. */
    volume(group: SoundGroup, value?: number, fade?: number): number;
    /** The echo of the scene, after changing it: how many seconds a clap is heard (0.1 to 8), and how much of it (0 to 1). */
    echo(seconds?: number, amount?: number): { readonly seconds: number; readonly amount: number };
  }

  /** A game variable: a number, boolean, string (128 characters at most) or a list of up to 16 numbers. */
  export type VarValue = number | boolean | string | readonly number[];

  /**
   * Game variables. Unlike fields of your behavior, they belong to the game:
   * they are part of the state hash, shown in the status object, kept across
   * scene changes and visible to tests and replays. The project declares them
   * (up to 4,096), with what they hold; a name that is not declared is an
   * error here. A number stays between the declared `min` and `max`.
   * Names look like identifiers of up to 32 characters.
   */
  export interface VarsApi {
    get(name: string): VarValue | undefined;
    set(name: string, value: VarValue): void;
    delete(name: string): boolean;
  }

  /**
   * The saved game. It holds the scene, the thing at which the player comes in, the variables and the music. It is no copy of the world: whoever goes
   * on with it comes into the scene as it begins. So what has changed for good, such as a door that is open or a coin that is gone, belongs into `vars`,
   * and `onStart` of that thing looks there.
   *
   * There is one saved game, and each save takes the place of the one before. What a variable does beside it is declared with `keep`: `always` for one
   * that stays also when a new game begins, such as a best score, and `never` for one that does not matter later.
   */
  export interface SavesApi {
    /**
     * Saves the game when the current step ends. `point` is the name of a thing in this scene, such as a lantern, at which the player stands when they
     * go on; without it, they stand where they came in. What was saved can be tried at once with `load`.
     */
    save(point?: string): void;
    /** Goes back to the saved game when the current step ends. Without one it does nothing and returns false. */
    load(): boolean;
    /** Whether there is a saved game. */
    readonly exists: boolean;
    /** Forgets the saved game, for example when the story has come to its end. Variables that are always kept stay. */
    forget(): void;
  }

  /** How far the player has come with a chapter, a quest or an ending. */
  export type ProgressState = 'locked' | 'open' | 'done' | 'failed';

  /**
   * The chapters, quests and endings of the project. A script does not switch them: it changes the variables that they wait for, and the engine
   * works out the rest when the step ends. States only go forward, from locked to open to done or failed.
   */
  export interface ProgressApi {
    /** How far the player has come with the chapter, quest or ending of this id. An id that the project does not have is an error. */
    state(id: string): ProgressState;
    /** Whether it is done; the same as `state(id) === 'done'`. */
    isDone(id: string): boolean;
  }

  /**
   * The words that a script shows, kept in the project instead of in the script (`text.set`): there they can be translated, and the script gets
   * them in the language that is played.
   */
  export interface TextsApi {
    /**
     * The text of this name. `{n}` in it becomes the value called `n`, and `{n:3}` a number with zeros in front, up to three digits: `texts.get('found', { n: 3 })`.
     * What is not among the values stays, and a Text2D then puts the game variable of that name in. A name that the project does not have is an error.
     */
    get(name: string, values?: Readonly<Record<string, string | number>>): string;
  }

  /** The cinematic that plays now. */
  export interface PlayingCinematic {
    readonly id: string;
    /** Where it is, and how long it is, in seconds. */
    readonly time: number;
    readonly seconds: number;
  }

  /**
   * The scenes that play by themselves. While one plays, everything else in the scene stands still and no `onUpdate` is called; its events come to
   * every script (`onCinematicEvent`), also when somebody skips it: then all at once, in their order.
   */
  export interface CinematicsApi {
    /** Plays a cinematic of the scene that is running, from the next step. False when it belongs to another scene. An id that the project does not have is an error. */
    play(id: string): boolean;
    /** Goes to the end of the one that plays, as if the player had skipped it. False when none plays. */
    skip(): boolean;
    /** The one that plays, or `undefined`. */
    readonly playing: PlayingCinematic | undefined;
  }

  /** Log lines appear in the runtime log of the editor and test runs (at most 200 per second, 500 characters each). */
  export interface LogApi {
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
  }

  /**
   * Base class of gameplay scripts. The engine creates one instance per
   * entity that has the script attached, sets `entity` and `props` and
   * calls the lifecycle methods you define. Do not call the constructor
   * yourself, and do not keep state you need in replays only in fields:
   * put it in `vars` or on entities.
   */
  export abstract class Behavior<P extends Props = Props> {
    /** The entity this script is attached to. */
    readonly entity: Entity;
    /** The properties authored on the `Script` component (empty if none). */
    readonly props: P;
    constructor();
    /** Once, when the entity (or the scene) starts, before its first `onUpdate`. */
    onStart?(): void;
    /** Every fixed step, after events, for all scripts in entity order. `dt` is the step length in seconds. */
    onUpdate?(dt: number): void;
    /** A trigger collider overlap with `other` began. For solid tiles, `other` is the entity with the tile map. */
    onTriggerEnter?(other: Entity): void;
    /** A trigger collider overlap with `other` ended (not sent when `other` was destroyed). */
    onTriggerExit?(other: Entity): void;
    /** A named event of one of this entity's animation clips fired. */
    onAnimationEvent?(name: string): void;
    /** This entity's non-looping sprite clip finished. */
    onSpriteFinished?(): void;
    /** This entity's non-looping keyframe clip finished. */
    onAnimationFinished?(): void;
    /** A story came to an event (`[event open-door]` in its text). Every script gets it, so that a door can wait for its own. `player` is the entity that plays the dialogue. */
    onDialogueEvent?(name: string, player: Entity): void;
    /** A dialogue came to its end. Every script gets it. */
    onDialogueEnd?(dialogue: string, player: Entity): void;
    /** A cinematic came to an event on one of its tracks, or somebody skipped it and it came by there. Every script gets it. */
    onCinematicEvent?(name: string, cinematic: string): void;
    /** A cinematic is over, watched or skipped. Every script gets it. */
    onCinematicEnd?(cinematic: string): void;
    /** The entity was destroyed or its scene ended. The entity is already gone: do not use the API on it. */
    onDestroy?(): void;
  }

  export const world: WorldApi;
  export const input: InputApi;
  export const time: TimeApi;
  export const rng: RngApi;
  export const math: MathApi;
  export const physics: PhysicsApi;
  export const audio: AudioApi;
  export const vars: VarsApi;
  export const saves: SavesApi;
  export const progress: ProgressApi;
  export const texts: TextsApi;
  export const cinematics: CinematicsApi;
  export const log: LogApi;
}
