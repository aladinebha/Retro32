/**
 * The screen of an open project. Five places share it (ADR 0040): Story, Scene, Animate, Code and Play. Around the one that is open are the top bar, the
 * list of what is there, what is selected, and under it the assets and the console; on a phone these are sheets that open from the bottom. What has been
 * opened in a place stays there while the person is in another one.
 */
import { beginningAt, nameOf, progressOf, type RObject, storyOf } from '@retro32/commands';
import { inLanguage } from '@retro32/protocol/texts';
import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { type Action, type ActionContext, actionFor, projectActions } from './actions.ts';
import type { EditorApp, Session } from './app-state.ts';
import { Approvals } from './approvals.tsx';
import { AssetList } from './assets.tsx';
import { moverOf } from './character-model.ts';
import { scriptCompiler } from './compile-client.ts';
import { downloadProject } from './download.ts';
import { Drafts } from './drafts.ts';
import { Edits } from './edit.ts';
import { EXAMPLE_INFO } from './examples.ts';
import type { Found } from './finder.ts';
import { forgetOrigin, originOf, type Place } from './first-steps.ts';
import { FirstStepsBar, pointAt } from './first-steps-bar.tsx';
import { Hierarchy, THING_ACTIONS } from './hierarchy.tsx';
import type { EditorHost } from './host.ts';
import {
  IconAnimate,
  IconAssets,
  IconCamera,
  IconClose,
  IconConsole,
  IconCopy,
  IconCut,
  IconDownload,
  IconGrid,
  IconGroup,
  IconHand,
  IconKeyboard,
  IconMagnet,
  IconMap,
  IconMore,
  IconMove,
  IconPaste,
  IconPen,
  IconPlay,
  IconPlus,
  IconPrefab,
  IconRedo,
  IconRotate,
  IconSave,
  IconScale,
  IconShare,
  IconSliders,
  IconStop,
  IconTiles,
  IconTrash,
  IconUndo,
  IconZoomIn,
  IconZoomOut,
} from './icons.tsx';
import { Inspector } from './inspector.tsx';
import { ModelImports } from './model-bring.tsx';
import { PictureImports, useFileDrop } from './picture-bring.tsx';
import { AnimateList, openFirstMove } from './places/animate-list.tsx';
import { CodeSide } from './places/code-side.tsx';
import { filmPart, useFilms } from './places/load-films.ts';
import { keepWhere, whereWas } from './places/place-keep.ts';
import { type PlaceId, placeOf } from './places/places.ts';
import { useLanguages, useStoryMap } from './places/story/load-parts.ts';
import { NoteBuffer, NoteScreen } from './places/story/notes.tsx';
import { ConsolePanel, ConsoleToggle, PlayView } from './play.tsx';
import { DomFramePort } from './play-frame.ts';
import type { Where } from './play-model.ts';
import { PlaySession, type PlayState } from './play-session.ts';
import { assetsOf, entityOf, sceneOf, scenesOf } from './project-view.ts';
import { loadSchemas, type SchemaSet } from './schemas.ts';
import { ScriptBuffer } from './script-buffer.ts';
import { scriptEntries } from './script-model.ts';
import { CodeScreen, ScriptList } from './scripts.tsx';
import type { SheetEditor } from './sheet-editor.tsx';
import { Asks } from './shell/asks.tsx';
import { BottomBar } from './shell/bottom-bar.tsx';
import { PLACE_ICON, PlaceButtons } from './shell/place-buttons.tsx';
import { TopBar } from './shell/top-bar.tsx';
import { StoryList, StoryScreen } from './story.tsx';
import { StoryBuffer } from './story-buffer.ts';
import { passageAt, playFrom } from './story-model.ts';
import type { BufferState, TextBuffer } from './text-buffer.ts';
import type { Painting } from './tile-model.ts';
import { dismissActionToasts, messageOf, toast } from './toasts.ts';
import { itemsOf, MenuButton } from './ui/menu.tsx';
import { EditorUi, filmsIn, type Posing } from './ui-state.ts';
import type { UpdateWatch } from './update.ts';
import { UpdateBar } from './update-bar.tsx';
import { useMedia, useSelected, useStore } from './use-store.ts';
import { Viewport } from './viewport.tsx';
import { Viewport3D } from './viewport3d.tsx';

export interface EditorScreenProps {
  app: EditorApp;
  session: Session;
  /** It was opened to be played: that begins at once. */
  play?: boolean;
  /** Called when the person leaves the project (after it has been saved). */
  onLeave(): void;
  /** Whether a newer editor has taken over; the bar that says so reloads only after saving this project. */
  updates?: UpdateWatch | undefined;
}

/** What opens over a place on a phone. */
type Panel = 'list' | 'side' | 'assets' | 'console';

const phaseOf = (s: PlayState): PlayState['phase'] => s.phase;
const pathOf = (s: BufferState): string | undefined => s.path;
const isPainting = (p: Painting | undefined): boolean => p !== undefined;
const isPosing = (p: Posing | undefined): boolean => p !== undefined;
const atOf = (s: BufferState): BufferState['at'] => s.at;

async function flushAll(texts: readonly TextBuffer[]): Promise<void> {
  for (const t of texts) await t.flush();
}

