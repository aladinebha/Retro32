/** The windows that any part of the editor can ask for (`ui.asking`): what to add, what something is to be called, the search and the keys. */

import { printDialogue, storyOf } from '@retro32/commands';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { type Action, keysText } from '../actions.ts';
import { AddAssetDialog, useSoundPanel } from '../assets.tsx';
import { Prompt, useEscape, useModal } from '../dialogs.tsx';
import type { Edits } from '../edit.ts';
import { type Found, find, fits, type Group, linesIn, namesOf } from '../finder.ts';
import { iconOfThing } from '../found-icon.ts';
import type { EditorHost } from '../host.ts';
import { IconPerson, IconPrefab, IconRemember, IconStory } from '../icons.tsx';
import { Palette } from '../palette.tsx';
import { notesIn } from '../places/story/notes.tsx';
import { type EntityPreset, type Kind, presetsFor } from '../presets.ts';
import { entityOf, freeName, prefabsOf, sceneOf } from '../project-view.ts';
import { scriptEntries } from '../script-model.ts';
import { messageOf, toast } from '../toasts.ts';
import type { Asking, EditorUi } from '../ui-state.ts';
import { useStore } from '../use-store.ts';

type PublishPart = typeof import('../publish.tsx');

/** Publishing is a part of the editor that loads when somebody asks for it. */
function Publishing(p: { host: EditorHost; edits: Edits; onClose(): void }) {
  const [part, setPart] = useState<PublishPart | undefined>(undefined);
  useEffect(() => {
    let live = true;
    import('../publish.tsx').then(
      (m) => live && setPart(m),
      (e) => {
        toast('error', `Could not load what publishes a game: ${messageOf(e)}`);
        p.onClose();
      },
    );
    return () => {
      live = false;
    };
  }, []);
  return part ? <part.PublishWindow {...p} /> : null;
}

interface AsksProps {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  actions: readonly Action[];
  /** Goes to something that was found. */
  onFound(found: Found): void;
}

export function Asks({ host, ui, edits, actions, onFound }: AsksProps) {
  const asking = useStore(ui.asking);
  const close = useCallback((): void => ui.asking.set(undefined), [ui]);
  const sounds = useSoundPanel(asking === 'sound');
  const prompt = asking === undefined ? undefined : promptFor(asking, host, ui, edits);
  if (prompt)
    return (
      <Prompt
        {...prompt}
        onCancel={close}
        onSubmit={(text) => {
          close();
          prompt.done(text);
        }}
      />
    );
  if (asking === 'thing') return <AddThing host={host} edits={edits} onClose={close} />;
  if (asking === 'asset') return <AddAssetDialog host={host} ui={ui} edits={edits} onClose={close} />;
  if (asking === 'sound') return sounds ? <sounds.AddSoundDialog host={host} edits={edits} onClose={close} /> : null;
  if (asking === 'publish') return <Publishing host={host} edits={edits} onClose={close} />;
  if (asking === 'keys') return <Keys actions={actions} onClose={close} />;
  if (asking === 'find') return <Find host={host} actions={actions} onFound={onFound} onClose={close} />;
  return null;
}

interface Question {
  title: string;
  label: string;
  initial: string;
  action: string;
  max?: number;
  done(text: string): void;
}

