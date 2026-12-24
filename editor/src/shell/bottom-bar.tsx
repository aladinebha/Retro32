/** The bar under an open project on a large screen: the assets and the console open from it, and it says what the pointer can do. */
import { IconAssets } from '../icons.tsx';
import { placeOf } from '../places/places.ts';
import { ConsoleToggle } from '../play.tsx';
import type { PlaySession } from '../play-session.ts';
import type { EditorUi } from '../ui-state.ts';
import { useStore } from '../use-store.ts';

interface BottomBarProps {
  ui: EditorUi;
  play: PlaySession;
  assets: boolean;
  onAssets(): void;
  console: boolean;
  onConsole(): void;
}

export function BottomBar({ ui, play, assets, onAssets, console, onConsole }: BottomBarProps) {
  const place = useStore(ui.place);
  const pointed = useStore(ui.pointed);
  return (
    <footer class="bottombar">
      <button type="button" class="quiet" aria-pressed={assets} title="Pictures, shapes and sounds" onClick={onAssets}>
        <IconAssets />
        <span>Assets</span>
      </button>
      <ConsoleToggle session={play} open={console} onToggle={onConsole} />
      <p class="hint">{HINTS[place] ?? placeOf(place).hint}</p>
      <span class="grow" />
      <span class="pointed-at">{place === 'scene' ? pointed : ''}</span>
    </footer>
  );
}

const HINTS: Partial<Record<string, string>> = {
  scene: 'Click a thing, or drag a frame around several',
  code: 'Changes are saved while you type',
  story: 'Write it like a play: a name, a colon, and what is said',
};