export function EditorScreen({ app, session, play: begin, onLeave, updates }: EditorScreenProps) {
  const { host } = session;
  const wide = useMedia('(min-width: 900px)');
  const [sheet, setSheet] = useState<Panel | undefined>(undefined);
  const was = useMemo(() => whereWas(session.entry.id), [session.entry.id]);
  const ui = useMemo(() => {
    const made = new EditorUi(host);
    made.onCover = (picture) => void app.keepCover(session.entry.id, picture);
    for (const [scene, look] of Object.entries(was?.looks ?? {})) made.looks.set(scene, look);
    if (was?.scene !== undefined && sceneOf(host.project, was.scene)) made.showScene(was.scene);
    if (entityOf(sceneOf(host.project, made.scene), was?.entity)) made.select(was?.entity);
    return made;
  }, [host, was]);
  const scripts = useMemo(() => new ScriptBuffer(host), [host]);
  const story = useMemo(() => new StoryBuffer(host, { drafts: new Drafts(session.entry.id) }), [host, session.entry.id]);
  const notes = useMemo(() => new NoteBuffer(host), [host]);
  const texts = useMemo(() => [scripts, story, notes] as const, [scripts, story, notes]);
  const edits = useMemo(() => new Edits(host, ui, scripts, story, notes), [host, ui, scripts, story, notes]);
  useEffect(() => () => ui.dispose(), [ui]);
  useEffect(() => {
    if (session.convertedFrom !== undefined)
      toast(
        'info',
        'This project was made with an older version of the editor and has been converted. When it is saved, your old files are kept too: the list of projects has a button to download them.',
        { ms: 12_000 },
      );
  }, [session]);
  // A message with an Undo button is about this project; it must not outlive it.
  useEffect(() => dismissActionToasts, []);
  useEffect(
    () => () => {
      for (const t of texts) t.dispose();
    },
    [texts],
  );
  useEffect(() => {
    if (wide) setSheet(undefined);
  }, [wide]);
  const schemas = useSchemas(host);
  useKeepSafe(host, texts);
  const place = useStore(ui.place);

  // -- the game
  const port = useMemo(() => new DomFramePort(), [host]);
  /** Where the story begins when a part of it is played; else the game begins at its start. */
  const from = useRef<Beginning | undefined>(undefined);
  const play = useMemo(
    () =>
      new PlaySession({
        read: () => {
          const { project } = host;
          const at = from.current;
          const part =
            at && 'dialogue' in at ? playFrom(project, at.dialogue, at.passage) : at && 'film' in at ? filmPart()?.playFilm(project, at.film) : undefined;
          const trial = at && 'part' in at ? trialOf(project, at.part) : undefined;
          const language = at && 'language' in at ? at.language : undefined;
          return { project: inLanguage(part ?? project, language), files: host.files, revision: host.state.get().revision, trial };
        },
        compiler: scriptCompiler(),
        port,
        // What is being typed goes into the project before the game is made from it.
        before: () => flushAll(texts),
      }),
    [host, port, texts],
  );
  useEffect(
    () => () => {
      play.dispose();
      port.dispose();
    },
    [play, port],
  );
  // The screen redraws when the game starts or stops, not for every statistic the game reports.
  const phase = useSelected(play.state, phaseOf);
  const playing = phase !== 'idle';
  /** What is open under each place on a wide screen, one thing at a time: the place keeps the room it needs, and has it as it was when somebody comes back. */
  const [drawers, setDrawers] = useState<Partial<Record<PlaceId, 'assets' | 'console'>>>({ play: 'console' });
  const setDrawer = (what: 'assets' | 'console' | undefined): void => setDrawers((d) => ({ ...d, [ui.place.get()]: what }));
  /** The place that Play was pressed in: Stop goes back to it. */
  const before = useRef<PlaceId>('scene');
  const enterPlay = (): void => {
    if (ui.place.get() !== 'play') before.current = ui.place.get();
    ui.go('play');
    if (wide) setDrawer('console');
    setSheet(undefined);
  };
  const start = (part?: Beginning): void => {
    from.current = part;
    enterPlay();
    void play.start();
  };
  const goOn = (): void => {
    from.current = undefined;
    enterPlay();
    void play.start({ goOn: true });
  };
  useEffect(() => {
    if (!playing && ui.place.get() === 'play') ui.go(before.current);
  }, [playing, ui]);
  /** Plays the open dialogue from the passage that has this line. */
  const playHere = async (line: number): Promise<void> => {
    await story.flush();
    const { path, text, refused } = story.state.get();
    if (path === undefined) return;
    const known = storyOf(host.project).dialogues?.find((d) => d.id === path)?.passages ?? [];
    const passage = known.find((x) => x.id === passageAt(text, line))?.id;
    if (!playFrom(host.project, path, passage))
      return toast('error', 'Nothing shows dialogues yet. Add what shows them first: the buttons are under the text.');
    if (refused) toast('info', 'The text has a mistake, so the game plays the text before it.');
    start({ dialogue: path, passage });
  };
  /** Plays the game from where a chapter, a quest or an ending opens. */
  const testFrom = async (part: string): Promise<void> => {
    await flushAll(texts);
    try {
      beginningAt(host.project, part);
      start({ part });
    } catch (e) {
      toast('error', messageOf(e));
    }
  };
  // A game that did not start, or stopped with an error, is explained in the console: on a phone it is brought up, on a large screen it is already there.
  useEffect(() => {
    if (phase === 'error' && !wide) setSheet('console');
  }, [phase, wide]);

  // -- what makes way on a phone: whoever opens something wants to see it, and not the panel that it was opened from
  const script = useSelected(scripts.state, pathOf);
  const dialogue = useSelected(story.state, pathOf);
  const at = useSelected(scripts.state, atOf);
  const sheetId = useStore(ui.sheet);
  const painting = useSelected(ui.painting, isPainting);
  const posing = useSelected(ui.posing, (p) => p?.entity);
  const film = useSelected(ui.film, (f) => f?.id);
  const onLanguages = useStore(ui.languages);
  const onMap = useStore(ui.map) && !onLanguages;
  const note = useSelected(notes.state, pathOf);
  const noting = useStore(ui.noting) && note !== undefined;
  const storyMap = useStoryMap(place === 'story' && onMap);
  const languages = useLanguages(place === 'story' && onLanguages);
  useEffect(() => {
    setSheet((cur) => (cur === 'side' ? cur : undefined));
  }, [script, dialogue, at, sheetId, film, onMap, onLanguages, note, noting]);
  useEffect(() => {
    if (painting || posing !== undefined) setSheet(undefined);
  }, [painting, posing]);
  // Another place has other panels.
  useEffect(() => ui.place.subscribe(() => setSheet((cur) => (cur === 'assets' ? cur : undefined))), [ui]);

  // -- going somewhere
  /** Opens a place. One with nothing open opens the first thing that there is, so that nobody looks at an empty screen. */
  const goTo = useCallback(
    (to: PlaceId): void => {
      ui.go(to);
      const { project } = host;
      if (to === 'story' && story.path === undefined && !ui.map.get() && !ui.languages.get()) {
        const first = storyOf(project).dialogues?.[0];
        if (progressOf(project).length > 0) ui.map.set(true);
        else if (first) void edits.openDialogue(first.id);
      } else if (to === 'code' && scripts.path === undefined) {
        const first = scriptEntries(project, host.files)[0];
        if (first) void edits.openScript(first.path);
      } else if (to === 'animate') openFirstMove(host, ui);
    },
    [host, ui, edits, story, scripts],
  );
  useWhereabouts({ id: session.entry.id, was, ui, host, edits, scripts, story, goTo, atEnd: () => begin && start() });
  const [origin, setOrigin] = useState(() => originOf(session.entry.id));
  const steps = EXAMPLE_INFO.find((e) => e.id === origin)?.steps ?? [];
  /** The first steps in a project that was made from a game. */
  const goToStep = async (step: Place): Promise<void> => {
    setSheet(undefined);
    if ('dialogue' in step) return void edits.openDialogue(step.dialogue);
    if ('sheet' in step) return ui.openSheet(step.sheet);
    if ('part' in step) return openMap(step.part);
    let there: boolean;
    let name: string;
    if ('character' in step) {
      name = step.character;
      goTo('story');
      if (!wide) setSheet('list');
      there = await pointAt(`name-of-${name}`, wide);
    } else {
      name = 'paint' in step ? step.paint : 'show' in step ? step.show : 'pose' in step ? step.pose : step.entity;
      ui.go('scene');
      const { project } = host;
      ui.showScene(('scene' in step ? step.scene : undefined) ?? (typeof project.entryScene === 'string' ? project.entryScene : ui.scene));
      const entity = sceneOf(project, ui.scene)?.entities.find((e) => e.name === name);
      if (entity && 'paint' in step) return void edits.startPainting(entity.id);
      ui.paint(undefined);
      ui.pose(undefined);
      ui.select(entity?.id);
      if (entity && 'show' in step) return ui.show(entity.id);
      if (entity && 'pose' in step) {
        ui.pose(entity.id, step.clip);
        if (ui.posing.get()?.clip === step.clip) return;
      }
      if (entity && 'field' in step && !wide) setSheet('side');
      there = entity !== undefined && 'field' in step && (await pointAt(`f-${step.field}`, wide, `c-${step.field.split('.')[0]}-title`));
    }
    if (!there) toast('info', `"${name}" is not there any more, or does not have this setting now.`);
  };
  const closeSteps = (): void => {
    forgetOrigin(session.entry.id);
    setOrigin(undefined);
  };
  const openFromConsole = (where: Where): void => void edits.openScript(where.file, { line: where.line, column: where.column });
  const drawer = drawers[place];
  const writing = useWriting(`${place} ${script ?? ''} ${dialogue ?? ''} ${note ?? ''}`);
  const toggleAssets = (): void => (wide ? setDrawer(drawer === 'assets' ? undefined : 'assets') : setSheet(sheet === 'assets' ? undefined : 'assets'));
  const toggleConsole = (): void => (wide ? setDrawer(drawer === 'console' ? undefined : 'console') : setSheet(sheet === 'console' ? undefined : 'console'));
  const openMap = (part?: string): void => {
    if (part !== undefined) ui.part.set(part);
    ui.languages.set(false);
    ui.map.set(true);
    ui.go('story');
    setSheet(undefined);
  };
  const openLanguages = (): void => {
    ui.languages.set(true);
    ui.go('story');
    setSheet(undefined);
  };
  const openFound = (f: Found): void => {
    const { scene, entity, id, line } = f.at ?? {};
    if (f.action) f.action.run();
    else if (scene !== undefined) {
      ui.go('scene');
      ui.showScene(scene);
      if (entity !== undefined) ui.show(entity);
    } else if (id === undefined) return;
    else if (f.kind === 'dialogue') void edits.openDialogue(id);
    else if (f.kind === 'film') ui.openFilm(id);
    else if (f.kind === 'part') openMap(id);
    else if (f.kind === 'note') void edits.openNote(id);
    else if (f.kind === 'line') void edits.openDialogue(id, line);
    else if (f.kind === 'script') void edits.openScript(id);
    else if (f.kind === 'prefab') {
      ui.openPrefab(id);
      if (!wide) setSheet('side');
    } else if (f.kind === 'character') {
      goTo('story');
      if (!wide) setSheet('list');
      void pointAt(`name-of-${id}`, wide);
    } else if (f.kind === 'asset') {
      ui.selectAsset(id);
      if (wide) setDrawer('assets');
      else setSheet('assets');
    }
  };
  const leave = async (): Promise<void> => {
    await flushAll(texts);
    if (await app.close()) onLeave();
  };

  // -- what can be done: one list, for the menus, the keys and the search
  const doing: ActionContext = {
    can: {
      undo: () => host.state.get().undoLabel,
      redo: () => host.state.get().redoLabel,
      save: () => {
        const s = host.state.get();
        return !s.saving && (s.dirty || s.saveError !== undefined || texts.some((t) => t.pending));
      },
      chosen: () => ui.chosen.length,
      paste: () => edits.copied.get().length > 0,
      playing: () => play.state.get().phase !== 'idle',
      goOn: () => play.state.get().saved !== undefined,
      view: () => ui.place.get() === 'scene' && ui.tools.get() !== undefined,
      place: () => ui.place.get(),
      paints: () => ui.place.get() === 'scene' && host.project.kind !== '3d',
      animates: () => {
        const scene = sceneOf(host.project, ui.scene);
        return scene !== undefined && ui.entity !== undefined && (moverOf(scene, ui.entity) !== undefined || sheetOfThing(host, ui) !== undefined);
      },
    },
    icons: ICONS,
    go: goTo,
    undo: () => void edits.undo(),
    redo: () => void edits.redo(),
    save: () => void edits.save(),
    play: () => start(),
    goOn,
    stop: () => play.stop(),
    find: () => ui.asking.set('find'),
    assets: toggleAssets,
    console: toggleConsole,
    keys: () => ui.asking.set('keys'),
    leave: () => void leave(),
    download: () => void downloadProject(app, session.entry.id),
    publish: () => {
      // The game page keeps one game of the editor at a time.
      play.stop();
      void flushAll(texts).then(() => ui.asking.set('publish'));
    },
    renameGame: () => ui.asking.set('game name'),
    settings: () => {
      ui.go('scene');
      ui.prefab.set(undefined);
      ui.select(undefined);
      if (!wide) setSheet('side');
      void pointAt('project-name-field', false);
    },
    addThing: () => {
      ui.go('scene');
      ui.asking.set('thing');
    },
    addAsset: () => ui.asking.set('asset'),
    addSound: () => ui.asking.set('sound'),
    newScene: () => ui.asking.set('scene'),
    newFilm: () => ui.asking.set('cinematic'),
    newDialogue: () => ui.asking.set('dialogue'),
    newCharacter: () => {
      goTo('story');
      ui.asking.set('character');
    },
    newNote: () => ui.asking.set('note'),
    newPart: (kind) => ui.asking.set(kind),
    map: () => openMap(),
    languages: openLanguages,
    newScript: () => ui.asking.set('script'),
    newSharedScript: () => ui.asking.set('shared script'),
    duplicate: () => void edits.duplicateEntities(ui.chosen),
    remove: () => void edits.deleteEntities(ui.chosen),
    copy: () => said(edits.copyEntities(ui.chosen), 'Copied'),
    cut: () => {
      edits.copyEntities(ui.chosen);
      void edits.deleteEntities(ui.chosen);
    },
    paste: () => void edits.pasteEntities(),
    chooseAll: () => ui.choose((sceneOf(host.project, ui.scene)?.entities ?? []).map((e) => e.id)),
    chooseNone: () => ui.select(undefined),
    prefab: () => (ui.chosen.length > 1 ? void edits.makePrefabs(ui.chosen) : ui.asking.set('prefab name')),
    group: () => ui.asking.set('group name'),
    animate: () => {
      const id = sheetOfThing(host, ui);
      if (id !== undefined) ui.openSheet(id);
      else ui.pose(ui.entity);
    },
    paint: () => void edits.startPainting(),
    tool: (tool) => ui.tools.get()?.setTool(tool),
    view: (what) => {
      const t = ui.tools.get();
      if (!t) return;
      if (what === 'grid') t.toggleGrid();
      else if (what === 'snap') t.toggleSnap();
      else if (what === 'shapes') t.toggleColliders();
      else if (what === 'in') t.zoomStep(1);
      else if (what === 'out') t.zoomStep(-1);
      else if (what === 'all') t.fitAll();
      else if (what === 'selection') t.frameSelection();
      else t.showGame();
    },
  };
  // The list is made once; what it calls is what this screen would do now.
  const now = useRef(doing);
  now.current = doing;
  const actions = useMemo(() => projectActions(latest(now)), []);
  useShortcuts(host, actions);

  // -- the parts
  const info = placeOf(place);
  const list: ComponentChildren =
    place === 'scene' ? (
      <Hierarchy host={host} ui={ui} edits={edits} actions={actions} />
    ) : place === 'story' ? (
      <StoryList host={host} ui={ui} buffer={story} notes={notes} edits={edits} />
    ) : place === 'code' ? (
      <ScriptList host={host} ui={ui} buffer={scripts} edits={edits} />
    ) : place === 'animate' ? (
      <AnimateList host={host} ui={ui} />
    ) : null;
  // The sprite editor has its own panel on the right.
  const hasMap = place === 'story' && onMap;
  const hasSide = hasMap || place === 'scene' || place === 'code' || (place === 'animate' && (posing !== undefined || film !== undefined));
  const sideName = hasMap ? 'Details' : info.side;
  const films = useFilms(film !== undefined);
  const side: ComponentChildren = !hasSide ? null : hasMap ? (
    storyMap && <storyMap.StoryPart host={host} ui={ui} edits={edits} play={play} onTest={(id) => void testFrom(id)} />
  ) : place === 'animate' && film !== undefined ? (
    films && <films.FilmPanel host={host} ui={ui} edits={edits} />
  ) : place === 'code' ? (
    <CodeSide host={host} ui={ui} edits={edits} scripts={scripts} schemas={schemas} />
  ) : (
    <Inspector host={host} ui={ui} edits={edits} schemas={schemas} actions={actions} onDownload={() => void downloadProject(app, session.entry.id)} />
  );
  const sideMenu =
    place === 'scene' ? (
      <MenuButton label="What can be done with it" class="icon" right items={() => itemsOf(actions, THING_ACTIONS)}>
        <IconMore />
      </MenuButton>
    ) : null;
  // The scene view is made when it is first needed, and stays.
  const seen = useRef(false);
  seen.current ||= place === 'scene' || posing !== undefined;
  const sceneShown = place === 'scene' || (place === 'animate' && sheetId === undefined && posing !== undefined);
  const dropping = useFileDrop(ui, edits);

  return (
    <div class={`screen editor at-${place}${writing ? ' writing' : ''}`}>
      <TopBar host={host} ui={ui} actions={actions} texts={texts} play={play} playing={playing} wide={wide} onLeave={leave} onGo={goTo} />
      <Approvals host={host} />
      <UpdateBar watch={updates} beforeReload={() => edits.save()} />
      {session.issues.length > 0 ? (
        <output class="bar warn">
          This project opened with {session.issues.length} problem{session.issues.length === 1 ? '' : 's'}; the first change has to fix{' '}
          {session.issues.length === 1 ? 'it' : 'them'}. First: {session.issues[0]}
        </output>
      ) : null}
      {steps.length > 0 && (wide || place !== 'play') ? (
        <FirstStepsBar steps={steps} wide={wide} onGo={(step) => void goToStep(step)} onClose={closeSteps} />
      ) : null}
      <div class={`workspace ${wide ? 'wide' : 'narrow'}${list ? ' has-list' : ''}${hasSide ? ' has-side' : ''}`}>
        {list && (wide || sheet === 'list') ? (
          <aside class={`panel list${wide ? '' : ' sheet'}`} aria-label={info.list}>
            {wide ? null : <PanelHead title={info.list ?? ''} onClose={() => setSheet(undefined)} />}
            {list}
          </aside>
        ) : null}
        <div class="stage-col">
          <main class="viewport" aria-label={info.title}>
            {seen.current ? (
              <div class="vp-holder" inert={!sceneShown}>
                <SceneViewport host={host} ui={ui} edits={edits} />
              </div>
            ) : null}
            {sheetId !== undefined ? (
              <div class="sheet-holder" hidden={place !== 'animate'}>
                <SheetScreen key={sheetId} id={sheetId} host={host} ui={ui} edits={edits} />
              </div>
            ) : null}
            {film !== undefined ? (
              <div class="sheet-holder" hidden={place !== 'animate'}>
                {films ? (
                  <films.FilmScreen key={film} host={host} ui={ui} edits={edits} onPlay={(id) => start({ film: id })} />
                ) : (
                  <output class="muted sheet-none">Loading…</output>
                )}
              </div>
            ) : null}
            {script !== undefined ? <CodeScreen host={host} buffer={scripts} edits={edits} hidden={place !== 'code'} /> : null}
            {dialogue !== undefined ? (
              <StoryScreen
                host={host}
                buffer={story}
                edits={edits}
                hidden={place !== 'story' || onLanguages || onMap || noting}
                onPlay={(line) => void playHere(line)}
              />
            ) : null}
            {noting ? <NoteScreen buffer={notes} hidden={place !== 'story' || onLanguages || onMap} /> : null}
            {storyMap && onMap ? (
              <storyMap.StoryMapScreen
                host={host}
                ui={ui}
                edits={edits}
                play={play}
                hidden={place !== 'story'}
                onDetails={() => (wide ? undefined : setSheet('side'))}
              />
            ) : null}
            {languages && onLanguages ? (
              <languages.LanguagesScreen host={host} edits={edits} hidden={place !== 'story'} onPlay={(language) => start({ language })} />
            ) : null}
            <Nothing
              place={place}
              ui={ui}
              open={place === 'code' ? script : place === 'story' ? (onLanguages || onMap || noting ? true : dialogue) : (sheetId ?? film ?? posing)}
            />
            {/* The game goes on under the other places: a page that is not drawn would stand still. */}
            {playing ? <PlayView session={play} host={host} port={port} inert={place !== 'play'} /> : null}
          </main>
          {wide && drawer === 'console' ? <ConsolePanel session={play} onClose={() => setDrawer(undefined)} onOpen={openFromConsole} /> : null}
        </div>
        {hasSide && (wide || sheet === 'side') ? (
          <aside class={`panel side${wide ? '' : ' sheet'}`} aria-label={sideName}>
            <PanelHead title={sideName ?? ''} onClose={wide ? undefined : () => setSheet(undefined)}>
              {sideMenu}
            </PanelHead>
            {side}
          </aside>
        ) : null}
        {!wide && (sheet === 'console' || sheet === 'assets') ? (
          <aside class="panel sheet" aria-label={sheet === 'console' ? 'Console' : 'Assets'}>
            {sheet === 'console' ? (
              <ConsolePanel session={play} onClose={() => setSheet(undefined)} onOpen={openFromConsole} />
            ) : (
              <>
                <PanelHead title="Assets" onClose={() => setSheet(undefined)} />
                <AssetList host={host} ui={ui} edits={edits} beside={false} />
              </>
            )}
          </aside>
        ) : null}
      </div>
      {wide && drawer === 'assets' ? (
        <section class="drawer" aria-label="Assets">
          <PanelHead title="Assets" onClose={() => setDrawer(undefined)} />
          <AssetList host={host} ui={ui} edits={edits} beside />
        </section>
      ) : null}
      <PictureImports host={host} ui={ui} edits={edits} />
      <ModelImports host={host} ui={ui} edits={edits} />
      <Asks host={host} ui={ui} edits={edits} actions={actions} onFound={openFound} />
      {dropping ? <output class="drop-hint">Drop the picture, sound or figure to bring it into the project</output> : null}
      {wide ? (
        <BottomBar ui={ui} play={play} assets={drawer === 'assets'} onAssets={toggleAssets} console={drawer === 'console'} onConsole={toggleConsole} />
      ) : (
        <div class="phone-bars">
          <fieldset class="strip">
            <legend class="sr-only">Panels</legend>
            {list ? (
              <StripButton icon={PLACE_ICON[place]} title={info.list ?? ''} open={sheet === 'list'} onToggle={(o) => setSheet(o ? 'list' : undefined)} />
            ) : null}
            {hasSide ? <SideButton ui={ui} title={sideName ?? ''} open={sheet === 'side'} onToggle={(o) => setSheet(o ? 'side' : undefined)} /> : null}
            <StripButton icon={IconAssets} title="Assets" open={sheet === 'assets'} onToggle={toggleAssets} />
            <ConsoleToggle session={play} open={sheet === 'console'} onToggle={toggleConsole} />
          </fieldset>
          <PlaceButtons ui={ui} playing={playing} onGo={goTo} phone={{ onPlay: () => start(), onStop: () => play.stop() }} />
        </div>
      )}
    </div>
  );
}

