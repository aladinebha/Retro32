/**
 * How the scene view shows a dialogue. In the engine the parts of a `DialoguePlayer` are hidden until something is said, and the scene
 * view plays nothing; so here they get what is seen when the first line of the dialogue is said. The choices, and a place where nobody
 * stands then, are shown while one of them is selected: they can be moved, and are not in the way otherwise.
 */
import { type RObject, storyOf } from '@retro32/commands';
import type { StoryStep } from '@retro32/protocol/story';
import { frameRect, type Sheet } from '@retro32/runtime';
import { localOf, pictureSize } from './geometry2d.ts';
import { type AssetView, assetsOf, type EntityView, type SceneView } from './project-view.ts';

type Components = { [name: string]: unknown };
interface Who {
  who: string;
  face?: string | undefined;
}
interface Still {
  background?: { atlas: string; clip?: string | undefined } | undefined;
  /** Who stands left, in the middle and right. */
  stage: (Who | undefined)[];
  line: { who?: string | undefined; face?: string | undefined; text: string };
  choices: string[];
}

const PLACES = ['Left', 'Middle', 'Right'];
const SIDES: readonly string[] = ['left', 'middle', 'right'];
const SAMPLE = 'What is said stands here.';
const obj = (v: unknown): Components => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Components) : {});

/** What a step changes about the place and the people. */
function setStage(still: Pick<Still, 'stage' | 'background'>, s: StoryStep): void {
  if (s.type === 'background') still.background = s.atlas === undefined ? undefined : { atlas: s.atlas, clip: s.clip };
  else if (s.type === 'hide') still.stage = still.stage.map((w) => (s.who === undefined || w?.who === s.who ? undefined : w));
  else if (s.type === 'show') {
    const old = still.stage.findIndex((w) => w?.who === s.who);
    const free = [1, 0, 2].find((i) => still.stage[i] === undefined) ?? 1;
    const at = s.at === undefined ? (old >= 0 ? old : free) : SIDES.indexOf(s.at);
    const was = still.stage[old];
    if (old >= 0) still.stage[old] = undefined;
    still.stage[at] = { who: s.who, face: s.face ?? was?.face };
  } else if (s.type === 'say' && s.face !== undefined) for (const w of still.stage) if (w && w.who === s.who) w.face = s.face;
}

/**
 * What makes a passage begin as if the text above it had been played: the place, the people, and what was remembered. What stands under
 * choices and conditions is left out, because nobody knows what the player would have picked.
 */
export function stageBefore(project: RObject, dialogue: string, passage: string): StoryStep[] {
  const passages = storyOf(project).dialogues?.find((d) => d.id === dialogue)?.passages ?? [];
  const still: Pick<Still, 'stage' | 'background'> = { stage: [undefined, undefined, undefined] };
  const remembered: StoryStep[] = [];
  for (const s of passages
    .slice(
      0,
      Math.max(
        0,
        passages.findIndex((p) => p.id === passage),
      ),
    )
    .flatMap((p) => p.steps)) {
    setStage(still, s);
    if (s.type === 'set' || s.type === 'add') remembered.push(s);
  }
  const place: StoryStep[] = still.background
    ? [{ type: 'background', atlas: still.background.atlas, ...(still.background.clip ? { clip: still.background.clip } : {}) }]
    : [];
  const people = still.stage.flatMap((w, i): StoryStep[] =>
    w ? [{ type: 'show', who: w.who, ...(w.face === undefined ? {} : { face: w.face }), at: SIDES[i] as 'left' }] : [],
  );
  return [...remembered, ...place, ...people];
}

/** What is seen when the first line is said. */
export function stillOf(project: RObject, dialogue: string | undefined, passage?: string): Still {
  const { dialogues = [] } = storyOf(project);
  const passages = (dialogues.find((d) => d.id === dialogue) ?? dialogues[0])?.passages ?? [];
  const steps = (passages.find((p) => p.id === passage) ?? passages[0])?.steps ?? [];
  const still: Still = { stage: [undefined, undefined, undefined], line: { text: SAMPLE }, choices: [] };
  const choose = passages.flatMap((p) => p.steps).find((s) => s.type === 'choose');
  if (choose?.type === 'choose') still.choices = choose.choices.map((c) => c.text);
  const say = steps.find((s) => s.type === 'say');
  if (say?.type === 'say') still.line = { who: say.who, face: say.face, text: say.text };
  for (const s of say ? steps.slice(0, steps.indexOf(say) + 1) : steps) setStage(still, s);
  return still;
}

