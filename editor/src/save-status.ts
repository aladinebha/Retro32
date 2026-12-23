/**
 * What the top bar says about saving. A word is only true when nothing is on its way: text typed into the code editor that has not reached the
 * project yet (or whose write is under way, which includes the compiler's check, and can take seconds for a script that is slow to check) is
 * not saved, whatever the project itself says. A save that waits for the person's answer is not "Saving…" either.
 */
import { formatClock } from './format.ts';
import type { HostState } from './host.ts';

export type StatusTone = 'ok' | 'busy' | 'warn' | 'error';

/** The part of the state of the open texts that matters here. */
export interface Typing {
  /** Typed text that is not in the project yet. */
  dirty: boolean;
  /** A write is under way. */
  saving: boolean;
  /** The text is not in the project because it has a mistake; it is kept as a draft. */
  refused?: boolean;
}

/** What is typed in several texts, as if it were one. */
export const typingIn = (texts: readonly Typing[]): Typing => ({
  dirty: texts.some((t) => t.dirty && !t.refused),
  saving: texts.some((t) => t.saving),
  refused: texts.some((t) => t.refused === true),
});

export function saveStatus(
  host: Pick<HostState, 'saveError' | 'saving' | 'dirty' | 'savedAt' | 'approvals'>,
  typing: Typing = { dirty: false, saving: false },
): { text: string; tone: StatusTone } {
  if (host.saveError) return { text: `Not saved: ${host.saveError}`, tone: 'error' };
  // A save that is waiting for a person's yes is not "Saving…": nothing is being written until they answer.
  if (host.approvals.some((a) => a.method === 'project.save')) return { text: 'Waiting for your answer', tone: 'warn' };
  if (host.saving || typing.saving) return { text: 'Saving…', tone: 'busy' };
  if (host.dirty || typing.dirty) return { text: 'Unsaved changes', tone: 'warn' };
  if (typing.refused) return { text: 'Kept as a draft', tone: 'warn' };
  return { text: host.savedAt !== undefined ? `Saved ${formatClock(host.savedAt)}` : 'Saved', tone: 'ok' };
}