/** Where a game begins that does not begin at its start: at a part of a dialogue, or where a part of the story opens. */
type Beginning = { dialogue: string; passage: string | undefined } | { part: string } | { film: string } | { language: string };

function trialOf(project: RObject, part: string): { record: string; note: string } | undefined {
  const node = progressOf(project).find((n) => n.id === part);
  if (!node) return undefined;
  const { record, assumed } = beginningAt(project, part);
  return { record: JSON.stringify(record), note: `Begins at ${nameOf(node)}${assumed.length === 0 ? '' : `, as if ${assumed.join(', ')}`}.` };
}

const said = (n: number, what: string): void => {
  if (n > 0) toast('info', `${what} ${n === 1 ? 'one thing' : `${n} things`}.`);
};

const ICONS: ActionContext['icons'] = {
  'edit.undo': IconUndo,
  'edit.redo': IconRedo,
  'game.play': IconPlay,
  'game.stop': IconStop,
  'go.story': PLACE_ICON.story,
  'go.scene': PLACE_ICON.scene,
  'go.animate': PLACE_ICON.animate,
  'go.code': PLACE_ICON.code,
  'show.assets': IconAssets,
  'show.console': IconConsole,
  'show.keys': IconKeyboard,
  'project.save': IconSave,
  'project.rename': IconPen,
  'project.settings': IconSliders,
  'project.download': IconDownload,
  'project.publish': IconShare,
  'add.thing': IconPlus,
  'add.asset': IconPlus,
  'add.sound': IconPlus,
  'add.scene': IconPlus,
  'add.film': IconPlus,
  'add.dialogue': IconPlus,
  'add.character': IconPlus,
  'add.script': IconPlus,
  'add.chapter': IconPlus,
  'add.quest': IconPlus,
  'add.ending': IconPlus,
  'add.act': IconPlus,
  'add.note': IconPlus,
  'go.map': IconMap,
  'thing.copy': IconCopy,
  'thing.cut': IconCut,
  'thing.paste': IconPaste,
  'thing.delete': IconTrash,
  'thing.group': IconGroup,
  'thing.duplicate': IconPlus,
  'thing.prefab': IconPrefab,
  'thing.animate': IconAnimate,
  'tool.move': IconMove,
  'tool.rotate': IconRotate,
  'tool.scale': IconScale,
  'tool.pan': IconHand,
  'tool.paint': IconTiles,
  'view.grid': IconGrid,
  'view.snap': IconMagnet,
  'view.in': IconZoomIn,
  'view.out': IconZoomOut,
  'view.game': IconCamera,
};

