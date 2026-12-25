/**
 * The map of a story (ADR 0047): acts, chapters, quests and endings on one page, what comes after what, and, beside it, what the selected one waits for and
 * who sees to that. Loaded when somebody opens it.
 */
import { type Gap, progressOf } from '@retro32/commands';
import type { ProgressKind, ProgressNode, ProgressState } from '@retro32/protocol/progress';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { type Icon, IconCheck, IconFolder, IconPlus, IconStory, IconWarn, IconZoomIn, IconZoomOut, make } from '../../icons.tsx';
import type { PlaySession } from '../../play-session.ts';
import { MenuButton } from '../../ui/menu.tsx';
import { useMedia, useSelected, useStore } from '../../use-store.ts';
import { type Area, type Box, familySize, KIND_WORD, layout, noteOf, type Sizes, statesIn, stateWord, titleOf, touches } from './map-model.ts';
import { deletePart, type Tools } from './part-edits.ts';
import { revisionOf, statusOf, useGaps } from './use-gaps.ts';

const IconTask = make('M2.5 2.5h11v11h-11zM5 8l2 2 4-4');
const IconFlag = make('M4 14V2.5h8.5l-2.2 3 2.2 3H4');
const ICON: Readonly<Record<ProgressKind, Icon>> = { act: IconFolder, chapter: IconStory, quest: IconTask, ending: IconFlag };
const ZOOMS = [0.5, 0.7, 0.85, 1] as const;
const FITTING = 0.85;
/** Drawn beyond what is seen, so that a scroll shows no holes, and how far a scroll goes before the map is looked at again. */
const BEYOND = 300;
const STEP = 100;

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function summary(nodes: readonly ProgressNode[]): string {
  const of = (kind: ProgressKind): number => nodes.filter((n) => n.kind === kind).length;
  return [count(of('chapter'), 'chapter'), count(of('quest'), 'quest'), count(of('ending'), 'ending')].join(', ');
}

export function StoryMapScreen(p: Tools & { play: PlaySession; hidden: boolean; onDetails(): void }) {
  const { host, ui, hidden } = p;
  useSelected(host.state, revisionOf);
  const nodes = progressOf(host.project);
  const gaps = useGaps(p);
  const selected = useStore(ui.part);
  const wide = useMedia('(min-width: 900px)');
  /** Nobody has chosen one yet: then a map that is only a little too wide is shown whole. Smaller than this it is hard to read. */
  const [chosenZoom, setZoom] = useState<number>();
  const [fits, setFits] = useState(false);
  const zoom = wide ? (chosenZoom ?? (fits ? FITTING : 1)) : 1;
  const step = (by: 1 | -1): void => setZoom(ZOOMS[Math.min(Math.max(ZOOMS.indexOf(zoom as (typeof ZOOMS)[number]) + by, 0), ZOOMS.length - 1)] ?? 1);
  return (
    <section class="story-map" aria-label="Map of the story" hidden={hidden}>
      <header class="code-head">
        <h2>The story</h2>
        <output class="muted map-count">{nodes.length === 0 ? '' : summary(nodes)}</output>
        {gaps.length > 0 ? (
          <button
            type="button"
            class="map-gaps"
            aria-pressed={selected === undefined}
            onClick={() => {
              ui.part.set(undefined);
              p.onDetails();
            }}
          >
            <IconWarn /> {count(gaps.length, 'gap')}
          </button>
        ) : null}
        {wide ? (
          <>
            <button type="button" class="icon" aria-label="Smaller" title="Smaller" disabled={zoom === ZOOMS[0]} onClick={() => step(-1)}>
              <IconZoomOut />
            </button>
            <button type="button" class="icon" aria-label="Larger" title="Larger" disabled={zoom === 1} onClick={() => step(1)}>
              <IconZoomIn />
            </button>
          </>
        ) : null}
        <MenuButton
          label="Add to the story"
          class="map-add"
          right
          items={() =>
            (['quest', 'chapter', 'ending', 'act'] as const).map((kind) => ({ title: KIND_WORD[kind], icon: ICON[kind], run: () => ui.asking.set(kind) }))
          }
        >
          <IconPlus /> Add
        </MenuButton>
      </header>
      {nodes.length === 0 ? (
        <div class="nothing">
          <p>
            Chapters, quests and endings, with what each of them waits for. Nobody switches them by hand: a dialogue or a script remembers something, and the
            game knows what is done.
          </p>
          <button type="button" class="primary" onClick={() => ui.asking.set('chapter')}>
            <IconPlus /> Add a chapter
          </button>
        </div>
      ) : (
        <Canvas {...p} nodes={nodes} gaps={gaps} zoom={zoom} onFits={setFits} selected={selected} />
      )}
    </section>
  );
}

