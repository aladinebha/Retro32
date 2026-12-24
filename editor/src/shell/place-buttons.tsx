/** The five places as buttons: in the middle of the top bar, or along the bottom of a phone. */
import { IconAnimate, IconCode, IconPlay, IconScene, IconStop, IconStory } from '../icons.tsx';
import { PLACES, type PlaceId } from '../places/places.ts';
import type { EditorUi } from '../ui-state.ts';
import { useStore } from '../use-store.ts';

export const PLACE_ICON = { story: IconStory, scene: IconScene, animate: IconAnimate, code: IconCode, play: IconPlay } as const;

interface PlaceButtonsProps {
  ui: EditorUi;
  playing: boolean;
  onGo(place: PlaceId): void;
  /** On a phone the fifth place is the button that plays and stops, too. */
  phone?: { onPlay(): void; onStop(): void } | undefined;
}

export function PlaceButtons({ ui, playing, onGo, phone }: PlaceButtonsProps) {
  const now = useStore(ui.place);
  return (
    <nav class={phone ? 'tabs' : 'places'} aria-label="Places">
      {PLACES.map((p) => {
        // On a large screen the button beside the search plays; the place is there as long as a game runs.
        if (p.id === 'play' && !phone && !playing) return null;
        const here = now === p.id;
        const stops = p.id === 'play' && phone !== undefined && playing && here;
        const Icon = stops ? IconStop : PLACE_ICON[p.id];
        return (
          <button
            key={p.id}
            type="button"
            data-place={p.id}
            class={p.id === 'play' && phone ? 'play-toggle' : undefined}
            aria-current={here ? 'page' : undefined}
            title={p.hint}
            onClick={() => {
              if (p.id !== 'play' || !phone) onGo(p.id);
              else if (stops) phone.onStop();
              else if (playing) onGo('play');
              else phone.onPlay();
            }}
          >
            <Icon />
            <span>{stops ? 'Stop' : p.id === 'play' && playing ? 'Game' : p.title}</span>
          </button>
        );
      })}
    </nav>
  );
}
