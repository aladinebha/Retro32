/**
 * Everything a person can do in the editor, as one list (ADR 0041): a name, when it can be done, its keys and what it does. The menus, the keyboard and the
 * search ("Find or do") read this list, so that nothing has two names or two shortcuts.
 */
import type { Icon } from './icons.tsx';
import type { PlaceId } from './places/places.ts';

export interface Action {
  /** Stable, for a menu that names it: `edit.undo`. */
  id: string;
  title: string;
  /** The place or the part of the editor that it belongs to, for a person who reads the list. */
  where: string;
  icon?: Icon;
  /** `Mod+Shift+Z`; Mod is Ctrl, or Command on a Mac. One letter alone is a key of the scene view, which listens for itself. */
  keys?: string;
  /** Other keys that do the same. */
  also?: readonly string[];
  /** Other words that somebody may look for. */
  words?: string;
  /** Whether it can be done now. */
  when?(): boolean;
  run(): void;
}

/** What a shortcut is made of. */
export interface Chord {
  mod: boolean;
  shift: boolean;
  alt: boolean;
  /** As `KeyboardEvent.key` has it, in lower case. */
  key: string;
}

export function chordOf(keys: string): Chord {
  const parts = keys.split('+');
  const key = (parts.pop() ?? '').toLowerCase();
  return { mod: parts.includes('Mod'), shift: parts.includes('Shift'), alt: parts.includes('Alt'), key };
}

/** Keys of the scene view: it has them while it has the focus, and the page leaves them alone. */
export const isPlain = (keys: string): boolean => !/^(Mod|Alt)\+/.test(keys);

type Pressed = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

export function pressed(e: Pressed, keys: string): boolean {
  const c = chordOf(keys);
  if ((e.ctrlKey || e.metaKey) !== c.mod || e.altKey !== c.alt || e.shiftKey !== c.shift) return false;
  // With Alt or Shift some keyboards write another character; the digit is then known by its place.
  return e.key.toLowerCase() === c.key || (/^\d$/.test(c.key) && e.code === `Digit${c.key}`);
}

/** The action that a key press means, if it can be done now. */
export function actionFor(actions: readonly Action[], e: Pressed): Action | undefined {
  return actions.find((a) => [a.keys, ...(a.also ?? [])].some((k) => k !== undefined && !isPlain(k) && pressed(e, k)) && (a.when?.() ?? true));
}

const onMac = (): boolean => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

/** A shortcut as the keys are labelled: `Ctrl Shift Z`, or `⌘ ⇧ Z` on a Mac. */
export function keysText(keys: string, mac: boolean = onMac()): string {
  const names: Record<string, string> = mac ? { Mod: '⌘', Shift: '⇧', Alt: '⌥' } : { Mod: 'Ctrl' };
  return keys
    .split('+')
    .map((k) => names[k] ?? k)
    .join(' ');
}

/** For `aria-keyshortcuts`, which has its own names. */
export const ariaKeys = (keys: string): string => keys.replace('Mod', onMac() ? 'Meta' : 'Control');

/** Whatever the list needs of the open project. */
export interface ActionContext {
  can: {
    undo(): string | undefined;
    redo(): string | undefined;
    save(): boolean;
    /** How many things are selected in the scene. */
    chosen(): number;
    /** Copied things that can be put here. */
    paste(): boolean;
    playing(): boolean;
    /** The game was saved when it was played here. */
    goOn(): boolean;
    /** The scene view is on the screen. */
    view(): boolean;
    place(): PlaceId;
    paints(): boolean;
    /** The selected thing can be animated. */
    animates(): boolean;
  };
  icons: Partial<Record<string, Icon>>;
  go(place: PlaceId): void;
  undo(): void;
  redo(): void;
  save(): void;
  play(): void;
  goOn(): void;
  stop(): void;
  find(): void;
  assets(): void;
  console(): void;
  keys(): void;
  leave(): void;
  download(): void;
  publish(): void;
  renameGame(): void;
  settings(): void;
  addThing(): void;
  addAsset(): void;
  addSound(): void;
  newScene(): void;
  newFilm(): void;
  newDialogue(): void;
  newCharacter(): void;
  newNote(): void;
  newPart(kind: 'act' | 'chapter' | 'quest' | 'ending'): void;
  map(): void;
  languages(): void;
  newScript(): void;
  newSharedScript(): void;
  duplicate(): void;
  remove(): void;
  copy(): void;
  cut(): void;
  paste(): void;
  chooseAll(): void;
  chooseNone(): void;
  prefab(): void;
  group(): void;
  animate(): void;
  paint(): void;
  tool(tool: 'move' | 'rotate' | 'scale' | 'pan'): void;
  view(what: 'grid' | 'snap' | 'shapes' | 'in' | 'out' | 'all' | 'selection' | 'game'): void;
}

