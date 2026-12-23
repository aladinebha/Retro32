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

/** Makes an icon from its lines. The parts of the page that load later have icons of their own. */
export const make = (path: JSX.Element) => () => (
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
export const IconMove = make(<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" />);
export const IconRotate = make(<path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" />);
export const IconScale = make(<path d="M4 20V10h10v10zM14 10l6-6M15 4h5v5" />);
export const IconHand = make(
  <path d="M8 13V6a1.5 1.5 0 0 1 3 0v5M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6.5a1.5 1.5 0 0 1 3 0V14c0 4-2 6-5 6-2.5 0-4-1.2-5-3.2L4.6 13.2a1.4 1.4 0 0 1 2.4-1.4L8 13" />,
);
export const IconTiles = make(<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />);
export const IconBrush = make(<path d="M20 4L11 13M8.5 13.5c-2.6 0-3.5 1.7-3.5 3.5 0 1.2-.8 2-2 2.2 2.4 1.6 8.3 1.4 8.3-2.7 0-1.6-1.2-3-2.8-3z" />);
export const IconRectangle = make(<path d="M4 6h16v12H4zM8 10h8v4H8z" />);
export const IconFill = make(<path d="M4 12l7-7 8 8-7 7zM4 12h14M8 8L5 5M20.5 16.5c.9 1.4 1.3 2.2 1.3 2.8a1.3 1.3 0 0 1-2.6 0c0-.6.4-1.4 1.3-2.8z" />);
export const IconEraser = make(<path d="M4 14l9-9 7 7-8 8H9zM8.5 9.5l7 7M12 20h9" />);
export const IconPick = make(<path d="M13 6l5 5M11.5 7.5l5 5-8 8H4v-4.5zM14.5 4.5a2.5 2.5 0 0 1 5 5l-1.5 1.5-5-5z" />);
export const IconLayers = make(<path d="M12 3l9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5" />);
export const IconCut = make(<path d="M4 4h16v16H4zM4 9.5h16M9.5 4v16" />);
export const IconGrid = make(<path d="M4 4h16v16H4zM4 12h16M12 4v16" />);
export const IconMagnet = make(<path d="M6 3v9a6 6 0 0 0 12 0V3h-4v9a2 2 0 0 1-4 0V3zM6 7h4M14 7h4" />);
export const IconZoom = make(<path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5" />);
export const IconDown = make(<path d="M6 9l6 6 6-6" />);
export const IconStop = make(<path d="M6 6h12v12H6z" />);
export const IconPause = make(<path d="M8 5v14M16 5v14" />);
export const IconStep = make(<path d="M6 5l9 7-9 7zM18 5v14" />);
export const IconRestart = make(<path d="M4 12a8 8 0 1 1 2.34 5.66M4 20v-5h5" />);
export const IconPen = make(<path d="M4 20l1-5L16 4l4 4L9 19zM14 6l4 4" />);
export const IconHelp = make(<path d="M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4M12 17.5v.5M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" />);
export const IconConsole = make(<path d="M4 5h16v14H4zM8 10l3 2-3 2M13 14h4" />);
export const IconDownload = make(<path d="M12 4v11M7 11l5 5 5-5M5 20h14" />);
export const IconUpload = make(<path d="M12 16V5M7 9l5-5 5 5M5 20h14" />);
export const IconInstall = make(<path d="M5 3h14v18H5zM12 7v7M9 11l3 3 3-3M10 18h4" />);
