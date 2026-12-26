/** The ways a figure out of Blender gets to the editor: a button, or dropped anywhere. The dialog, with the reader of these files, is loaded when it is needed. */
import type { RObject } from '@retro32/commands';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Edits } from './edit.ts';
import { formatBytes } from './format.ts';
import type { EditorHost } from './host.ts';
import type { ModelDialog, ReadModel } from './model-dialog.tsx';
import { type AssetView, assetsOf } from './project-view.ts';
import { dismiss, messageOf, toast, toasts } from './toasts.ts';
import type { EditorUi } from './ui-state.ts';
import { useStore } from './use-store.ts';

/** What is read at all, with everything that comes along. */
const MOST = 64 * 1024 * 1024;

/** Whether a dropped file may be a figure that can be read. A VRM figure is a GLB file under another name. */
export const mayBeModel = (f: { name: string }): boolean => /\.(glb|gltf|vrm)$/i.test(f.name);
/** Files of the programs that make figures, which only those programs read. */
const isForeign = (f: { name: string }): boolean => /\.(blend1?|fbx|obj|dae|3ds|stl|usd[az]?|max|ma|mb)$/i.test(f.name);

/** The figure that an asset belongs to, for one that came out of a model file. */
export const groupOf = (a: Pick<AssetView, 'source' | 'imported'>): string | undefined => (a.imported ? a.source.split('/')[1] : undefined);

/** The figures of a project that came out of files, with the name of the file. */
export function groupsIn(project: RObject): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of assetsOf(project, 'mesh')) {
    const group = groupOf(a);
    if (group !== undefined && a.imported) out.set(group, a.imported.file);
  }
  return out;
}

/** Opens the dialog for the figure among these files. Returns which files it has taken; the others are for somebody else. */
export function bringModel(ui: EditorUi, files: readonly File[], replace?: string): readonly File[] {
  const models = files.filter(mayBeModel);
  const foreign = files.filter(isForeign);
  const [file] = models;
  if (!file) {
    if (foreign.length > 0)
      toast(
        'error',
        `${foreign[0]?.name} can only be read by the program that made it. Save it there as glTF: in Blender, choose File, Export, glTF 2.0 (.glb).`,
      );
    return foreign;
  }
  if (models.length > 1) toast('info', `One figure at a time: ${file.name} comes first.`);
  // A .gltf file has its numbers and its pictures beside it.
  const beside = /\.gltf$/i.test(file.name) ? files.filter((f) => !models.includes(f)) : [];
  if (ui.bringModel.get() === undefined) ui.bringModel.set({ file, beside, ...(replace !== undefined ? { replace } : {}) });
  return [...models, ...foreign, ...beside];
}

export function ModelButton(p: { ui: EditorUi; label: string; replace?: string; primary?: boolean; onChosen?(): void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept=".glb,.gltf,.vrm,.bin,.png,.jpg,.jpeg,.blend,.fbx,.obj,model/gltf-binary,model/gltf+json"
        multiple
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = '';
          if (files.length === 0) return;
          p.onChosen?.();
          if (bringModel(p.ui, files, p.replace).length === 0)
            toast('error', `${files[0]?.name} is not a figure. A .glb file can be brought in, or a .gltf file with the files beside it.`);
        }}
      />
      <button type="button" class={p.primary ? 'primary' : ''} onClick={() => input.current?.click()}>
        {p.label}
      </button>
    </>
  );
}

/** Reads what was chosen and shows the dialog for it. */
export function ModelImports({ host, ui, edits }: { host: EditorHost; ui: EditorUi; edits: Edits }) {
  const bring = useStore(ui.bringModel);
  const [ready, setReady] = useState<{ read: ReadModel; View: typeof ModelDialog } | undefined>(undefined);
  const stop = (): void => ui.bringModel.set(undefined);
  useEffect(() => {
    let live = true;
    setReady(undefined);
    if (!bring) return;
    const load = async (): Promise<void> => {
      const all = [bring.file, ...bring.beside];
      const size = all.reduce((sum, f) => sum + f.size, 0);
      if (size > MOST) throw new Error(`${bring.file.name} is ${formatBytes(size)}, and the editor reads figures up to ${formatBytes(MOST)}.`);
      const { ModelDialog, readModel } = await import('./model-dialog.tsx');
      const read = await readModel(bring.file, bring.beside);
      if (!live) return;
      // What was said about the file before this one is over, and it would lie on the buttons.
      for (const t of toasts.get()) dismiss(t.id);
      setReady({ read, View: ModelDialog });
    };
    load().catch((e) => {
      if (!live) return;
      toast('error', messageOf(e));
      stop();
    });
    return () => {
      live = false;
    };
  }, [bring]);
  if (!bring || !ready || ready.read.file !== bring.file.name) return null;
  return <ready.View read={ready.read} replace={bring.replace} host={host} scene={ui.selection.get().scene} edits={edits} onClose={stop} />;
}
