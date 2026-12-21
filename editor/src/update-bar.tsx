/** The bar that says a new version of the editor is ready, and the button that offers to install the editor as an app. */
import { useState } from 'preact/hooks';
import { IconInstall } from './icons.tsx';
import { Store } from './store.ts';
import { toast } from './toasts.ts';
import { type InstallOffer, reloadAfterSaving, type UpdateState, type UpdateWatch } from './update.ts';
import { useStore } from './use-store.ts';

const quiet = new Store<UpdateState>('current');

/**
 * Shown in the library and over an open project when a new version has taken over. Reload saves the open project first (`beforeReload`
 * says whether that worked) and does not reload when it did not, so nothing typed is lost; Later puts the bar away until the next version.
 */
export function UpdateBar({ watch, beforeReload }: { watch: UpdateWatch | undefined; beforeReload?: () => Promise<boolean> }) {
  const state = useStore(watch?.state ?? quiet);
  const [busy, setBusy] = useState(false);
  if (!watch || state !== 'ready') return null;
  const reload = async (): Promise<void> => {
    setBusy(true);
    try {
      if (!(await reloadAfterSaving(beforeReload, () => location.reload()))) {
        toast('error', 'The editor was not reloaded, because the project could not be saved first. Save it, then reload.');
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <output class="bar info update-bar">
      <p>A new version of the editor is ready. Reload to use it; your project is saved first.</p>
      <button type="button" class="primary" disabled={busy} onClick={() => void reload()}>
        Reload
      </button>
      <button type="button" disabled={busy} onClick={() => watch.later()}>
        Later
      </button>
    </output>
  );
}

const unseen = new Store<boolean>(false);

/** "Install app" in the library's top bar, present only while the browser has offered to install the editor. */
export function InstallButton({ offer }: { offer: InstallOffer | undefined }) {
  const available = useStore(offer?.available ?? unseen);
  if (!offer || !available) return null;
  return (
    <button
      type="button"
      class="install"
      aria-label="Install the editor as an app"
      onClick={async () => {
        try {
          if ((await offer.ask()) === 'accepted') toast('info', 'Your browser is installing the editor. It will be among your apps.');
        } catch (e) {
          toast('error', `The editor could not be installed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }}
    >
      <IconInstall /> <span class="label">Install app</span>
    </button>
  );
}
