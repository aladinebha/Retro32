/** The keys of a game, as a list that a player reads. */
import { type Bindings, keyLabel, mouseName } from '@retro32/runtime';
import { ENGLISH, type PageWords } from './words.ts';

export interface KeyLine {
  what: string;
  /** Each way is a few keys that belong together. */
  ways: string[][];
}

const named = (name: string): string => {
  const words = name.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What an action is called on the page. */
export const actionName = (name: string, { actions }: PageWords = ENGLISH): string => (Object.hasOwn(actions, name) ? (actions[name] as string) : named(name));

/** What each key does. `used` names the actions that the game listens to; without it all are shown. */
export function keyLines(b: Bindings, used?: readonly string[], words: PageWords = ENGLISH): KeyLine[] {
  const { keys, mouse } = words;
  const names: Record<string, string> = { Enter: keys.Enter, Space: keys.Space, ShiftLeft: keys.Shift, ShiftRight: keys.Shift, Escape: keys.Escape };
  const label = (code: string): string => names[code] ?? keyLabel(code);
  const called = (name: string): string => actionName(name, words);
  const shown = (name: string): boolean => used?.includes(name) ?? true;
  const lines: KeyLine[] = [];
  for (const name of ['move', 'look'] as const) {
    if (!shown(name)) continue;
    const sides = [b[name].left, b[name].up, b[name].down, b[name].right].map((s) => [...s]);
    const most = Math.max(...sides.map((s) => s.length));
    const ways = Array.from({ length: most }, (_, i) => sides.flatMap((s) => (s[i] === undefined ? [] : [label(s[i])])));
    if (name === 'look' && b.look.mouse) ways.unshift([mouse.mouse]);
    if (ways.length > 0) lines.push({ what: called(name), ways });
  }
  for (const button of b.buttons) {
    if (!shown(button.name)) continue;
    const ways = [...new Set([...button.keys].map(label))].map((k) => [k]);
    if (button.pointer) ways.push([keys.tap]);
    ways.unshift(...button.mouse.map((m) => [mouse[mouseName(m) as keyof typeof mouse]]));
    if (ways.length > 0) lines.push({ what: called(button.name), ways });
  }
  if (b.pointer === 'dialogue') lines.push({ what: keys.readOn, ways: [[keys.tap]] });
  else if (b.pointer && !b.buttons.some((button) => button.pointer)) lines.push({ what: keys.play, ways: [[keys.pointer]] });
  return lines;
}
