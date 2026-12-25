/** Beside the map: the selected chapter, quest or ending with its settings, what it waits for and who sees to that; with nothing selected, what the story lacks. */
import { conditionFrom, conditionText, type JsonObject, progressOf, settersIn, usersOf } from '@retro32/commands';
import type { ProgressNode, ProgressReward, ProgressState } from '@retro32/protocol/progress';
import { comparisonsIn, nodesIn } from '@retro32/protocol/story';
import type { Variable, VariableValue } from '@retro32/protocol/variables';
import { useMemo, useState } from 'preact/hooks';
import { IconDown, IconPlay, IconPlus, IconTrash, IconWarn, make } from '../../icons.tsx';
import type { PlaySession } from '../../play-session.ts';
import { scenesOf } from '../../project-view.ts';
import { commitKeys, Switch, setText } from '../../schema-form.tsx';
import { useSelected, useStore } from '../../use-store.ts';
import { familySize, gapText, KIND_WORD, spotOf, spotText, statesIn, stateWord, titleOf } from './map-model.ts';
import { changePart, deletePart, goToSpot, movePart, renamePart, type Tools } from './part-edits.ts';
import { statusOf, useGaps } from './use-gaps.ts';

const IconUp = make('M4.5 9.5 8 6l3.5 3.5');

interface Props extends Tools {
  play: PlaySession;
  onTest(id: string): void;
}

export function StoryPart(p: Props) {
  const { host, ui } = p;
  useSelected(host.state, (s) => s.revision);
  const id = useStore(ui.part);
  const nodes = progressOf(host.project);
  const node = nodes.find((n) => n.id === id);
  return <div class="panel-body story-part">{node ? <Details key={node.id} {...p} nodes={nodes} node={node} /> : <Gaps {...p} nodes={nodes} />}</div>;
}

// -- what the story lacks -------------------------------------------------------------------------------

/** More than this many at once help nobody. */
const MOST = 40;

function Gaps(p: Props & { nodes: readonly ProgressNode[] }) {
  const { host, ui, nodes } = p;
  const gaps = useGaps(p);
  if (gaps.length === 0)
    return (
      <p class="muted">
        {nodes.length === 0 ? 'Add a chapter to begin.' : 'Nothing is missing. Select a chapter, a quest or an ending to see what it waits for.'}
      </p>
    );
  return (
    <>
      <h3 class="group-title">What is missing</h3>
      <ul class="part-links" aria-label="Gaps">
        {gaps.slice(0, MOST).map((g) => (
          <li key={g.message}>
            <button
              type="button"
              onClick={() => {
                if (g.node !== undefined) ui.part.set(g.node);
                else if (g.dialogue !== undefined) void goToSpot(p, { dialogue: g.dialogue, passage: g.passage });
                else if (g.scene !== undefined) {
                  ui.showScene(g.scene);
                  ui.go('scene');
                } else ui.asking.set('ending');
              }}
            >
              <IconWarn />
              <span>{gapText(g)}</span>
            </button>
          </li>
        ))}
      </ul>
      {gaps.length > MOST ? <p class="muted">And {gaps.length - MOST} more.</p> : null}
      {scenesOf(host.project).length === 0 ? null : <p class="muted">A press on a line goes to the place where it can be put right.</p>}
    </>
  );
}

// -- the selected one -----------------------------------------------------------------------------------

type DetailProps = Props & { nodes: readonly ProgressNode[]; node: ProgressNode };

