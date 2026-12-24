/** What a menu has in it. */
import type { Action } from '../actions.ts';
import type { Icon } from '../icons.tsx';

export interface MenuItem {
  title: string;
  icon?: Icon | undefined;
  keys?: string | undefined;
  /** For something that is on or off. */
  pressed?: boolean | undefined;
  disabled?: boolean | undefined;
  /** A line above it: a new sort of thing begins here. */
  apart?: boolean | undefined;
  run(): void;
}

/** The entries for some of the editor's actions, in this order; `-` begins a new group. One that is not in the list is left out. */
export function itemsOf(actions: readonly Action[], ids: readonly string[]): MenuItem[] {
  const out: MenuItem[] = [];
  let apart = false;
  for (const id of ids) {
    const a = actions.find((x) => x.id === id);
    if (a) out.push({ title: a.title, icon: a.icon, keys: a.keys, disabled: !(a.when?.() ?? true), apart, run: a.run });
    apart = id === '-';
  }
  return out;
}
