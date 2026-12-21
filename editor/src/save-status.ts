/**
 * What the top bar says about saving. A word is only true when nothing is on its way: text typed into the code editor that has not reached the
 * project yet (or whose write is under way, which includes the compiler's check, and can take seconds for a script that is slow to check) is
 * not saved, whatever the project itself says. A save that waits for the person's answer is not "Saving…" either.
 */
import { formatClock } from './format.ts';
import type { HostState } from './host.ts';

export type StatusTone = 'ok' | 'busy' | 'warn' | 'error';

/** The part of the code editor's state that matters here. */
export interface ScriptTyping {
  /** Typed text that is not in the project yet. */
  dirty: boolean;
  /** A `script.write` is under way. */
  saving: boolean;
}

export function saveStatus(
  host: Pick<HostState, 'saveError' | 'saving' | 'dirty' | 'savedAt' | 'approvals'>,
  typing: ScriptTyping = { dirty: false, saving: false },
): { text: string; tone: StatusTone } {
  if (host.saveError) return { text: `Not saved: ${host.saveError}`, tone: 'error' };
  // A save that is waiting for a person's yes is not "Saving…": nothing is being written until they answer.
  if (host.approvals.some((a) => a.method === 'project.save')) return { text: 'Waiting for your answer', tone: 'warn' };
  if (host.saving || typing.saving) return { text: 'Saving…', tone: 'busy' };
  if (host.dirty || typing.dirty) return { text: 'Unsaved changes', tone: 'warn' };
  return { text: host.savedAt !== undefined ? `Saved ${formatClock(host.savedAt)}` : 'Saved', tone: 'ok' };
}