const seen = (components: Components, visible: boolean): Components => {
  const out = { ...components };
  for (const name of ['SpriteRenderer', 'Text2D', 'Tilemap2D']) if (out[name] !== undefined) out[name] = { ...obj(out[name]), visible };
  return out;
};
const words = (components: Components, text: string, more: Components = {}): Components => {
  const out = seen(components, true);
  if (out.Text2D !== undefined) out.Text2D = { ...obj(out.Text2D), text, ...more };
  return out;
};
const clipFrame = (sheet: Sheet | undefined, clip: string | undefined): number => (clip === undefined ? undefined : sheet?.clips?.[clip]?.frames[0]) ?? 0;

/** A scene as it is drawn and picked in: the same one when nothing in it shows dialogues. */
export function stillScene(project: RObject, scene: SceneView, selected?: number): SceneView {
  const players = new Map(scene.entities.flatMap((e) => (e.components.DialoguePlayer === undefined ? [] : [[e.id, e] as const])));
  if (players.size === 0) return scene;
  const { characters = [] } = storyOf(project);
  const sheets = new Map<string | undefined, AssetView>(assetsOf(project, 'atlas').map((a) => [a.id, a]));
  const chosen = scene.entities.find((e) => e.id === selected);
  const portrait = (components: Components, w: Who | undefined): Components => {
    const sheet = sheets.get(characters.find((c) => c.id === w?.who)?.atlas);
    if (!w || !sheet) return seen(components, false);
    const usual = sheet.clips?.normal ? 'normal' : Object.keys(sheet.clips ?? {})[0];
    const face = w.face !== undefined && sheet.clips?.[w.face] ? w.face : usual;
    return { ...seen(components, true), SpriteRenderer: { ...obj(components.SpriteRenderer), visible: true, atlas: sheet.id, frame: clipFrame(sheet, face) } };
  };
  const somebody = characters.find((c) => c.atlas !== undefined);
  const stills = new Map<number, Still>();
  const still = (player: EntityView): Still => {
    const { dialogue, passage } = obj(player.components.DialoguePlayer) as { dialogue?: string; passage?: string };
    const s = stills.get(player.id) ?? stillOf(project, dialogue, passage);
    stills.set(player.id, s);
    return s;
  };

  const part = (e: EntityView, player: EntityView): Components => {
    const s = still(player);
    const { components } = e;
    const who = characters.find((c) => c.id === s.line.who);
    const place = PLACES.indexOf(e.name);
    if (place >= 0) return portrait(components, s.stage[place] ?? (e === chosen && somebody ? { who: somebody.id } : undefined));
    if (e.name === 'Line') return words(components, s.line.text, { speed: 0 });
    if (e.name === 'Name') return who ? words(components, who.name, who.color === undefined ? {} : { tint: who.color }) : seen(components, false);
    if (e.name === 'Face') return portrait(components, s.line.who === undefined ? undefined : { who: s.line.who, face: s.line.face });
    if (e.name === 'Background') return background(project, components, player, sheets.get(s.background?.atlas), s.background?.clip);
    const choice = /^Choice ([1-6])$/.exec(e.name);
    if (choice)
      return chosen?.parent === player.id && /^Choice [1-6]$/.test(chosen.name)
        ? words(components, s.choices[Number(choice[1]) - 1] ?? e.name)
        : seen(components, false);
    return components;
  };
  return {
    ...scene,
    entities: scene.entities.map((e) => {
      const player = e.parent === undefined ? undefined : players.get(e.parent);
      if (player) return { ...e, components: part(e, player) };
      if (!players.has(e.id)) return e;
      const { DialoguePlayer: _, ...components } = e.components;
      return { ...e, components };
    }),
  };
}

/** A background is as large as it must be to fill the picture, as in the engine: from the middle of the screen, as the player above it sees that. */
function background(project: RObject, components: Components, player: EntityView, sheet: AssetView | undefined, clip: string | undefined): Components {
  if (!sheet) return seen(components, false);
  const sprite = obj(components.SpriteRenderer);
  const frame = clipFrame(sheet, clip);
  const shown = { ...sprite, visible: true, atlas: sheet.id, frame };
  if (sprite.space !== 'screen') return { ...components, SpriteRenderer: shown };
  const [, , w, h] = frameRect(sheet, frame);
  const [width, height] = pictureSize(project);
  const above = localOf(player.components) ?? { x: 0, y: 0, sx: 1, sy: 1 };
  const scale = Math.max(width / Math.max(1, w), height / Math.max(1, h));
  const [sx, sy] = [above.sx || 1, above.sy || 1];
  return {
    ...components,
    SpriteRenderer: { ...shown, pivot: [w / 2, h / 2] },
    Transform2D: { position: [(width / 2 - above.x) / sx, (height / 2 - above.y) / sy], scale: [scale / sx, scale / sy] },
  };
}