interface CanvasProps extends Tools {
  play: PlaySession;
  nodes: readonly ProgressNode[];
  gaps: readonly Gap[];
  zoom: number;
  /** Whether it can be seen whole when it is made a little smaller, and only then. */
  onFits(yes: boolean): void;
  selected: string | undefined;
  hidden: boolean;
  onDetails(): void;
}

function Canvas({ host, ui, edits, play, nodes, gaps, zoom, onFits, selected, hidden, onDetails }: CanvasProps) {
  const wide = useMedia('(min-width: 900px)');
  const coarse = useMedia('(pointer: coarse), (max-width: 899px)');
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<Area>({ x: 0, y: 0, w: 0, h: 0 });
  const look = (): void => {
    const el = box.current;
    if (!el || el.clientWidth === 0) return;
    const near = (n: number): number => Math.floor(n / STEP) * STEP;
    const next = { x: near(el.scrollLeft), y: near(el.scrollTop), w: el.clientWidth, h: el.clientHeight };
    setView((v) => (v.x === next.x && v.y === next.y && v.w === next.w && v.h === next.h ? v : next));
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    look();
    const watch = new ResizeObserver(look);
    watch.observe(el);
    // A press on the empty ground selects nothing; the keyboard has Escape for that.
    const away = (e: MouseEvent): void => {
      if (!(e.target as HTMLElement).closest('[data-part]')) ui.part.set(undefined);
    };
    el.addEventListener('click', away);
    return () => {
      watch.disconnect();
      el.removeEventListener('click', away);
    };
  }, []);
  const map = useMemo(() => {
    const pad = wide ? 16 : 8;
    const acts = nodes.some((n) => n.kind === 'act');
    const sizes: Sizes = {
      card: wide ? 248 : Math.max(view.w / zoom - 2 * pad - (acts ? 2 * pad : 0), 200),
      head: coarse ? 60 : 52,
      row: coarse ? 44 : 30,
      gapX: 48,
      gapY: 16,
      pad,
      across: wide,
    };
    return layout(nodes, sizes);
  }, [nodes, wide, coarse, wide ? 0 : view.w, zoom]);
  useLayoutEffect(() => {
    if (wide && view.w > 0) onFits(map.w > view.w && map.w * FITTING <= view.w);
  }, [wide, map.w, view.w]);
  const status = useSelected(play.state, statusOf);
  const states = useMemo(() => statesIn(status), [status]);
  const lacking = useMemo(() => new Set(gaps.flatMap((g) => g.node ?? [])), [gaps]);

  // What is selected is brought into sight: from the search, a link, or the keyboard.
  useEffect(() => {
    const el = box.current;
    const b = map.boxes.find((x) => x.node.id === selected);
    if (!el || !b || hidden) return;
    const [x, y, w, h] = [b.x, b.y, b.shape === 'act' ? 200 : b.w, b.h].map((n) => n * zoom) as [number, number, number, number];
    const into = (at: number, size: number, from: number, room: number): number =>
      at < from + 8 ? at - 8 : at + size > from + room - 8 ? Math.min(at + size - room + 8, at - 8) : from;
    el.scrollTo(into(x, w, el.scrollLeft, el.clientWidth), into(y, h, el.scrollTop, el.clientHeight));
    look();
  }, [selected, map, zoom, hidden]);

  const seen: Area = {
    x: (view.x - BEYOND) / zoom,
    y: (view.y - BEYOND) / zoom,
    w: (view.w + 2 * BEYOND + STEP) / zoom,
    h: (view.h + 2 * BEYOND + STEP) / zoom,
  };
  const shown = map.boxes.filter((b) => b.node.id === selected || touches({ x: b.x, y: b.y, w: b.w, h: b.whole }, seen));
  /** The arrows are on the acts and under the cards. */
  const frames = (shape: Box['shape']) =>
    shown.map((b) => (b.shape === shape ? <Frame key={`frame-${b.node.id}`} box={b} chosen={b.node.id === selected} /> : null));
  const arrows = map.arrows.filter((a) => touches(a.box, seen));
  /** Tab goes to the selected one, or to the first. */
  const entry = selected !== undefined && map.boxes.some((b) => b.node.id === selected) ? selected : shown[0]?.node.id;
  const pick = (id: string, focus = false): void => {
    ui.part.set(id);
    if (focus) requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-part="${id}"]`)?.focus({ preventScroll: true }));
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const at = nodes.findIndex((n) => n.id === entry);
    const node = nodes[at];
    if (!node) return;
    const to =
      e.key === 'ArrowDown'
        ? nodes[at + 1]
        : e.key === 'ArrowUp'
          ? nodes[at - 1]
          : e.key === 'ArrowLeft'
            ? nodes.find((n) => n.id === node.in)
            : e.key === 'ArrowRight'
              ? nodes.find((n) => n.in === node.id)
              : e.key === 'Home'
                ? nodes[0]
                : e.key === 'End'
                  ? nodes.at(-1)
                  : undefined;
    if (to) pick(to.id, true);
    else if (e.key === 'Delete') {
      if (selected === node.id) void deletePart({ host, ui, edits }, node, familySize(nodes, node));
    } else if (e.key === 'Escape') ui.part.set(undefined);
    else if (!/^Arrow|^Home$|^End$/.test(e.key)) return;
    e.preventDefault();
  };
  return (
    <div class="map-view" ref={box} onScroll={look}>
      <div class="map-ground" style={{ width: `${map.w * zoom}px`, height: `${map.h * zoom}px` }}>
        <div
          class="map-scale"
          role="tree"
          aria-label="Chapters, quests and endings"
          data-parts={nodes.length}
          onKeyDown={onKey}
          style={{ width: `${map.w}px`, height: `${map.h}px`, transform: `scale(${zoom})` }}
        >
          {frames('act')}
          <svg class="map-arrows" width={map.w} height={map.h} aria-hidden="true">
            <defs>
              <marker id="map-tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto">
                <path d="M0 0 8 4 0 8z" />
              </marker>
            </defs>
            {arrows.map((a) => (
              <path key={`${a.from} ${a.to}`} class={a.from === selected || a.to === selected ? 'on' : ''} d={a.path} marker-end="url(#map-tip)" />
            ))}
          </svg>
          {frames('card')}
          {shown.map((b) => (
            <Part
              key={b.node.id}
              box={b}
              note={b.shape === 'line' ? undefined : b.shape === 'act' ? undefined : noteOf(b.node, nodes, host.project, wide)}
              level={levelOf(nodes, b.node)}
              chosen={b.node.id === selected}
              entry={b.node.id === entry}
              lacks={lacking.has(b.node.id)}
              state={states.get(b.node.id)}
              onPick={() => {
                pick(b.node.id);
                onDetails();
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function levelOf(nodes: readonly ProgressNode[], node: ProgressNode): number {
  let level = 1;
  for (let up = node.in; up !== undefined && level < 32; level++) up = nodes.find((n) => n.id === up)?.in;
  return level;
}

const placed = (b: Box, h: number): { left: string; top: string; width: string; height: string } => ({
  left: `${b.x}px`,
  top: `${b.y}px`,
  width: `${b.w}px`,
  height: `${h}px`,
});

const Frame = ({ box, chosen }: { box: Box; chosen: boolean }) => (
  <div class={`map-frame ${box.shape} ${box.node.kind}${chosen ? ' chosen' : ''}`} style={placed(box, box.whole)} />
);

interface PartProps {
  box: Box;
  note: string | undefined;
  level: number;
  chosen: boolean;
  entry: boolean;
  lacks: boolean;
  state: ProgressState | undefined;
  onPick(): void;
}

function Part({ box: b, note, level, chosen, entry, lacks, state, onPick }: PartProps) {
  const { node } = b;
  const Kind = state === 'done' ? IconCheck : ICON[node.kind];
  return (
    <button
      type="button"
      role="treeitem"
      aria-level={level}
      aria-selected={chosen}
      tabIndex={entry ? 0 : -1}
      class={`map-part ${b.shape}${chosen ? ' chosen' : ''}${state === undefined ? '' : ` is-${state}`}`}
      data-part={node.id}
      style={{ ...placed(b, b.h), ...(b.shape === 'line' ? { paddingLeft: `${12 + b.depth * 14}px` } : {}) }}
      onClick={onPick}
    >
      <Kind />
      <span class="map-name">
        <span class="name">{titleOf(node)}</span>
        {note === undefined ? <span class="sr-only">, {KIND_WORD[node.kind].toLowerCase()}</span> : <span class="note">{note}</span>}
      </span>
      {node.optional ? <span class="note">optional</span> : null}
      {state === undefined ? null : <span class="note state">{stateWord(node, state)}</span>}
      {lacks ? (
        <span class="lacks" role="img" aria-label="Something is missing">
          <IconWarn />
        </span>
      ) : null}
    </button>
  );
}

export { StoryPart } from './story-part.tsx';
