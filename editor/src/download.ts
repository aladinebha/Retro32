/**
 * Hands a file to the browser to save ("a download"). The bytes are made in the page and go nowhere else: no request is made, and
 * nothing is shared. What the browser does with it (a folder, a question, a share sheet on some phones) is the browser's.
 */
import type { EditorApp } from './app-state.ts';
import { formatBytes } from './format.ts';
import { toast } from './toasts.ts';

export function saveAs(fileName: string, bytes: Uint8Array, type = 'application/zip'): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // The browser has the bytes by the time the click has been handled; the address is let go of a little later for the slow ones.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Saves the project, makes its ZIP file and hands it to the browser; says so, or says why not. With `before`, the project as it was before it was
 * converted from an older version.
 */
export async function downloadProject(app: EditorApp, id: string, { before = false } = {}): Promise<void> {
  const file = await (before ? app.exportZipBefore(id) : app.exportZip(id));
  if (!file) {
    toast('error', app.state.get().error ?? 'The ZIP file could not be made.');
    app.clearError();
    return;
  }
  saveAs(file.fileName, file.bytes);
  toast('info', `${file.fileName} (${formatBytes(file.bytes.length)}) was handed to your browser to save.`);
}
