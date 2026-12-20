/** Short messages that appear over the editor for a few seconds: a command that failed, something that was saved. */
import { Store } from './store.ts';

export interface Toast {
  id: number;
  kind: 'info' | 'error';
  text: string;
}

export const toasts = new Store<readonly Toast[]>([]);
let next = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

export function dismiss(id: number): void {
  const t = timers.get(id);
  if (t) clearTimeout(t);
  timers.delete(id);
  toasts.set(toasts.get().filter((x) => x.id !== id));
}

export function toast(kind: Toast['kind'], text: string, ms = kind === 'error' ? 9000 : 3500): void {
  const id = next++;
  // Three at a time is plenty; the oldest goes.
  const keep = toasts.get().slice(-2);
  toasts.set([...keep, { id, kind, text }]);
  timers.set(
    id,
    setTimeout(() => dismiss(id), ms),
  );
}

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