/** The context of the last drawing of the screen, behind functions that never change. */
function latest(ref: { current: ActionContext }): ActionContext {
  const pass = <T extends object>(read: () => T): T =>
    new Proxy({} as T, {
      get: (_, key) => {
        const value = Reflect.get(read(), key) as unknown;
        if (typeof value !== 'function') return key === 'can' ? pass(() => ref.current.can) : value;
        return (...args: unknown[]) => (Reflect.get(read(), key) as (...a: unknown[]) => unknown)(...args);
      },
    });
  return pass(() => ref.current);
}

/** The sheet of the selected thing, when it is a picture that has one. */
function sheetOfThing(host: EditorHost, ui: EditorUi): string | undefined {
  const parts = entityOf(sceneOf(host.project, ui.scene), ui.entity)?.components;
  const atlas = (parts?.SpriteRenderer as { atlas?: string } | undefined)?.atlas;
  return assetsOf(host.project, 'atlas').some((a) => a.id === atlas) ? atlas : undefined;
}

/** What a place says as long as nothing is open in it. */
function Nothing({ place, ui, open }: { place: PlaceId; ui: EditorUi; open: unknown }) {
  if (open !== undefined || place === 'scene' || place === 'play') return null;
  const [text, button, asks] = (
    {
      story: [
        'Tell a story, or let people in your game talk. A dialogue is written like a play: a name, a colon, and what is said.',
        'New dialogue',
        'dialogue',
      ],
      code: ['A script makes a thing of the game do something: move, collect, win.', 'New script', 'script'],
      animate: ['A sheet is a picture with the frames of a movement side by side. Its frames become clips here.', 'Add a sheet', 'asset'],
    } as const
  )[place];
  return (
    <div class="nothing">
      <p>{text}</p>
      <button type="button" class="primary" onClick={() => ui.asking.set(asks)}>
        <IconPlus /> {button}
      </button>
    </div>
  );
}

