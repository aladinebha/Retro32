/**
 * Asking the person. The command layer asks before anything it considers hard to take back (deleting files, replacing
 * stored content with less, overwriting what changed elsewhere); the host queues each question and this shows it with the
 * command's own words. A question raised by a button the person just pressed is a dialog that waits for an answer. One
 * raised by autosave is a bar at the top that does not take focus: the person is busy doing something else, and
 * nothing is saved until they answer.
 */
import { useRef } from 'preact/hooks';
import { useModal } from './dialogs.tsx';
import type { Approval, EditorHost } from './host.ts';
import { useStore } from './use-store.ts';

const sentence = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

export function Approvals({ host }: { host: EditorHost }) {
  const { approvals } = useStore(host.state);
  const first = approvals[0];
  if (!first) return null;
  const more = approvals.length - 1;
  return first.origin === 'autosave' ? (
    <AutosaveBar host={host} approval={first} more={more} />
  ) : (
    <Question key={first.id} host={host} approval={first} more={more} />
  );
}

function Question({ host, approval, more }: { host: EditorHost; approval: Approval; more: number }) {
  // The safe answer has the focus, so pressing Enter by habit cancels.
  const dialog = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useModal(dialog, cancel);
  return (
    <div class="scrim">
      <div class="dialog" ref={dialog} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="ask-title" aria-describedby="ask-text">
        <h2 id="ask-title">Please confirm</h2>
        <p id="ask-text">{sentence(approval.summary)}.</p>
        {more > 0 ? (
          <p class="muted">
            {more} more question{more === 1 ? '' : 's'} after this one.
          </p>
        ) : null}
        <div class="row end">
          <button type="button" ref={cancel} onClick={() => host.answer(approval.id, false)}>
            Cancel
          </button>
          <button type="button" class="danger" onClick={() => host.answer(approval.id, true)}>
            Go ahead
          </button>
        </div>
      </div>
    </div>
  );
}

function AutosaveBar({ host, approval, more }: { host: EditorHost; approval: Approval; more: number }) {
  return (
    <div class="bar warn" role="alert">
      <p>
        Saving your work needs a decision: {approval.summary}.{more > 0 ? ` (${more} more waiting)` : ''} Nothing is saved until you answer.
      </p>
      <div class="row">
        <button type="button" onClick={() => host.answer(approval.id, false)}>
          Not now
        </button>
        <button type="button" class="danger" onClick={() => host.answer(approval.id, true)}>
          Save anyway
        </button>
      </div>
    </div>
  );
}
