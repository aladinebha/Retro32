/** Short messages that appear over the editor for a few seconds: a command that failed, something that was saved. */
import { Store } from './store.ts';

export interface Toast {
  id: number;
  kind: 'info' | 'error';
  text: string;
  /** A button on the message ("Undo"). */
  action?: { label: string; run(): void };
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

/**
 * Takes away the messages that have a button (an Undo). Such a button belongs to the project that was open when the message was shown;
 * after that project is closed it would act on something that is gone.
 */
export function dismissActionToasts(): void {
  for (const t of toasts.get()) if (t.action) dismiss(t.id);
}

export function toast(kind: Toast['kind'], text: string, options: { ms?: number; action?: Toast['action'] } = {}): void {
  const id = next++;
  const ms = options.ms ?? (kind === 'error' || options.action ? 9000 : 3500);
  // Three at a time is plenty; the oldest goes.
  const keep = toasts.get().slice(-2);
  toasts.set([...keep, { id, kind, text, ...(options.action ? { action: options.action } : {}) }]);
  timers.set(
    id,
    setTimeout(() => dismiss(id), ms),
  );
}

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
