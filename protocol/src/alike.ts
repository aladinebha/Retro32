/** Words that look alike, for "did you mean". */

/** The word of `options` that somebody may have meant, if one is close. */
export function closest(word: string, options: Iterable<string>): string | undefined {
  const most = word.length < 4 ? 1 : 2;
  let best: string | undefined;
  let least = most + 1;
  for (const o of options) {
    if (o === word || Math.abs(o.length - word.length) > most) continue;
    const d = distance(word.toLowerCase(), o.toLowerCase());
    if (d < least && d < o.length) [best, least] = [o, d];
  }
  return best;
}

/** How many letters have to be put in, taken out, changed or swapped with the next one. */
function distance(a: string, b: string): number {
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let d = Math.min((row[j] as number) + 1, (next[j - 1] as number) + 1, (row[j - 1] as number) + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, (before[j - 2] as number) + 1);
      next.push(d);
    }
    [before, row] = [row, next];
  }
  return row[b.length] as number;
}
