/** What a running game says about itself: a line of JSON with the step, the scene and the game variables. */

/** The status, no longer than a message may be: variables that do not fit are left out at the end, and "more" says how many. It stays JSON. */
export function shortStatus(status: string, most: number): string {
  if (status.length <= most) return status;
  const all = Object.entries(JSON.parse(status) as Record<string, unknown>);
  const end = (left: number): string => `"more":${left}}`;
  let out = '{';
  for (const [i, [name, value]] of all.entries()) {
    const next = `${JSON.stringify(name)}:${JSON.stringify(value)},`;
    if (out.length + next.length + end(all.length).length > most) return out + end(all.length - i);
    out += next;
  }
  return out + end(0);
}