/** The question for a name, if a name is what is asked for. */
function promptFor(asking: Asking, host: EditorHost, ui: EditorUi, edits: Edits): Question | undefined {
  const scene = sceneOf(host.project, ui.scene);
  const thing = entityOf(scene, ui.entity);
  const dialogues = storyOf(host.project).dialogues?.length ?? 0;
  switch (asking) {
    case 'scene':
      return { title: 'New scene', label: 'Name', initial: 'Level 2', action: 'Create', done: (name) => void edits.createScene(name) };
    case 'scene name':
      if (!scene) return undefined;
      return { title: 'Rename scene', label: 'Name', initial: scene.name, action: 'Rename', done: (name) => void edits.renameScene(scene.id, name) };
    case 'game name':
      return {
        title: 'Rename the game',
        label: 'Name',
        initial: String(host.project.name ?? ''),
        action: 'Rename',
        done: (name) => void edits.updateProject({ name }),
      };
    case 'dialogue':
      return {
        title: 'New dialogue',
        label: 'Name',
        initial: dialogues === 0 ? 'intro' : `chapter-${dialogues + 1}`,
        action: 'Create',
        max: 64,
        done: (name) => void edits.newDialogue(name),
      };
    case 'character':
      return { title: 'New character', label: 'Name', initial: 'Mia', action: 'Create', max: 64, done: (name) => void edits.newCharacter(name) };
    case 'note':
      return { title: 'New note', label: 'Name', initial: 'The world', action: 'Create', max: 64, done: (name) => void edits.newNote(name) };
    case 'act':
    case 'chapter':
    case 'quest':
    case 'ending':
      return {
        title: `New ${asking}`,
        label: 'Name',
        initial: { act: 'Act', chapter: 'Chapter', quest: 'Find the key', ending: 'A good end' }[asking],
        action: 'Create',
        done: (name) => void edits.newPart(asking, name),
      };
    case 'cinematic':
      return { title: 'New cinematic', label: 'Name', initial: 'Opening', action: 'Create', done: (name) => void edits.newFilm(name) };
    case 'script':
      return { title: 'New script', label: 'Name', initial: 'Player', action: 'Create', done: (name) => void edits.newScript(name) };
    case 'shared script':
      return { title: 'Code for several scripts', label: 'Name', initial: 'Helpers', action: 'Create', done: (name) => void edits.newScript(name, true) };
    case 'prefab name':
      if (!thing) return undefined;
      return { title: 'Turn into a prefab', label: 'Name', initial: thing.name, action: 'Create', done: (name) => void edits.makePrefab(thing.id, name) };
    case 'group name': {
      const taken = new Set(scene?.entities.map((e) => e.name));
      const ids = ui.chosen;
      return {
        title: ids.length === 1 ? 'Put it into a group' : `Put ${ids.length} things into a group`,
        label: 'Name of the group',
        initial: freeName(taken, 'Group', ' '),
        action: 'Create',
        done: (name) => void edits.groupEntities(ids, name),
      };
    }
    default:
      return undefined;
  }
}

/** What can be put into a scene: the ready-made things, and the project's prefabs. */
function AddThing({ host, edits, onClose }: { host: EditorHost; edits: Edits; onClose(): void }) {
  const entries = useMemo(() => {
    const kind = host.project.kind as Kind;
    const presets = presetsFor(kind).map((p, _, all) => {
      const found = foundPreset(p);
      // In a game with both worlds some things are there for each of them.
      const twice = p.group !== 'any' && all.some((o) => o !== p && o.title === p.title);
      return { preset: p, found: twice ? { ...found, name: `${p.title} in ${p.group === '2d' ? '2D' : '3D'}` } : found };
    });
    const prefabs = prefabsOf(host.project).map(
      (p): Found => ({ kind: 'prefab', key: `prefab/${p.id}`, name: p.name, where: 'Your prefab', words: p.id, icon: IconPrefab, at: { id: p.id } }),
    );
    return { presets, prefabs };
  }, [host]);
  const search = useCallback(
    (typed: string): Group[] => {
      const fitting = (list: readonly Found[]): Found[] =>
        typed.trim() === ''
          ? [...list]
          : list
              .map((e) => ({ e, s: fits(e.name, `${e.words ?? ''} ${e.where}`, typed) }))
              .filter((x) => x.s > 0)
              .sort((a, b) => b.s - a.s)
              .map((x) => x.e);
      return [
        { title: 'Your prefabs', entries: fitting(entries.prefabs) },
        { title: 'Ready-made things', entries: fitting(entries.presets.map((p) => p.found)) },
      ].filter((g) => g.entries.length > 0);
    },
    [entries],
  );
  return (
    <Palette
      label="Add a thing"
      placeholder="A hero, a text, a light…"
      foot={['Arrow keys choose', 'Enter adds it to the scene']}
      none="Nothing like that is ready-made. Add an empty entity, and give it what it needs in the inspector."
      find={search}
      onOpen={(f) => {
        const preset = entries.presets.find((p) => p.found === f)?.preset;
        if (preset) void edits.addPreset(preset);
        else if (f.at?.id !== undefined) void edits.placePrefab(f.at.id);
      }}
      onClose={onClose}
    />
  );
}