function StripButton({ icon: Icon, title, open, onToggle }: { icon: typeof IconAssets; title: string; open: boolean; onToggle(open: boolean): void }) {
  return (
    <button type="button" aria-pressed={open} onClick={() => onToggle(!open)}>
      <Icon />
      <span>{title}</span>
    </button>
  );
}

/** The button of the inspector, with a dot while something is selected. */
function SideButton({ ui, title, open, onToggle }: { ui: EditorUi; title: string; open: boolean; onToggle(open: boolean): void }) {
  const thing = useSelected(ui.selection, (s) => s.entity !== undefined);
  const part = useStore(ui.part);
  const some = useStore(ui.place) === 'story' ? part !== undefined : thing;
  return (
    <button type="button" aria-pressed={open} onClick={() => onToggle(!open)}>
      <IconSliders />
      <span>{title}</span>
      {some ? <span class="dot" role="img" aria-label="Something is selected" /> : null}
    </button>
  );
}

/** Opens a project where the person was the last time, and remembers where they go. */
/** Where the person is, in words: the start page says it when they come back. */
function whereNow(project: EditorHost['project'], place: PlaceId, ui: EditorUi, story: StoryBuffer, scripts: ScriptBuffer): string {
  const scene = sceneOf(project, ui.scene);
  const thing = entityOf(scene, ui.entity)?.name;
  if (place === 'story' && ui.languages.get()) return 'You were looking at the languages of the game.';
  if (place === 'story' && ui.map.get()) return 'You were looking at the map of the story.';
  if (place === 'story' && story.path !== undefined) return `You were writing the dialogue ${story.path}.`;
  if (place === 'code' && scripts.path !== undefined) return `You were changing the script ${scripts.path.replace(/^scripts\//, '')}.`;
  const film = filmsIn(project).find((c) => c.id === ui.film.get()?.id);
  if (place === 'animate' && film) return `You were working on the cinematic ${film.name ?? film.id}.`;
  if (place === 'animate') return thing === undefined ? 'You were animating.' : `You were animating ${thing}.`;
  return `The scene ${scene?.name ?? ui.scene}${thing === undefined ? '' : `. You had ${thing} selected`}.`;
}

