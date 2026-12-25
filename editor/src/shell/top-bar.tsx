/** The bar over an open project: whose it is, the places, undo and redo, the search, and Play. */
import { useState } from 'preact/hooks';
import { type Action, keysText } from '../actions.ts';
import type { EditorHost } from '../host.ts';
import { IconDown, IconRedo, IconUndo, IconZoom, LogoMark } from '../icons.tsx';
import type { PlaceId } from '../places/places.ts';
import { PlayToggle } from '../play.tsx';
import type { PlaySession } from '../play-session.ts';
import { saveStatus, typingIn } from '../save-status.ts';
import type { TextBuffer } from '../text-buffer.ts';
import { itemsOf, MenuButton } from '../ui/menu.tsx';
import type { EditorUi } from '../ui-state.ts';
import { useSelected, useStore } from '../use-store.ts';
import { PlaceButtons } from './place-buttons.tsx';

interface TopBarProps {
  host: EditorHost;
  ui: EditorUi;
  actions: readonly Action[];
  texts: readonly TextBuffer[];
  play: PlaySession;
  playing: boolean;
  wide: boolean;
  /** Saves and closes the project; the bar waits for it. */
  onLeave(): Promise<void>;
  onGo(place: PlaceId): void;
}

export function TopBar({ host, ui, actions, texts, play, playing, wide, onLeave, onGo }: TopBarProps) {
  const [leaving, setLeaving] = useState(false);
  const leave = async (): Promise<void> => {
    setLeaving(true);
    try {
      await onLeave();
    } finally {
      setLeaving(false);
    }
  };
  const name = useSelected(host.state, () => String(host.project.name ?? ''));
  const state = useStore(host.state);
  return (
    <header class="topbar">
      <button type="button" class="logo-button" aria-label="Back to your projects" title="All games" disabled={leaving} onClick={() => void leave()}>
        <LogoMark />
      </button>
      <h1 class="project-name">
        <MenuButton
          label={`${name}, menu of the game`}
          class="quiet"
          items={() =>
            itemsOf(actions, [
              'project.rename',
              'project.settings',
              '-',
              'project.publish',
              '-',
              'project.save',
              'project.download',
              '-',
              'show.keys',
              'project.leave',
            ])
          }
        >
          <span class="name">{name}</span>
          <IconDown />
        </MenuButton>
      </h1>
      <SaveStatus host={host} texts={texts} />
      <span class="grow" />
      {wide ? <PlaceButtons ui={ui} playing={playing} onGo={onGo} /> : null}
      <span class="grow" />
      <button
        type="button"
        class="icon"
        aria-label={state.undoLabel ? `Undo ${state.undoLabel}` : 'Undo'}
        title={state.undoLabel ? `Undo ${state.undoLabel}` : 'Nothing to undo'}
        disabled={!state.undoLabel}
        onClick={() => actions.find((a) => a.id === 'edit.undo')?.run()}
      >
        <IconUndo />
      </button>
      <button
        type="button"
        class="icon"
        aria-label={state.redoLabel ? `Redo ${state.redoLabel}` : 'Redo'}
        title={state.redoLabel ? `Redo ${state.redoLabel}` : 'Nothing to redo'}
        disabled={!state.redoLabel}
        onClick={() => actions.find((a) => a.id === 'edit.redo')?.run()}
      >
        <IconRedo />
      </button>
      <button type="button" class={wide ? 'find' : 'icon'} aria-label="Find or do" title="Find anything, or do anything" onClick={() => ui.asking.set('find')}>
        <IconZoom />
        {wide ? (
          <>
            <span>Find or do</span>
            <kbd>{keysText('Mod+K')}</kbd>
          </>
        ) : null}
      </button>
      {wide ? <PlayToggle session={play} onPlay={() => actions.find((a) => a.id === 'game.play')?.run()} /> : null}
    </header>
  );
}

function SaveStatus({ host, texts }: { host: EditorHost; texts: readonly TextBuffer[] }) {
  // The same three texts as long as the project is open.
  const typed = texts.map((t) => useStore(t.state));
  const status = saveStatus(useStore(host.state), typingIn(typed));
  return (
    <output class={`save-status ${status.tone}`}>
      <span>{status.text}</span>
    </output>
  );
}
