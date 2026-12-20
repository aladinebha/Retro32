/** The few icons the interface uses, as inline SVG that takes its colour from the text. Each has a text label next to it or an `aria-label` on its button. */
import type { JSX } from 'preact';

const base = {
  width: 24,
  height: 24,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': 2,
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
} as const;

const make = (path: JSX.Element) => () => (
  <svg {...base} aria-hidden="true">
    {path}
  </svg>
);

export const IconBack = make(<path d="M15 5l-7 7 7 7" />);
export const IconUndo = make(<path d="M1 4v6h6M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />);
export const IconRedo = make(<path d="M23 4v6h-6M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />);
export const IconPlus = make(<path d="M12 5v14M5 12h14" />);
export const IconTrash = make(<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />);
export const IconSave = make(<path d="M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6" />);
export const IconPlay = make(<path d="M8 5l11 7-11 7z" />);
export const IconClose = make(<path d="M6 6l12 12M18 6L6 18" />);
export const IconChevron = make(<path d="M9 6l6 6-6 6" />);