function useWhereabouts(p: {
  id: string;
  was: ReturnType<typeof whereWas>;
  ui: EditorUi;
  host: EditorHost;
  edits: Edits;
  scripts: ScriptBuffer;
  story: StoryBuffer;
  goTo(place: PlaceId): void;
  /** Called when everything is as it was. */
  atEnd(): void;
}): void {
  const { id, was, ui, host, edits, scripts, story } = p;
  useEffect(() => {
    let stop: (() => void) | undefined;
    let dead = false;
    const back = async (): Promise<void> => {
      if (!was) return;
      const { project, files } = host;
      const selected = ui.selection.get();
      // What was open is opened again, as long as it is still there; the place comes last, because opening something goes to its place.
      if (was.dialogue !== undefined && storyOf(project).dialogues?.some((d) => d.id === was.dialogue)) await edits.openDialogue(was.dialogue);
      if (was.map) ui.map.set(true);
      if (was.languages) ui.languages.set(true);
      if (was.script !== undefined && scriptEntries(project, files).some((s) => s.path === was.script)) await edits.openScript(was.script);
      if (was.film !== undefined) ui.openFilm(was.film);
      if (was.sheet !== undefined && assetsOf(project, 'atlas').some((a) => a.id === was.sheet)) ui.openSheet(was.sheet);
      if (dead) return;
      ui.go('scene');
      if (scenesOf(project).some((s) => s.id === selected.scene)) ui.selection.set(selected);
      if (was.place !== 'scene' && was.place !== 'play') p.goTo(was.place);
    };
    void back().then(() => {
      if (dead) return;
      p.atEnd();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const keep = (): void => {
        clearTimeout(timer);
        timer = undefined;
        const place = ui.place.get();
        const { scene, entity } = ui.selection.get();
        const known = new Set(scenesOf(host.project).map((s) => s.id));
        keepWhere(id, {
          place: place === 'play' ? 'scene' : place,
          scene,
          ...(entity === undefined ? {} : { entity }),
          ...(story.path === undefined ? {} : { dialogue: story.path }),
          ...(ui.map.get() ? { map: true } : {}),
          ...(ui.languages.get() ? { languages: true } : {}),
          ...(scripts.path === undefined ? {} : { script: scripts.path }),
          ...(ui.sheet.get() === undefined ? {} : { sheet: ui.sheet.get() as string }),
          ...(ui.film.get() === undefined ? {} : { film: ui.film.get()?.id as string }),
          note: whereNow(host.project, place, ui, story, scripts),
          looks: Object.fromEntries([...ui.looks].filter(([key]) => known.has(key.slice(key.indexOf('/') + 1)))),
        });
      };
      const soon = (): void => {
        timer ??= setTimeout(keep, 400);
      };
      const stops = [ui.place, ui.selection, ui.sheet, ui.looked, ui.map, ui.languages].map((s) =>
        (s as { subscribe(on: () => void): () => void }).subscribe(soon),
      );
      stops.push(scripts.state.subscribe(soon), story.state.subscribe(soon));
      addEventListener('pagehide', keep);
      stop = () => {
        for (const s of stops) s();
        removeEventListener('pagehide', keep);
        keep();
      };
    });
    return () => {
      dead = true;
      stop?.();
    };
  }, [id, ui]);
}

