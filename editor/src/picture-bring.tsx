/** The ways a picture file of one's own gets to the editor: a button, dropped or pasted anywhere. The dialog that follows is loaded when it is needed. */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Edits } from './edit.ts';
import type { EditorHost } from './host.ts';
import { bringModel } from './model-bring.tsx';
import type { PictureDialog } from './picture-dialog.tsx';
import { mayBePicture, type ReadPicture, readPictureFile } from './picture-file.ts';
import { bringSounds } from './sound-bring.tsx';
import { mayBeSound } from './sound-files.ts';
import { messageOf, toast } from './toasts.ts';
import type { EditorUi } from './ui-state.ts';
import { useStore } from './use-store.ts';

export const PICTURE_TYPES = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,.png,.jpg,.jpeg,.webp,.gif,.bmp';

/** Opens the dialog for the picture files among these; says so when there are none. */
export function bringPictures(ui: EditorUi, files: Iterable<File>, replace?: string): void {
  const pictures = [...files].filter(mayBePicture);
  if (pictures.length === 0)
    toast('error', 'That is not a picture, a sound or a figure. PNG, JPEG, WebP and GIF pictures, WAV, MP3 and OGG sounds, and GLB figures can be brought in.');
  else ui.bring.set({ files: replace !== undefined ? pictures.slice(0, 1) : pictures, ...(replace !== undefined ? { replace } : {}) });
}

/** A button that asks for picture files. */
export function PictureButton(p: { ui: EditorUi; label: string; replace?: string; primary?: boolean; onChosen?(): void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept={PICTURE_TYPES}
        multiple={p.replace === undefined}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = '';
          if (files.length === 0) return;
          p.onChosen?.();
          bringPictures(p.ui, files, p.replace);
        }}
      />
      <button type="button" class={p.primary ? 'primary' : ''} onClick={() => input.current?.click()}>
        {p.label}
      </button>
    </>
  );
}

/**
 * Pictures, sounds and figures dropped anywhere on the editor, and pictures that are pasted, are brought in. Without this a dropped file would open in the place of the editor, and the page with
 * the project would be gone.
 */
export function useFileDrop(ui: EditorUi, edits: Edits): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const holdsFiles = (e: DragEvent): boolean => e.dataTransfer?.types.includes('Files') ?? false;
    const onOver = (e: DragEvent): void => {
      if (!holdsFiles(e)) return;
      e.preventDefault();
      setOver(true);
    };
    const onLeave = (e: DragEvent): void => {
      if (e.relatedTarget === null) setOver(false);
    };
    const onDrop = (e: DragEvent): void => {
      setOver(false);
      if (!holdsFiles(e)) return;
      e.preventDefault();
      const files = [...(e.dataTransfer?.files ?? [])];
      const models = bringModel(ui, files);
      const others = files.filter((f) => !models.includes(f));
      const sounds = others.filter(mayBeSound);
      if (sounds.length > 0) void bringSounds(edits, sounds);
      if (sounds.length < others.length || files.length === 0) {
        if (ui.bring.get() === undefined) bringPictures(ui, others);
      }
    };
    const onPaste = (e: ClipboardEvent): void => {
      const pictures = [...(e.clipboardData?.files ?? [])].filter(mayBePicture);
      if (pictures.length === 0 || ui.bring.get() !== undefined) return;
      e.preventDefault();
      bringPictures(ui, pictures);
    };
    document.addEventListener('dragover', onOver);
    document.addEventListener('dragleave', onLeave);
    document.addEventListener('drop', onDrop);
    document.addEventListener('paste', onPaste);
    return () => {
      document.removeEventListener('dragover', onOver);
      document.removeEventListener('dragleave', onLeave);
      document.removeEventListener('drop', onDrop);
      document.removeEventListener('paste', onPaste);
    };
  }, [ui, edits]);
  return over;
}

/** Shows the dialog for each file that was chosen, one after the other. */
export function PictureImports({ host, ui, edits }: { host: EditorHost; ui: EditorUi; edits: Edits }) {
  const bring = useStore(ui.bring);
  const [at, setAt] = useState(0);
  const [read, setRead] = useState<ReadPicture | undefined>(undefined);
  const [Dialog, setDialog] = useState<{ view: typeof PictureDialog } | undefined>(undefined);
  const next = (): void => {
    if (bring && at + 1 < bring.files.length) setAt(at + 1);
    else ui.bring.set(undefined);
  };
  useEffect(() => setAt(0), [bring]);
  const file = bring?.files[at];
  useEffect(() => {
    let live = true;
    setRead(undefined);
    if (file)
      Promise.all([readPictureFile(file), import('./picture-dialog.tsx')]).then(
        ([r, m]) => {
          if (!live) return;
          setDialog({ view: m.PictureDialog });
          setRead(r);
        },
        (e) => {
          if (!live) return;
          toast('error', messageOf(e));
          next();
        },
      );
    return () => {
      live = false;
    };
  }, [file]);
  if (!bring || !read || !Dialog || read.file !== file?.name) return null;
  return (
    <Dialog.view
      key={`${at}/${read.file}`}
      read={read}
      replace={bring.replace}
      place={bring.files.length > 1 ? `Picture ${at + 1} of ${bring.files.length}` : undefined}
      host={host}
      edits={edits}
      onNext={next}
      onStop={() => ui.bring.set(undefined)}
    />
  );
}
