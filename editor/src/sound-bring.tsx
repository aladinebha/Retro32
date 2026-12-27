/** The ways a sound file of one's own gets into the project: a button, or dropped anywhere. */
import { useRef } from 'preact/hooks';
import type { Edits } from './edit.ts';
import { formatBytes } from './format.ts';
import { messageOf, toast } from './toasts.ts';

/** What is read at all: a WAV file becomes smaller on its way into the project. */
const MOST = 100 * 1024 * 1024;

/** The sound in a file, as the project can have it. Throws, in a sentence for the person, when there is none. */
export async function readSound(file: File): Promise<Uint8Array> {
  if (file.size > MOST) throw new Error(`${file.name} is ${formatBytes(file.size)}, and the editor reads sounds up to ${formatBytes(MOST)}.`);
  const { readSoundFile } = await import('./listener.ts');
  return readSoundFile(file);
}

/** Puts sound files into the project, one after the other. One that cannot be read is told, and the others go on. */
export async function bringSounds(edits: Edits, files: readonly File[], replace?: string): Promise<void> {
  for (const file of replace === undefined ? files : files.slice(0, 1)) {
    try {
      const id = await edits.bringSound(await readSound(file), file.name.replace(/\.[^.]*$/, ''), replace);
      if (id !== undefined) toast('info', `${file.name} is in the project as ${id}. Listen to it in Assets.`);
    } catch (e) {
      toast('error', messageOf(e));
    }
  }
}

export function SoundFileButton(p: { edits: Edits; label: string; replace?: string; primary?: boolean; onChosen?(): void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept="audio/*,.wav,.mp3,.ogg,.oga,.opus,.m4a,.flac"
        multiple={p.replace === undefined}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = '';
          if (files.length === 0) return;
          p.onChosen?.();
          void bringSounds(p.edits, files, p.replace);
        }}
      />
      <button type="button" class={p.primary ? 'primary' : ''} onClick={() => input.current?.click()}>
        {p.label}
      </button>
    </>
  );
}