/** The scene as the project's kind has it: a 2D game's 2D view, a 3D game's 3D view, and for a game that is both, either one (the 3D view first). */
function SceneViewport({ host, ui, edits }: { host: EditorHost; ui: EditorUi; edits: Edits }) {
  const [part, setPart] = useState<'2d' | '3d'>('3d');
  const painting = useSelected(ui.painting, isPainting);
  useEffect(() => {
    if (painting) setPart('2d');
  }, [painting]);
  const posing = useSelected(ui.posing, isPosing);
  useEffect(() => {
    if (posing) setPart('3d');
  }, [posing]);
  const sought = useStore(ui.sought);
  useEffect(() => {
    const parts = sought === undefined ? undefined : sceneOf(host.project, ui.scene)?.entities.find((e) => e.id === sought)?.components;
    if (parts) setPart(parts.Transform2D ? '2d' : '3d');
  }, [sought, host, ui]);
  const kind = host.project.kind;
  const lead =
    kind === 'hybrid' ? (
      <>
        <fieldset class="vp-dim">
          <legend class="sr-only">Part of the scene</legend>
          {(['3d', '2d'] as const).map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={part === d}
              onClick={() => {
                if (d === '3d') ui.paint(undefined);
                else ui.pose(undefined);
                setPart(d);
              }}
            >
              {d === '3d' ? '3D' : '2D'}
            </button>
          ))}
        </fieldset>
        <span class="vp-sep" aria-hidden="true" />
      </>
    ) : undefined;
  return kind === '3d' || (kind === 'hybrid' && part === '3d') ? (
    <Viewport3D host={host} ui={ui} edits={edits} lead={lead} />
  ) : (
    <Viewport host={host} ui={ui} edits={edits} lead={lead} />
  );
}

