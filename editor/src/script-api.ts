/**
 * What the script API offers, read from its declarations (`protocol/scripting/retro32.d.ts`) so the code editor can suggest
 * names while a person types `world.` or `this.entity.`. It is a plain reading of the text, not the compiler: it follows
 * `export const world: WorldApi;`, the members of `export interface WorldApi { ... }` with the comment above each one, and
 * the type each property names, so `this.entity.transform2D.` offers the members of `Transform2DAccess`.
 */

export interface ApiMember {
  name: string;
  kind: 'method' | 'property';
  /** What follows the name: `(prefab: string, options?: SpawnOptions): Entity | undefined` or `: number`. */
  signature: string;
  /** The comment above the member, in one paragraph. */
  doc: string;
  /** The interface or class the member's type names, if the declarations have one (`Entity` for `parent: Entity | undefined`). */
  type: string | undefined;
}

export interface ApiRoot {
  name: string;
  type: string;
  doc: string;
}

export interface ApiIndex {
  /** What a script can name anywhere: `world`, `input`, `time`, `rng`, `math`, `physics`, `audio`, `vars`, `saves`, `log`. */
  roots: readonly ApiRoot[];
  /** The interfaces and classes of the API by name, with their members in the order written. */
  types: ReadonlyMap<string, readonly ApiMember[]>;
}

const COMMENT_END = /\*\/\s*$/;

/** The text of a doc comment (its lines) as one paragraph. */
export function tidy(lines: readonly string[]): string {
  return lines
    .map((l) =>
      l
        .replace(/^\s*\/\*\*?/, '')
        .replace(COMMENT_END, '')
        .replace(/^\s*\*\s?/, '')
        .trim(),
    )
    .filter((l) => l !== '')
    .join(' ');
}

export function parseApi(text: string): ApiIndex {
  const roots: ApiRoot[] = [];
  const types = new Map<string, ApiMember[]>();
  const names = new Set<string>();
  for (const m of text.matchAll(/^\s*export (?:interface|abstract class|class) (\w+)/gm)) if (m[1]) names.add(m[1]);
  const typeIn = (signature: string): string | undefined => {
    for (const m of signature.matchAll(/[A-Za-z_]\w*/g)) if (names.has(m[0])) return m[0];
    return undefined;
  };

  let comment: string[] = [];
  let inComment = false;
  let current: ApiMember[] | undefined;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (inComment || t.startsWith('/**')) {
      comment.push(line);
      inComment = !COMMENT_END.test(t);
      continue;
    }
    const doc = tidy(comment);
    comment = [];
    const opened = /^\s*export (?:interface|abstract class|class) (\w+)[^{]*\{\s*$/.exec(line);
    if (opened?.[1]) {
      current = [];
      types.set(opened[1], current);
      continue;
    }
    if (/^ {2}\}\s*$/.test(line)) {
      current = undefined;
      continue;
    }
    const root = /^\s*export const (\w+): (\w+);\s*$/.exec(line);
    if (root?.[1] && root[2]) {
      roots.push({ name: root[1], type: root[2], doc });
      continue;
    }
    if (!current) continue;
    const member = /^ {4}(?:readonly )?(\w+)(\??)([(<:].*?);\s*$/.exec(line);
    if (member?.[1] && member[3] !== undefined && member[1] !== 'constructor') {
      const signature = member[3];
      current.push({
        name: member[1],
        kind: signature.startsWith('(') || signature.startsWith('<') ? 'method' : 'property',
        signature,
        doc,
        type: typeIn(signature),
      });
    }
  }
  return { roots, types };
}

/**
 * The members offered after `path`: `['world']` is the members of `WorldApi`, `['this', 'entity']` those of `Entity`.
 * `undefined` when the path leads nowhere the declarations know.
 */
export function membersAt(index: ApiIndex, path: readonly string[]): readonly ApiMember[] | undefined {
  const first = path[0];
  if (first === undefined) return undefined;
  let type = first === 'this' ? 'Behavior' : index.roots.find((r) => r.name === first)?.type;
  for (const step of path.slice(1)) {
    const member = type === undefined ? undefined : index.types.get(type)?.find((m) => m.name === step);
    type = member?.type;
  }
  return type === undefined ? undefined : index.types.get(type);
}