const PRESET_PARTS: readonly (readonly [RegExp, string])[] = [
  [/camera/i, 'Camera2D'],
  [/tile|background layer/i, 'Tilemap2D'],
  [/^text/i, 'Text2D'],
  [/sprite/i, 'SpriteRenderer'],
  [/light|lamp/i, 'Light'],
  [/mesh|block/i, 'MeshRenderer'],
];
const foundPreset = (p: EntityPreset): Found => {
  const part = p.blurb.startsWith('Particles') ? 'ParticleEmitter' : PRESET_PARTS.find(([name]) => name.test(p.title))?.[1];
  const icon = /hero|person|animal|creature/i.test(p.title)
    ? IconPerson
    : /dialogue/i.test(p.title)
      ? IconStory
      : /save/i.test(p.title)
        ? IconRemember
        : iconOfThing(part ? { [part]: {} } : {});
  return { kind: 'thing', key: `preset/${p.id}`, name: p.title, where: p.blurb, icon };
};

function Find({ host, actions, onFound, onClose }: { host: EditorHost; actions: readonly Action[]; onFound(f: Found): void; onClose(): void }) {
  // The project as it is when the window opens: nothing can change it behind the window but an agent, and the next opening shows that.
  const names = useMemo(
    () =>
      namesOf(
        host.project,
        scriptEntries(host.project, host.files).map((s) => s.path),
        notesIn(host),
      ),
    [host],
  );
  const texts = useRef(new Map<string, string>());
  const search = useCallback(
    (typed: string): Group[] =>
      find(names, actions, typed, (words) =>
        linesIn(host.project, words, (id) => {
          let text = texts.current.get(id);
          if (text === undefined) {
            const { dialogues, characters } = storyOf(host.project);
            text = printDialogue(dialogues?.find((d) => d.id === id)?.passages ?? [], characters ?? []);
            texts.current.set(id, text);
          }
          return text;
        }),
      ),
    [host, names, actions],
  );
  return <Palette label="Find or do" placeholder="A thing, a scene, a line, or what you want to do" find={search} onOpen={onFound} onClose={onClose} />;
}

/** All shortcuts, by where they work. */
function Keys({ actions, onClose }: { actions: readonly Action[]; onClose(): void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const [groups] = useState(() => {
    const by = new Map<string, Action[]>();
    for (const a of actions) if (a.keys) by.set(a.where, [...(by.get(a.where) ?? []), a]);
    return [...by];
  });
  useModal(dialog, done);
  useEscape(onClose);
  return (
    <div class="scrim">
      <div class="dialog wide" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="keys-title">
        <h2 id="keys-title">Keys</h2>
        <div class="keys-list">
          {groups.map(([where, list]) => (
            <section key={where}>
              <h3 class="group-title">{where}</h3>
              <dl>
                {list.map((a) => (
                  <div key={a.id}>
                    <dt>{a.title}</dt>
                    <dd>
                      <kbd>{keysText(a.keys as string)}</kbd>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <p class="muted">The keys of Tools and View work while the scene has the keyboard. In a text, Ctrl Z takes back what was typed there.</p>
        <div class="row end">
          <button type="button" class="primary" ref={done} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