/** The sprite editor, which is a part of the page that loads when a sheet is first opened. */
function SheetScreen(p: { id: string; host: EditorHost; ui: EditorUi; edits: Edits }) {
  const [Screen, setScreen] = useState<{ view: typeof SheetEditor } | undefined>(undefined);
  useEffect(() => {
    let live = true;
    import('./sheet-editor.tsx').then(
      (m) => live && setScreen({ view: m.SheetEditor }),
      (e) => {
        toast('error', `Could not load the sprite editor: ${messageOf(e)}`);
        p.ui.openSheet(undefined);
      },
    );
    return () => {
      live = false;
    };
  }, []);
  return Screen ? <Screen.view {...p} /> : <output class="muted sheet-none">Loading…</output>;
}

/** What the project allows, asked of the command layer once when the editor opens. */
function useSchemas(host: EditorHost): SchemaSet | undefined {
  const [schemas, setSchemas] = useState<SchemaSet | undefined>(undefined);
  useEffect(() => {
    let live = true;
    loadSchemas(host).then(
      (s) => live && setSchemas(s),
      (e) => toast('error', `Could not read what the project allows: ${messageOf(e)}`),
    );
    return () => {
      live = false;
    };
  }, [host]);
  return schemas;
}

const TYPING = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'color', 'range']);

/** Is the person typing in a field (where Ctrl+Z means "undo my typing")? */
function isTypingIn(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.isContentEditable) return true;
  return TYPING.has(el.tagName) && !(el instanceof HTMLInputElement && NOT_TEXT.has(el.type));
}

/** What works while somebody types, too: it has nothing to do with the text. */
const ANYWHERE = /^(edit\.find|project\.|game\.|go\.|show\.)/;

/** How long the bars of a phone stay away after the text lost the cursor (ms): the finger that took it away is still on the button it wants. */
const LET_GO = 300;

/** Does somebody write in a text editor? It says no a moment after they stopped, so that nothing moves under the finger that is just pressing something. */
function useWriting(open: string): boolean {
  const [writing, setWriting] = useState(false);
  // A text that goes away takes the cursor with it and says nothing.
  useEffect(() => {
    if (!document.activeElement?.closest('.cm-content')) setWriting(false);
  }, [open]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const inText = (target: EventTarget | null): boolean => target instanceof Element && target.closest('.cm-content') !== null;
    const enter = (e: FocusEvent): void => {
      if (!inText(e.target)) return;
      clearTimeout(timer);
      setWriting(true);
    };
    const leave = (e: FocusEvent): void => {
      if (!inText(e.target)) return;
      clearTimeout(timer);
      timer = setTimeout(() => setWriting(false), LET_GO);
    };
    addEventListener('focusin', enter);
    addEventListener('focusout', leave);
    return () => {
      clearTimeout(timer);
      removeEventListener('focusin', enter);
      removeEventListener('focusout', leave);
    };
  }, []);
  return writing;
}

/** The keys of the actions. A field where somebody types keeps the keys that are about its text; a question waiting for an answer blocks them all. */
function useShortcuts(host: EditorHost, actions: readonly Action[]): void {
  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey || e.altKey)) return;
      if (host.state.get().approvals.length > 0 || document.querySelector('.scrim')) return;
      const action = actionFor(actions, e);
      if (!action) {
        // The browser would save the page.
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') e.preventDefault();
        return;
      }
      if (isTypingIn(e.target) && !ANYWHERE.test(action.id)) return;
      // In a box of several lines this is how its text is taken (`commitKeys`).
      if (e.key === 'Enter' && e.target instanceof HTMLTextAreaElement) return;
      // Text that is marked on the page is copied as text.
      if (action.id === 'thing.copy' && !(getSelection()?.isCollapsed ?? true)) return;
      e.preventDefault();
      e.stopPropagation();
      action.run();
    };
    // Before the text editor sees the key, which has other ideas about some of them.
    addEventListener('keydown', on, true);
    return () => removeEventListener('keydown', on, true);
  }, [host, actions]);
}

/**
 * Work is saved a moment after each change; this also saves when the page is hidden or closed, and warns before a page
 * with unsaved work is closed. A save that has to be approved cannot finish by itself, and a page that is closing may
 * not get to finish one at all, which is why the warning exists.
 */
function useKeepSafe(host: EditorHost, texts: readonly TextBuffer[]): void {
  useEffect(() => {
    // What is typed goes into the project first, then the project is saved.
    const saveAll = (): void =>
      void flushAll(texts)
        .then(() => host.save('autosave'))
        .catch(() => undefined);
    const flush = (): void => {
      if (document.visibilityState === 'hidden') saveAll();
    };
    const leave = saveAll;
    const warn = (e: BeforeUnloadEvent): void => {
      const s = host.state.get();
      if (s.dirty || s.saving || s.saveError || texts.some((t) => t.pending)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    document.addEventListener('visibilitychange', flush);
    addEventListener('pagehide', leave);
    addEventListener('beforeunload', warn);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      removeEventListener('pagehide', leave);
      removeEventListener('beforeunload', warn);
    };
  }, [host, texts]);
}

function PanelHead({ title, onClose, children }: { title: string; onClose?: (() => void) | undefined; children?: ComponentChildren }) {
  return (
    <header class="panel-head">
      <h2>{title}</h2>
      {children}
      {onClose ? (
        <button type="button" class="icon" aria-label={`Close ${title}`} title="Close" onClick={onClose}>
          <IconClose />
        </button>
      ) : null}
    </header>
  );
}
