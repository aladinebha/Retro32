/** The button that plays a sound of the project or of the engine, and what it needs to know: which sound is heard now. */
import type { SoundAsset } from '@retro32/protocol/sound';
import { useEffect } from 'preact/hooks';
import type { EditorHost } from './host.ts';
import { IconPlay, IconStop } from './icons.tsx';
import { Store } from './store.ts';
import { messageOf, toast } from './toasts.ts';
import { useSelected } from './use-store.ts';

/** What is heard: the place in the page that asked for it, so that only its button shows it. */
const heard = new Store<string | undefined>(undefined);

/** Plays a sound; the button with this `place` stops it. */
export async function listenTo(place: string, asset: SoundAsset, host: EditorHost): Promise<void> {
  const file = host.files.get(asset.source);
  try {
    const { listen } = await import('./listener.ts');
    const done = listen(asset, file instanceof Uint8Array ? file : undefined, () => {
      if (heard.get() === place) heard.set(undefined);
    });
    heard.set(place);
    await done;
  } catch (e) {
    toast('error', messageOf(e));
  }
}

/** Ends what is heard, if anything is. */
export function stopListening(): void {
  if (heard.get() !== undefined) void import('./listener.ts').then((m) => m.hush());
}

export function ListenButton(p: { place: string; asset: SoundAsset; host: EditorHost; name?: string }) {
  const on = useSelected(heard, (place) => place === p.place);
  // A sound does not go on when its button is gone.
  useEffect(
    () => () => {
      if (heard.get() === p.place) stopListening();
    },
    [p.place],
  );
  const name = p.name ?? p.asset.id;
  return (
    <button
      type="button"
      class="icon listen"
      aria-label={on ? `Stop ${name}` : `Listen to ${name}`}
      title={on ? 'Stop' : 'Listen'}
      aria-pressed={on}
      onClick={() => (on ? stopListening() : void listenTo(p.place, p.asset, p.host))}
    >
      {on ? <IconStop /> : <IconPlay />}
    </button>
  );
}