/** The list for an open project. */
export function projectActions(c: ActionContext): Action[] {
  const { can, icons } = c;
  const some = (): boolean => can.place() === 'scene' && can.chosen() > 0;
  const seen = (): boolean => can.view();
  const list: Action[] = [
    { id: 'edit.undo', title: 'Undo', where: 'Everywhere', keys: 'Mod+Z', words: 'take back', when: () => can.undo() !== undefined, run: c.undo },
    { id: 'edit.redo', title: 'Redo', where: 'Everywhere', keys: 'Mod+Shift+Z', also: ['Mod+Y'], when: () => can.redo() !== undefined, run: c.redo },
    { id: 'edit.find', title: 'Find or do', where: 'Everywhere', keys: 'Mod+K', words: 'search command palette', run: c.find },
    { id: 'game.play', title: 'Play', where: 'Play', keys: 'Mod+Enter', words: 'start run test', when: () => !can.playing(), run: c.play },
    { id: 'game.goOn', title: 'Play from the saved game', where: 'Play', words: 'go on continue load checkpoint', when: can.goOn, run: c.goOn },
    { id: 'game.stop', title: 'Stop the game', where: 'Play', keys: 'Mod+Enter', words: 'end quit', when: can.playing, run: c.stop },
    { id: 'go.story', title: 'Go to Story', where: 'Places', keys: 'Alt+1', words: 'dialogue text write characters variables', run: () => c.go('story') },
    { id: 'go.map', title: 'Map of the story', where: 'Places', keys: 'Alt+M', words: 'chapters quests endings acts gaps overview progress', run: c.map },
    {
      id: 'go.languages',
      title: 'Languages and recordings',
      where: 'Places',
      keys: 'Alt+L',
      words: 'translate translation voices speech localize french',
      run: c.languages,
    },
    { id: 'go.scene', title: 'Go to Scene', where: 'Places', keys: 'Alt+2', words: 'level map things', run: () => c.go('scene') },
    { id: 'go.animate', title: 'Go to Animate', where: 'Places', keys: 'Alt+3', words: 'sprites sheets clips timeline', run: () => c.go('animate') },
    { id: 'go.code', title: 'Go to Code', where: 'Places', keys: 'Alt+4', words: 'scripts', run: () => c.go('code') },
    { id: 'show.assets', title: 'Show or hide the assets', where: 'Everywhere', keys: 'Alt+A', words: 'pictures sounds files drawer', run: c.assets },
    { id: 'show.console', title: 'Show or hide the console', where: 'Everywhere', keys: 'Alt+C', words: 'log errors messages', run: c.console },
    { id: 'show.keys', title: 'Show the keys', where: 'Everywhere', words: 'keyboard shortcuts help', run: c.keys },
    { id: 'project.save', title: 'Save now', where: 'Game', keys: 'Mod+S', when: can.save, run: c.save },
    { id: 'project.rename', title: 'Rename the game', where: 'Game', run: c.renameGame },
    { id: 'project.settings', title: 'Game settings', where: 'Game', words: 'screen size pixels start scene project', run: c.settings },
    { id: 'project.download', title: 'Download the game as a ZIP file', where: 'Game', words: 'export backup save as', run: c.download },
    { id: 'project.publish', title: 'Publish the game', where: 'Game', words: 'share friend itch website web export give release', run: c.publish },
    { id: 'project.leave', title: 'All games', where: 'Game', words: 'close home library back projects', run: c.leave },
    { id: 'add.thing', title: 'Add a thing', where: 'Scene', words: 'entity new create sprite text light camera', run: c.addThing },
    { id: 'add.asset', title: 'Add a picture, sheet or shape', where: 'Assets', words: 'asset new import texture mesh', run: c.addAsset },
    { id: 'add.sound', title: 'Add a sound', where: 'Assets', words: 'music audio import new', run: c.addSound },
    { id: 'add.film', title: 'New cinematic', where: 'Animate', words: 'cutscene film movie intro opening camera scene that plays by itself', run: c.newFilm },
    { id: 'add.scene', title: 'New scene', where: 'Scene', words: 'level add create', run: c.newScene },
    { id: 'add.dialogue', title: 'New dialogue', where: 'Story', words: 'text add create', run: c.newDialogue },
    { id: 'add.chapter', title: 'New chapter', where: 'Story', words: 'add create progress', run: () => c.newPart('chapter') },
    { id: 'add.quest', title: 'New quest', where: 'Story', words: 'task mission goal add create progress', run: () => c.newPart('quest') },
    { id: 'add.ending', title: 'New ending', where: 'Story', words: 'end finish add create progress', run: () => c.newPart('ending') },
    { id: 'add.note', title: 'New note', where: 'Story', words: 'lore idea plan todo add create', run: c.newNote },
    { id: 'add.act', title: 'New act', where: 'Story', words: 'part add create progress', run: () => c.newPart('act') },
    { id: 'add.character', title: 'New character', where: 'Story', words: 'person add create', run: c.newCharacter },
    { id: 'add.script', title: 'New script', where: 'Code', words: 'behaviour add create', run: c.newScript },
    {
      id: 'add.shared-script',
      title: 'New code for several scripts',
      where: 'Code',
      words: 'shared functions constants module import library',
      run: c.newSharedScript,
    },
    { id: 'thing.duplicate', title: 'Duplicate', where: 'Scene', keys: 'Mod+D', words: 'copy again', when: some, run: c.duplicate },
    { id: 'thing.copy', title: 'Copy', where: 'Scene', keys: 'Mod+C', when: some, run: c.copy },
    { id: 'thing.cut', title: 'Cut', where: 'Scene', keys: 'Mod+X', when: some, run: c.cut },
    { id: 'thing.paste', title: 'Paste', where: 'Scene', keys: 'Mod+V', when: () => can.place() === 'scene' && can.paste(), run: c.paste },
    { id: 'thing.delete', title: 'Delete', where: 'Scene', keys: 'Delete', words: 'remove', when: some, run: c.remove },
    { id: 'thing.group', title: 'Put into a group', where: 'Scene', keys: 'Mod+G', words: 'parent together folder', when: some, run: c.group },
    { id: 'thing.prefab', title: 'Turn into a prefab', where: 'Scene', words: 'template stamp reuse', when: some, run: c.prefab },
    { id: 'thing.all', title: 'Select everything', where: 'Scene', keys: 'Mod+A', when: () => can.place() === 'scene', run: c.chooseAll },
    { id: 'thing.none', title: 'Select nothing', where: 'Scene', words: 'deselect clear', when: some, run: c.chooseNone },
    { id: 'thing.animate', title: 'Animate the selected thing', where: 'Animate', words: 'pose movement clip', when: can.animates, run: c.animate },
    { id: 'tool.move', title: 'Move', where: 'Tools', keys: 'V', when: seen, run: () => c.tool('move') },
    { id: 'tool.rotate', title: 'Rotate', where: 'Tools', keys: 'R', words: 'turn', when: seen, run: () => c.tool('rotate') },
    { id: 'tool.scale', title: 'Scale', where: 'Tools', keys: 'S', words: 'size larger smaller', when: seen, run: () => c.tool('scale') },
    { id: 'tool.pan', title: 'Hand', where: 'Tools', keys: 'H', words: 'pan scroll view', when: seen, run: () => c.tool('pan') },
    { id: 'tool.paint', title: 'Paint tiles', where: 'Tools', keys: 'T', words: 'brush tilemap level', when: can.paints, run: c.paint },
    { id: 'view.grid', title: 'Show or hide the grid', where: 'View', when: seen, run: () => c.view('grid') },
    { id: 'view.snap', title: 'Snap to the grid, or not', where: 'View', when: seen, run: () => c.view('snap') },
    { id: 'view.shapes', title: 'Show or hide collision shapes', where: 'View', words: 'collider', when: seen, run: () => c.view('shapes') },
    { id: 'view.in', title: 'Zoom in', where: 'View', keys: '+', when: seen, run: () => c.view('in') },
    { id: 'view.out', title: 'Zoom out', where: 'View', keys: '-', when: seen, run: () => c.view('out') },
    { id: 'view.game', title: 'Show what the player sees', where: 'View', keys: 'Home', words: 'camera game view', when: seen, run: () => c.view('game') },
    { id: 'view.all', title: 'Show the whole scene', where: 'View', words: 'fit everything zoom', when: seen, run: () => c.view('all') },
    {
      id: 'view.selection',
      title: 'Show the selected thing',
      where: 'View',
      keys: 'F',
      words: 'frame focus zoom',
      when: () => seen() && some(),
      run: () => c.view('selection'),
    },
  ];
  return list.map((a) => {
    const icon = icons[a.id];
    return icon ? { ...a, icon } : a;
  });
}
