/** A long list that draws only the rows that can be seen, and a few around them. All rows have the same height. */
import type { RefObject } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';

/** Rows that are drawn above and below the ones in view, so that a turn of the wheel does not show an empty strip. */
export const SPARE = 6;

/** Which rows to draw: from `first` up to, and not with, `last`. */
export function rowsInView(top: number, height: number, row: number, count: number, spare = SPARE): { first: number; last: number } {
  if (row <= 0 || count <= 0) return { first: 0, last: 0 };
  const first = Math.min(Math.floor(Math.max(0, top) / row), count - 1);
  const last = Math.ceil((Math.max(0, top) + Math.max(0, height)) / row);
  return { first: Math.max(0, first - spare), last: Math.min(count, Math.max(last, first + 1) + spare) };
}

/** Where to scroll to, so that a row is in view; where it is when it is already. */
export function scrollFor(top: number, height: number, row: number, index: number): number {
  if (index * row < top) return index * row;
  if ((index + 1) * row > top + height) return (index + 1) * row - height;
  return top;
}

export interface Virtual {
  first: number;
  last: number;
  /** The height of one row in pixels. */
  row: number;
  reveal(index: number): void;
}

const rowOf = (el: HTMLElement): number => Number.parseFloat(getComputedStyle(el).getPropertyValue('--row')) || 30;

/** Follows an element that scrolls and holds nothing but `count` rows as high as `--row`. */
export function useVirtual(ref: RefObject<HTMLElement | null>, count: number): Virtual {
  const [view, setView] = useState({ top: 0, height: 0, row: 30 });
  const look = (): void => {
    const el = ref.current;
    if (!el) return;
    const [top, height, row] = [el.scrollTop, el.clientHeight, rowOf(el)];
    setView((was) => (was.top === top && was.height === height && was.row === row ? was : { top, height, row }));
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    look();
    el.addEventListener('scroll', look, { passive: true });
    const size = new ResizeObserver(look);
    size.observe(el);
    return () => {
      el.removeEventListener('scroll', look);
      size.disconnect();
    };
  }, [ref, count > 0]);
  return {
    ...rowsInView(view.top, view.height, view.row, count),
    row: view.row,
    reveal(index) {
      const el = ref.current;
      if (!el) return;
      el.scrollTop = scrollFor(el.scrollTop, el.clientHeight, rowOf(el), index);
      // The rows there are drawn now, and not only when the browser tells that the list was scrolled.
      look();
    },
  };
}
