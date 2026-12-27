/** Small tools for the few elements that the page of a published game makes. */

export const byId = (id: string): HTMLElement => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`the page has no element "${id}"`);
  return element;
};

type Child = Node | string | undefined | false;

/** An element with a class and children. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className !== '') element.className = className;
  element.append(...children.filter((c) => c !== undefined && c !== false));
  return element;
}

export function button(text: string, className: string, onClick: () => void): HTMLButtonElement {
  const element = h('button', className, text);
  element.type = 'button';
  element.addEventListener('click', onClick);
  return element;
}

const SVG = 'http://www.w3.org/2000/svg';

/** Drawn on a grid of 24 with lines. */
export const ICONS = {
  menu: 'M9 5v14M15 5v14',
  keys: 'M3 7h18v10H3zM7 10.5h.01M11 10.5h.01M15 10.5h.01M8 14h8',
  picture: 'M3.500 5h17v14h-17zM3.500 16l5-5 4 4 3-2.500 5 4M15.500 8.500h.01',
  sound: 'M4 9.5v5h3.5L12 18.5v-13L7.500 9.500zM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11',
  language: 'M3.5 12a8.500 8.500 0 1 0 17 0a8.500 8.500 0 1 0-17 0M3.500 12h17M12 3.500c-5 4.500-5 12.500 0 17M12 3.500c5 4.500 5 12.500 0 17',
  full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
} as const;

export function icon(name: keyof typeof ICONS): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}
