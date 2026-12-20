/**
 * A very small external store: a value, a way to change it and a way to hear about changes. The editor's state
 * lives in a few of these, and `useStore` (in `use-store.ts`) connects one to a component. The project itself is
 * not in a store of ours: the command layer's `Document` holds it, and the editor host announces each revision.
 */
export type Listener = () => void;

export class Store<T> {
  private value: T;
  private readonly listeners = new Set<Listener>();

  constructor(initial: T) {
    this.value = initial;
  }

  get(): T {
    return this.value;
  }

  /** Replaces the value; listeners run only when it is not the same value. */
  set(next: T): void {
    if (Object.is(next, this.value)) return;
    this.value = next;
    for (const l of [...this.listeners]) l();
  }

  update(change: (current: T) => T): void {
    this.set(change(this.value));
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
