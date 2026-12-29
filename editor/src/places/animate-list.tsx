/** What Animate works on: the characters and things of the scene that move, and the sheets with their clips. */

import type { Limb } from '@retro32/commands';
import { Thumb } from '../assets.tsx';
import { bodyOf, boneOf, moverOf } from '../character-model.ts';
import type { EditorHost } from '../host.ts';
import { IconCamera, IconPerson, IconPlus } from '../icons.tsx';
import { type AssetView, assetsOf, type SceneView, sceneOf } from '../project-view.ts';
import { type EditorUi, filmsIn } from '../ui-state.ts';
import { useSelected, useStore } from '../use-store.ts';

/** The characters of a scene, and the other things in 3D that have movements. */
export function moversOf({ project }: EditorHost, scene: SceneView | undefined): { id: number; name: string; clips: number }[] {
  if (!scene) return [];
  // Only these can have movements; the rest of a large scene is not looked at.
  const ids = new Set<number>();
  for (const e of scene.entities) if (e.components.AnimationPlayer || e.components.Bone) ids.add(moverOf(scene, e.id) ?? e.id);
  return scene.entities.flatMap((e) => {
    const body = ids.has(e.id) && e.components.Transform3D ? bodyOf(scene, e.id, project) : undefined;
    return body ? [{ id: e.id, name: e.name, clips: Object.keys(body.clips).length }] : [];
  });
}

const sheetsOf = (host: EditorHost): AssetView[] => assetsOf(host.project, 'atlas').filter((a) => a.font === undefined);
const count = (n: number, one: string): string => (n === 0 ? `no ${one}s yet` : `${n} ${one}${n === 1 ? '' : 's'}`);

/** Opens the first thing that there is, for whoever comes here with nothing open. */
export function openFirstMove(host: EditorHost, ui: EditorUi): void {
  if (ui.sheet.get() !== undefined || ui.posing.get() || ui.film.get()) return;
  const mover = moversOf(host, sceneOf(host.project, ui.scene))[0];
  const sheet = sheetsOf(host)[0];
  if (mover) ui.pose(mover.id);
  else if (sheet) ui.openSheet(sheet.id);
}

/** The joints of the figure that is animated, by name: the way to them without pointing into the picture. */
function Joints({ host, ui, scene, who, chosen }: { host: EditorHost; ui: EditorUi; scene: SceneView; who: number; chosen: number | undefined }) {
  const body = bodyOf(scene, who, host.project);
  if (!body || body.bones.length === 0) return null;
  const at = chosen === undefined ? undefined : boneOf(scene, who, chosen);
  // Every joint is followed by those that hang from it.
  const inOrder = (under: number): Limb[] => body.bones.filter((b) => b.parent === under).flatMap((b) => [b, ...inOrder(b.id)]);
  return (
    <>
      <h3 class="group-title">Joints of {body.name}</h3>
      <ul class="script-list joints" aria-label={`Joints of ${body.name}`}>
        {inOrder(who).map((b) => (
          <li key={b.id} class={b.id === at ? 'selected' : ''}>
            <button
              type="button"
              class="script-open"
              aria-current={b.id === at ? 'true' : undefined}
              style={{ paddingInlineStart: `${8 + Math.min(b.depth - 1, 6) * 12}px` }}
              onClick={() => ui.select(b.id)}
            >
              <span class="name">{b.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function AnimateList({ host, ui }: { host: EditorHost; ui: EditorUi }) {
  useSelected(host.state, (s) => s.revision);
  const { scene: sceneId, entity } = useStore(ui.selection);
  const sheet = useStore(ui.sheet);
  const who = useSelected(ui.posing, (p) => p?.entity);
  const scene = sceneOf(host.project, sceneId);
  const movers = moversOf(host, scene);
  const sheets = sheetsOf(host);
  const films = filmsIn(host.project);
  const film = useSelected(ui.film, (f) => f?.id);
  return (
    <div class="panel-body tree-panel">
      {movers.length > 0 ? (
        <>
          <h3 class="group-title">In {scene?.name}</h3>
          <ul class="script-list" aria-label="Characters and things that move">
            {movers.map((m) => (
              <li key={m.id} class={m.id === who ? 'selected' : ''}>
                <button
                  type="button"
                  class="script-open"
                  aria-current={m.id === who ? 'true' : undefined}
                  onClick={() => (m.id === who ? ui.select(m.id) : ui.pose(m.id))}
                >
                  <IconPerson />
                  <span class="name">{m.name}</span>
                  <span class="note">{count(m.clips, 'movement')}</span>
                </button>
              </li>
            ))}
          </ul>
          {scene && who !== undefined ? <Joints host={host} ui={ui} scene={scene} who={who} chosen={entity} /> : null}
        </>
      ) : null}
      <h3 class="group-title">Cinematics</h3>
      {films.length === 0 ? <p class="muted">A scene that plays by itself: an opening, a door that opens, the end. The camera is yours in it.</p> : null}
      <ul class="script-list" aria-label="Cinematics">
        {films.map((c) => (
          <li key={c.id} class={c.id === film ? 'selected' : ''}>
            <button type="button" class="script-open" aria-current={c.id === film ? 'true' : undefined} onClick={() => ui.openFilm(c.id)}>
              <IconCamera />
              <span class="name">{c.name ?? c.id}</span>
              <span class="note">{`${Math.round(c.seconds * 10) / 10} s`}</span>
            </button>
          </li>
        ))}
      </ul>
      <div class="toolbar">
        <button type="button" onClick={() => ui.asking.set('cinematic')}>
          <IconPlus /> New cinematic
        </button>
      </div>
      <h3 class="group-title">Sheets</h3>
      {sheets.length === 0 ? (
        <p class="muted">A sheet is a picture with the frames of a movement side by side. Add one to cut it and to make clips of it.</p>
      ) : null}
      <ul class="script-list" aria-label="Sheets">
        {sheets.map((a) => (
          <li key={a.id} class={a.id === sheet ? 'selected' : ''}>
            <button type="button" class="script-open" aria-current={a.id === sheet ? 'true' : undefined} onClick={() => ui.openSheet(a.id)}>
              <Thumb asset={a} side={24} host={host} />
              <span class="name">{a.id}</span>
              <span class="note">{count(Object.keys(a.clips ?? {}).length, 'clip')}</span>
            </button>
          </li>
        ))}
      </ul>
      <div class="toolbar">
        <button type="button" onClick={() => ui.asking.set('asset')}>
          <IconPlus /> Add a sheet
        </button>
      </div>
    </div>
  );
}
