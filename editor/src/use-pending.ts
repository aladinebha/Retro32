/**
 * Values of several numbers that are typed one after the other, such as x and y. Each number sends the whole value, and the project answers a moment
 * later. Whoever types quickly sends y before the new x has come back, and would send the old x with it: what was sent last counts until then.
 */
import { useRef } from 'preact/hooks';

/** A value that has not come back after this time was refused. */
const GIVEN_UP = 5000;

export class Pending<T> {
  private before = '';
  private value: { next: T; at: number } | undefined;

  /** The value to change: what was sent and has not come back, or else what the project has. */
  latest(shown: T, now: number): T {
    if (this.value && (JSON.stringify(shown) !== this.before || now - this.value.at > GIVEN_UP)) this.value = undefined;
    return this.value ? this.value.next : shown;
  }

  sent(shown: T, next: T, now: number): T {
    this.before = JSON.stringify(shown);
    this.value = { next, at: now };
    return next;
  }
}

/** Changes a part of a value: `change` gets the latest one and returns what is to be sent, which is remembered. */
export function usePending<T>(shown: T): (change: (latest: T) => T) => T {
  const ref = useRef<Pending<T> | undefined>(undefined);
  ref.current ??= new Pending<T>();
  const pending = ref.current;
  return (change) => {
    const now = performance.now();
    return pending.sent(shown, change(pending.latest(shown, now)), now);
  };
}
