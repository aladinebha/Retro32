/** The tokens for what is drawn on a canvas, where a style sheet does not reach. `tokens.test.ts` keeps those that `tokens.css` has too the same. */

export const INK = {
  stage: '#0c0c0e',
  field: '#232327',
  text: '#ececea',
  second: '#b4b4b0',
  berry: '#b5305f',
  ice: '#8fb8ff',
  onLight: '#121214',
  good: '#7fbf9a',
  look: '#e0b15a',
  broken: '#f08a7a',
  white: '#ffffff',
  /** The green axis, the blue axis and the red axis of a space, as every tool that has one draws them. */
  axisX: '#f08a7a',
  axisY: '#7fbf9a',
  axisZ: '#6f9ff0',
  lamp: '#f0dc7a',
} as const;

/** A token that lets through what is under it: `sheer(INK.ice, 0.2)`. */
export function sheer(colour: string, alpha: number): string {
  const n = Number.parseInt(colour.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** The letters of a canvas: `size` in the canvas's own pixels, one of the type sizes times the screen's pixels per CSS pixel. */
export const LETTERS = { small: 12, key: 11 } as const;
export const canvasFont = (size: number, weight = 400): string => `${weight} ${Math.round(size)}px "Segoe UI", system-ui, sans-serif`;
export const canvasMono = (size: number, weight = 400): string => `${weight} ${Math.round(size)}px ui-monospace, Consolas, monospace`;
