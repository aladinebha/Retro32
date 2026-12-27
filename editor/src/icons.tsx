/**
 * The icons, drawn on 16 by 16 with one line width and square ends, as inline SVG that takes its colour from the text. Each has its word next to it or an
 * `aria-label` on its button.
 */
import type { JSX } from 'preact';

const shape = (path: string, filled: boolean) => (): JSX.Element => (
  <svg
    width={16}
    height={16}
    viewBox="0 0 16 16"
    fill={filled ? 'currentColor' : 'none'}
    stroke={filled ? 'none' : 'currentColor'}
    stroke-width={1.4}
    stroke-linecap="square"
    aria-hidden="true"
  >
    <path d={path} />
  </svg>
);

export type Icon = () => JSX.Element;
/** Makes an icon from its lines. The parts of the page that load later have icons of their own. */
export const make = (path: string): Icon => shape(path, false);
const solid = (path: string): Icon => shape(path, true);

export const IconBack = make('M9.5 4.5 6 8l3.5 3.5');
export const IconUndo = make('M5.5 3.5l-3 3 3 3M2.5 6.5h7a3.5 3.5 0 0 1 0 7h-3');
export const IconRedo = make('M10.5 3.5l3 3-3 3M13.5 6.5h-7a3.5 3.5 0 0 0 0 7h3');
export const IconPlus = make('M8 3v10M3 8h10');
export const IconTrash = make('M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.7 9h6.6l.7-9M6.7 7v4M9.3 7v4');
export const IconSave = make('M2.5 2.5h8.5l2.5 2.5v8.5h-11zM5 2.5v3.5h5.5V2.5M5 13.5v-4h6v4');
export const IconPlay = solid('M4.5 3v10l8-5z');
export const IconClose = make('M4 4l8 8M12 4l-8 8');
export const IconChevron = make('M6.5 4.5 10 8l-3.5 3.5');
export const IconDown = make('M4.5 6.5 8 10l3.5-3.5');
export const IconSelect = make('M4 2.5l8.5 6-4 .8-2.2 3.7z');
export const IconMove = make('M8 2v12M2 8h12M6 4l2-2 2 2M6 12l2 2 2-2M4 6 2 8l2 2M12 6l2 2-2 2');
export const IconRotate = make('M13 8a5 5 0 1 1-1.5-3.5M12 1.5v3H9');
export const IconScale = make('M2.5 9.5v4h4M13.5 6.5v-4h-4M3 13 13 3');
export const IconHand = make(
  'M5.5 8.5v-5a1 1 0 0 1 2 0V7M7.5 7V2.8a1 1 0 0 1 2 0V7M9.5 7V3.8a1 1 0 0 1 2 0V9.5c0 2.6-1.4 4-3.6 4-1.8 0-2.8-.8-3.6-2.2L2.7 8.6a1 1 0 0 1 1.7-1L5.5 9',
);
export const IconTiles = make('M2.5 2.5H7V7H2.5zM9 2.5h4.5V7H9zM2.5 9H7v4.5H2.5zM9 9h4.5v4.5H9z');
export const IconBrush = make('M13.5 2.5 7 9M5.7 9.3c-1.8 0-2.4 1.1-2.4 2.3 0 .8-.5 1.4-1.3 1.5 1.6 1.1 5.6.9 5.6-1.8 0-1.1-.8-2-1.9-2z');
export const IconRectangle = make('M2.5 3.5h11v9h-11zM5.5 6.5h5v3h-5z');
export const IconFill = make('M2.5 8 7 3.5 12 8.5 7.5 13zM2.5 8.5h9M5.5 5 3.5 3M13.6 10.8c.6.9.9 1.5.9 1.9a.9.9 0 0 1-1.8 0c0-.4.3-1 .9-1.9z');
export const IconEraser = make('M2.5 9.5 8.5 3.5l4.5 4.5-5 5H6zM5.5 6.5 10 11M8 13h5.5');
export const IconPick = make('M8.5 4 12 7.5M7.5 5l3.5 3.5L5.5 14H2v-3.5zM9.5 3a1.8 1.8 0 0 1 3.5 3.5l-1 1L8.5 4z');
export const IconLayers = make('M8 2.5l6 3.2L8 9 2 5.7zM2 8.5l6 3.2 6-3.2M2 11l6 3 6-3');
export const IconCut = make('M2.5 2.5h11v11h-11zM2.5 6.2h11M6.2 2.5v11');
export const IconGrid = make('M2.5 2.5h11v11h-11zM2.5 6.2h11M2.5 9.8h11M6.2 2.5v11M9.8 2.5v11');
export const IconMagnet = make('M3.5 2.5v6a4.5 4.5 0 0 0 9 0v-6h-3v6a1.5 1.5 0 0 1-3 0v-6zM3.5 5.5h3M9.5 5.5h3');
export const IconZoom = make('M2.5 7a4.5 4.5 0 1 0 9.0 0a4.5 4.5 0 1 0 -9.0 0M10.5 10.5l3 3');
export const IconZoomIn = make('M2.5 7a4.5 4.5 0 1 0 9.0 0a4.5 4.5 0 1 0 -9.0 0M10.5 10.5l3 3M7 5v4M5 7h4');
export const IconZoomOut = make('M2.5 7a4.5 4.5 0 1 0 9.0 0a4.5 4.5 0 1 0 -9.0 0M10.5 10.5l3 3M5 7h4');
export const IconStop = solid('M3.5 3.5h9v9h-9z');
export const IconPause = solid('M4 3h3v10H4zM9 3h3v10H9z');
export const IconStep = make('M4 3.5v9L10 8zM12.5 3.5v9');
export const IconRestart = make('M3 8a5 5 0 1 1 1.5 3.5M4 14.5v-3h3');
export const IconPen = make('M2.5 13.5l.7-3.4L10.6 2.7l2.7 2.7-7.4 7.4zM9 4.3 11.7 7');
export const IconHelp = make('M2.2 8a5.8 5.8 0 1 0 11.6 0a5.8 5.8 0 1 0 -11.6 0M6.2 6.3a1.8 1.8 0 1 1 2.7 1.6c-.6.4-.9.7-.9 1.4M8 11.3v.2');
export const IconConsole = make('M2 3h12v10H2zM4.5 6l2 2-2 2M8.5 10h3');
export const IconShare = make('M8 10V2.5M5 5l3-3 3 3M2.5 8v5.5h11V8');
export const IconDownload = make('M8 2.5V10M5 7l3 3 3-3M2.5 9.5v4h11v-4');
export const IconUpload = make('M8 10V2.5M5 5.5l3-3 3 3M2.5 9.5v4h11v-4');
export const IconInstall = make('M3.5 2.5h9v11h-9zM8 5v4M6 7.3l2 2 2-2M7 11.7h2');
export const IconMore = solid(
  'M2.3 8a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0M6.8 8a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0M11.3 8a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0',
);
export const IconCopy = make('M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3');
export const IconPaste = make('M6 2.5h4v2H6zM6 3.5H3.5v10h9v-10H10M6 8.5h4');
export const IconGroup = make(
  'M2.5 2.5H5M2.5 2.5V5M13.5 2.5H11M13.5 2.5V5M2.5 13.5H5M2.5 13.5V11M13.5 13.5H11M13.5 13.5V11M5 5h3.5v3.5H5zM8.5 8.5H11V11H7.5V8.5',
);
export const IconPrefab = make('M8 2l5.5 3v6L8 14l-5.5-3V5zM8 5.2 10.6 6.7v2.8L8 11 5.4 9.5V6.7z');
export const IconStory = make(
  'M2.5 3.5a1.5 1.5 0 1 0 3.0 0a1.5 1.5 0 1 0 -3.0 0M2.5 12.5a1.5 1.5 0 1 0 3.0 0a1.5 1.5 0 1 0 -3.0 0M10.5 6a1.5 1.5 0 1 0 3.0 0a1.5 1.5 0 1 0 -3.0 0M4 5v6M4 10c5 0 8 0 8-2.5',
);
export const IconMap = make('M2 3h4v4H2zM10 3h4v4h-4zM10 10h4v4h-4zM6 5h4M12 7v3');
export const IconGlobe = make('M2.2 8a5.8 5.8 0 1 0 11.6 0 5.8 5.8 0 1 0-11.6 0M2.2 8h11.6M8 2.2c-3.8 3.6-3.8 8 0 11.6 3.8-3.6 3.8-8 0-11.6');
export const IconScene = make('M2.5 3.5h11v9h-11zM2.5 11l3-3 2.5 2.5 2-2 3.5 3');
export const IconAnimate = make('M1.5 4.5H4M8 4.5h6.5M1.5 11.5H8M12 11.5h2.5M6 2.5l2 2-2 2-2-2zM10 9.5l2 2-2 2-2-2z');
export const IconCode = make('M5.5 4 1.5 8l4 4M10.5 4l4 4-4 4');
export const IconAssets = make('M2.5 9v4.5h11V9l-2-5.5h-7zM2.5 9H6l1 1.5h2L10 9h3.5');
export const IconCamera = make('M1.5 4.5H10v7H1.5zM10 7l4.5-2.5v7L10 9z');
export const IconPerson = make('M5.8 4.5a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0M3.5 13.5c0-3 2-5 4.5-5s4.5 2 4.5 5z');
export const IconLight = make('M5.5 10.5a4 4 0 1 1 5 0v1h-5zM6.5 13.8h3');
export const IconSparkle = make('M6.5 3l1.2 3.3L11 7.5 7.7 8.7 6.5 12 5.3 8.7 2 7.5l3.3-1.2zM12 2v3M10.5 3.5h3M12.5 11v2.4M11.3 12.2h2.4');
export const IconTalk = make('M2.5 3.5h11v7h-6l-3 3v-3h-2z');
export const IconSound = make('M6 12V3.5L13 2v8.5M2.59 12a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0 -3.4 0M9.60 10.5a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0 -3.4 0');
export const IconLetters = make('M3.5 5V3h9v2M8 3v10M6.2 13h3.6');
export const IconCube = make('M8 2l5.5 3v6L8 14l-5.5-3V5zM2.5 5 8 8l5.5-3M8 8v6');
export const IconSprite = make('M2.5 2.5h11v11h-11zM5 11l2-3 1.5 2 1.5-2 1.5 3M5 5.8a1 1 0 1 0 2 0a1 1 0 1 0 -2 0');
export const IconFolder = make('M2.5 12.5v-9h4L8 5.5h5.5v7z');
export const IconThing = solid('M8 3.5 12.5 8 8 12.5 3.5 8z');
export const IconBone = make('M4.5 9.5l5-5M1.69 10.7a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0M9.1 3.3a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0M8 14h5.5');
export const IconWarn = make('M8 2.5l6 11H2zM8 6.8v3M8 11.6v.2');
export const IconCheck = make('M3 8.5l3.5 3.5L13 4.5');
export const IconClock = make('M2.5 8a5.5 5.5 0 1 0 11.0 0a5.5 5.5 0 1 0 -11.0 0M8 4.5V8l2.5 1.5');
export const IconEye = make('M1.5 8C3.5 4.7 5.5 3.5 8 3.5s4.5 1.2 6.5 4.5c-2 3.3-4 4.5-6.5 4.5S3.5 11.3 1.5 8zM6 8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0');
export const IconSliders = make(
  'M2 4.5h6M12 4.5h2M2 11.5h2M8 11.5h6M8.2 4.5a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0M4.2 11.5a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0',
);
export const IconRemember = make('M4 2.5h8v11L8 10.8 4 13.5z');
export const IconKeyboard = make('M1.5 4.5h13v7h-13zM4 7h.2M6.7 7h.2M9.3 7h.2M12 7h.2M5 9.5h6');

/** The engine's name, drawn on 19 by 8 pixels. */
export const LogoMark = (): JSX.Element => (
  <svg class="logo-mark" width={38} height={16} viewBox="0 0 19 8" fill="currentColor" aria-hidden="true" shape-rendering="crispEdges">
    <path d="M0 0h4v1h1v2h-1v1h-1v1h1v1h1v2h-1v-2h-1v-1h-2v3h-1zM1 1v2h3v-2zM7 0h5v8h-5v-1h4v-3h-3v-1h3v-2h-4zM14 0h5v4h-4v3h4v1h-5v-5h4v-2h-4z" />
  </svg>
);