function Details(p: DetailProps) {
  const { host, play, nodes, node } = p;
  const states = statesIn(useSelected(play.state, statusOf));
  const gaps = useGaps(p).filter((g) => g.node === node.id);
  const beside = nodes.filter((n) => n.in === node.in);
  const at = beside.indexOf(node);
  const word = KIND_WORD[node.kind].toLowerCase();
  const change = (c: JsonObject): void => void changePart(p, node.id, c);
  const own = new Set<string>([node.id]);
  for (const n of nodes) if (n.in !== undefined && own.has(n.in)) own.add(n.id);
  const homes = nodes.filter((n) => !own.has(n.id) && n.kind !== 'quest' && n.kind !== 'ending' && !(node.kind === 'chapter' && n.kind !== 'act'));
  return (
    <>
      <div class="part-head">
        <h3>{titleOf(node)}</h3>
        <button
          type="button"
          class="icon"
          aria-label={`Move ${titleOf(node)} earlier`}
          title="Earlier"
          disabled={at <= 0}
          onClick={() => void movePart(p, nodes, node, -1)}
        >
          <IconUp />
        </button>
        <button
          type="button"
          class="icon"
          aria-label={`Move ${titleOf(node)} later`}
          title="Later"
          disabled={at >= beside.length - 1}
          onClick={() => void movePart(p, nodes, node, 1)}
        >
          <IconDown />
        </button>
        <button
          type="button"
          class="icon"
          aria-label={`Delete ${titleOf(node)}`}
          title="Delete"
          onClick={() => void deletePart(p, node, familySize(nodes, node))}
        >
          <IconTrash />
        </button>
      </div>
      {gaps.map((g) => (
        <p key={g.message} class="caution">
          {gapText(g)}
        </p>
      ))}
      {states.has(node.id) ? <p class="muted">In the game that is running: {stateWord(node, states.get(node.id) as ProgressState)}.</p> : null}
      <button type="button" class="part-test" title={`Plays the game from where this ${word} opens`} onClick={() => p.onTest(node.id)}>
        <IconPlay /> Test from here
      </button>
      <Text id="part-label" label="Name" value={node.label ?? ''} max={128} onCommit={(label) => change({ label })} />
      <Waits {...p} states={states} />
      <Condition
        {...p}
        field="needs"
        label={node.kind === 'ending' ? 'Possible when' : 'Opens when'}
        empty={node.in === undefined ? 'from the start' : 'as soon as what it is a part of is open'}
      />
      <Condition
        {...p}
        field="done"
        label={node.kind === 'ending' ? 'Reached when' : 'Done when'}
        empty={nodes.some((n) => n.in === node.id && !n.optional) ? 'all its parts are done' : 'never'}
      />
      <Condition {...p} field="failed" label="Failed when" empty="never" />
      <Rewards {...p} />
      <Starts {...p} />
      {homes.length > 0 ? (
        <div class="field-row">
          <div class="field-head">
            <label for="part-in">Part of</label>
          </div>
          <select id="part-in" value={node.in ?? ''} onChange={(e) => change({ in: e.currentTarget.value === '' ? null : e.currentTarget.value })}>
            <option value="">nothing: it stands alone</option>
            {homes.map((n) => (
              <option key={n.id} value={n.id}>
                {titleOf(n)}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {node.in === undefined ? null : (
        <div class="field-row field-head">
          <label for="part-optional">Can be left out</label>
          <Switch id="part-optional" value={node.optional} fallback={false} onCommit={(optional) => change({ optional: optional === true })} />
        </div>
      )}
      <Text id="part-about" label="What happens" value={node.about ?? ''} max={1000} long onCommit={(about) => change({ about })} />
      <Text
        id="part-id"
        label="Its name in dialogues and scripts"
        value={node.id}
        max={64}
        onCommit={(name) => void (name !== null && renamePart(p, node, name))}
      />
      <p class="muted">
        In a dialogue: <code>[if {node.id} is done]</code>
      </p>
      <Users users={usersOf(host.project, host.files, node.id)} {...p} />
    </>
  );
}

function Text(p: { id: string; label: string; value: string; max: number; long?: boolean; placeholder?: string; onCommit(text: string | null): void }) {
  const props = {
    id: p.id,
    // Another text (an undo, a change by an agent) is another box.
    key: p.value,
    defaultValue: p.value,
    maxLength: p.max,
    autoComplete: 'off',
    placeholder: p.placeholder,
    onKeyDown: (e: KeyboardEvent): void => commitKeys(e, () => setText(e.currentTarget as HTMLInputElement, p.value)),
    onChange: (e: Event): void => {
      const text = (e.currentTarget as HTMLInputElement).value.trim();
      if (text !== p.value) p.onCommit(text === '' ? null : text);
    },
  };
  return (
    <div class="field-row">
      <div class="field-head">
        <label for={p.id}>{p.label}</label>
      </div>
      {p.long ? <textarea {...props} rows={3} /> : <input type="text" {...props} />}
    </div>
  );
}

const variablesOf = (p: Props): readonly Variable[] => (p.host.project.variables ?? []) as unknown as readonly Variable[];

/** What can be put into a condition with a press. */
function choicesFor(p: DetailProps): { value: string; label: string }[] {
  const others = p.nodes.filter((n) => n.id !== p.node.id).map((n) => ({ value: `${n.id} is done`, label: `${titleOf(n)} is done` }));
  const variables = variablesOf(p).flatMap((v) => {
    if (v.id === undefined || v.type === 'list' || v.type === 'text') return [];
    const value = v.type === 'int' || v.type === 'number' ? `${v.id} >= 1` : v.id;
    return [{ value, label: value }];
  });
  return [...others, ...variables];
}

function Condition(p: DetailProps & { field: 'needs' | 'done' | 'failed'; label: string; empty: string }) {
  const { node, field } = p;
  const now = conditionText(node[field]) ?? '';
  /** What was typed names variables that the game does not have yet: they can be declared with a press, and a typing mistake is seen. */
  const [fresh, setFresh] = useState<{ text: string; variables: { id: string; type: 'bool' | 'int' | 'text' }[] } | undefined>(undefined);
  const commit = (text: string | null): void => {
    const variables = text === null ? [] : undeclaredIn(text, variablesOf(p));
    setFresh(text === null || variables.length === 0 ? undefined : { text, variables });
    if (variables.length === 0) void changePart(p, node.id, { [field]: text });
  };
  const declare = async (): Promise<void> => {
    if (!fresh) return;
    const { text, variables } = fresh;
    for (const v of variables) if (!(await p.edits.setVariable(v))) return;
    setFresh(undefined);
    await changePart(p, node.id, { [field]: text });
  };
  const more = (value: string): void => commit(now === '' ? value : `${/ or /.test(now) ? `(${now})` : now} and ${value}`);
  return (
    <>
      <Text id={`part-${field}`} label={p.label} value={now} max={2000} placeholder={p.empty} onCommit={commit} />
      {fresh ? (
        <div class="caution">
          <p>The game has no variable {fresh.variables.map((v) => v.id).join(' and no ')} yet.</p>
          <button type="button" onClick={() => void declare()}>
            Declare {fresh.variables.map((v) => v.id).join(' and ')}
          </button>
        </div>
      ) : null}
      <select
        class="part-more"
        aria-label={`${p.label}: add something`}
        value=""
        onChange={(e) => {
          const { value } = e.currentTarget;
          e.currentTarget.value = '';
          if (value !== '') more(value);
        }}
      >
        <option value="">{now === '' ? 'Pick something…' : 'And also…'}</option>
        {choicesFor(p).map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
    </>
  );
}

/** The variables of a condition that the project does not have, with the kind that the condition asks for. A text that is no condition has none: the command says why. */
function undeclaredIn(text: string, known: readonly Variable[]): { id: string; type: 'bool' | 'int' | 'text' }[] {
  try {
    const asked = new Map([...comparisonsIn(conditionFrom(text, ''))].map(({ name, value }) => [name, value]));
    return [...asked]
      .filter(([name]) => !known.some((v) => v.id === name || (v.begins !== undefined && name.startsWith(v.begins))))
      .map(([id, value]) => ({ id, type: typeof value === 'number' ? ('int' as const) : typeof value === 'string' ? ('text' as const) : ('bool' as const) }));
  } catch {
    return [];
  }
}

/** Who sees to what it waits for: the answer to "how does a player get this ending?". */
function Waits(p: DetailProps & { states: ReadonlyMap<string, ProgressState> }) {
  const { host, nodes, node, states } = p;
  const setters = useMemo(() => settersIn(host.project, host.files), [host.project]);
  const asked = [node.needs, node.done].flatMap((c) => c ?? []);
  const parts = node.done ? [] : nodes.filter((n) => n.in === node.id && !n.optional).map((n) => n.id);
  const waits = [...new Set([...asked.flatMap((c) => [...nodesIn(c)]), ...parts])].flatMap((id) => nodes.find((n) => n.id === id) ?? []);
  const names = [...new Set(asked.flatMap((c) => [...comparisonsIn(c)].map((x) => x.name)))];
  if (waits.length === 0 && names.length === 0) return null;
  return (
    <section aria-label="What it waits for">
      <h3 class="group-title">What it waits for</h3>
      <ul class="part-links">
        {waits.map((n) => (
          <li key={n.id}>
            <button type="button" onClick={() => p.ui.part.set(n.id)}>
              <span>{titleOf(n)}</span>
              <span class="note">{states.has(n.id) ? stateWord(n, states.get(n.id) as ProgressState) : KIND_WORD[n.kind].toLowerCase()}</span>
            </button>
          </li>
        ))}
        {names.map((name) => {
          const places = setters.get(name) ?? [];
          return (
            <li key={`$${name}`}>
              <p>
                <code>{name}</code> <span class="muted">{places.length === 0 ? 'is set by nothing yet' : 'is set by'}</span>
              </p>
              <Places places={places} {...p} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Places({ places, ...p }: DetailProps & { places: readonly string[] }) {
  if (places.length === 0) return null;
  return (
    <ul>
      {places.slice(0, 12).map((where) => {
        const spot = spotOf(where, p.nodes);
        return (
          <li key={where}>
            {spot ? (
              <button type="button" onClick={() => void goToSpot(p, spot)}>
                <span>{spotText(where, p.nodes)}</span>
              </button>
            ) : (
              <p class="muted">{where}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Users({ users, ...p }: DetailProps & { users: readonly string[] }) {
  if (users.length === 0) return null;
  return (
    <section class="part-links" aria-label="Who asks for it">
      <h3 class="group-title">Who asks for it</h3>
      <Places places={users} {...p} />
    </section>
  );
}

function Starts(p: DetailProps) {
  const { host, node } = p;
  const scenes = scenesOf(host.project);
  const scene = scenes.find((s) => s.id === node.start?.scene);
  const commit = (start: { scene: string; at?: string } | null): void => void changePart(p, node.id, { start });
  const things = [...new Set(scene?.entities.map((e) => e.name) ?? [])];
  return (
    <div class="field-row">
      <div class="field-head">
        <label for="part-scene">Begins in</label>
      </div>
      <select id="part-scene" value={node.start?.scene ?? ''} onChange={(e) => commit(e.currentTarget.value === '' ? null : { scene: e.currentTarget.value })}>
        <option value="">not said</option>
        {scenes.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      {scene ? (
        <select
          aria-label="At which thing the player comes in"
          value={node.start?.at ?? ''}
          onChange={(e) => commit({ scene: scene.id, ...(e.currentTarget.value === '' ? {} : { at: e.currentTarget.value }) })}
        >
          <option value="">where the scene begins</option>
          {things.map((name) => (
            <option key={name} value={name}>
              at {name}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}

/** What was typed, as a value of that kind. */
function typedValue(text: string, v: Variable | undefined): VariableValue {
  if (v?.type === 'text') return text;
  const n = Number(text);
  if (text.trim() !== '' && Number.isFinite(n)) return n;
  return text === 'yes' || text === 'true' ? true : text === 'no' || text === 'false' ? false : text;
}

function Rewards(p: DetailProps) {
  const { node } = p;
  const variables = variablesOf(p).filter((v) => v.id !== undefined && v.type !== 'list');
  const gives = node.gives ?? [];
  const commit = (next: readonly ProgressReward[]): void =>
    void changePart(p, node.id, { gives: next.length === 0 ? null : (next as unknown as JsonObject[]) });
  const put = (i: number, r: ProgressReward): void => commit(gives.map((x, k) => (k === i ? r : x)));
  if (variables.length === 0 && gives.length === 0) return null;
  const counts = (name: string): boolean => ['int', 'number'].includes(variables.find((v) => v.id === name)?.type ?? '');
  const first = (name: string): ProgressReward => (counts(name) ? { type: 'add', var: name, value: 1 } : { type: 'set', var: name, value: true });
  return (
    <fieldset class="part-gives">
      <legend>When it is done, it gives</legend>
      {gives.map((r, i) => (
        <div class="row" key={`${i} ${r.var}`}>
          <select
            aria-label="Add or set"
            value={r.type}
            onChange={(e) =>
              put(i, { ...r, type: e.currentTarget.value, value: e.currentTarget.value === 'add' ? Number(r.value) || 1 : r.value } as ProgressReward)
            }
          >
            <option value="add">adds to</option>
            <option value="set">sets</option>
          </select>
          <select aria-label="Which variable" value={r.var} onChange={(e) => put(i, first(e.currentTarget.value))}>
            {variables.some((v) => v.id === r.var) ? null : <option value={r.var}>{r.var}</option>}
            {variables.map((v) => (
              <option key={v.id} value={v.id}>
                {v.id}
              </option>
            ))}
          </select>
          <input
            type="text"
            aria-label={r.type === 'add' ? 'How much' : 'To what'}
            key={String(r.value)}
            defaultValue={r.value === true ? 'yes' : r.value === false ? 'no' : String(r.value)}
            maxLength={256}
            autoComplete="off"
            onChange={(e) => {
              const value = typedValue(
                e.currentTarget.value,
                variables.find((v) => v.id === r.var),
              );
              put(i, { ...r, value } as ProgressReward);
            }}
          />
          <button type="button" class="icon" aria-label={`Do not change ${r.var}`} title="Take away" onClick={() => commit(gives.filter((_, k) => k !== i))}>
            <IconTrash />
          </button>
        </div>
      ))}
      <button type="button" class="quiet" disabled={variables.length === 0} onClick={() => commit([...gives, first(variables[0]?.id ?? '')])}>
        <IconPlus /> Something
      </button>
    </fieldset>
  );
}
