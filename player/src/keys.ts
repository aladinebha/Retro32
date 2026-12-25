/** The keys of a game, as a list that a player reads. */
import { type Bindings, keyLabel } from '@retro32/runtime';

export interface KeyLine {
  what: string;
  /** Each way is a few keys that belong together. */
  ways: string[][];
}

const named = (name: string): string => {
  const words = name.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const NAMES: Record<string, string> = { Enter: 'Enter ↵', Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'Shift', Escape: 'Esc' };
const label = (code: string): string => NAMES[code] ?? keyLabel(code);

/** What each key does. `used` names the actions that the game listens to; without it all are shown. */
export function keyLines(b: Bindings, used?: readonly string[]): KeyLine[] {
  const shown = (name: string): boolean => used?.includes(name) ?? true;
  const lines: KeyLine[] = [];
  for (const name of ['move', 'look'] as const) {
    if (!shown(name)) continue;
    const sides = [b[name].left, b[name].up, b[name].down, b[name].right].map((s) => [...s]);
    const most = Math.max(...sides.map((s) => s.length));
    const ways = Array.from({ length: most }, (_, i) => sides.flatMap((s) => (s[i] === undefined ? [] : [label(s[i])])));
    if (ways.length > 0) lines.push({ what: named(name), ways });
  }
  for (const button of b.buttons) {
    if (!shown(button.name)) continue;
    const ways = [...new Set([...button.keys].map(label))].map((k) => [k]);
    if (button.pointer) ways.push(['Click or tap']);
    if (ways.length > 0) lines.push({ what: named(button.name), ways });
  }
  if (b.pointer === 'dialogue') lines.push({ what: 'Read on', ways: [['Click or tap']] });
  else if (b.pointer && !b.buttons.some((button) => button.pointer)) lines.push({ what: 'Play', ways: [['Mouse or finger']] });
  return lines;
}
