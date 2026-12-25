/**
 * What an edit costs in a large project: 60 scenes with 200 things each and 50 dialogues (`giant.ts`). Every row has a budget, and the check
 * fails when the median of its runs is over it. The numbers are for Node on the machine that runs this; the editor in a browser is measured by
 * `editor-check.ts`.
 *
 * `pnpm scale` runs it. It wants the machine for itself: other work at the same time makes the numbers larger, never smaller. A row that is over
 * its budget is therefore measured again, and only fails when it is over every time.
 */
import { fileURLToPath } from 'node:url';
import type { JsonObject } from '@retro32/commands';
import { DOCUMENT_LIMITS, formatProject, makeSession } from '@retro32/commands';
import { GameCore } from '@retro32/runtime';
import { gameFrame, visualsOf, worldTransforms } from '../../../editor/src/geometry2d.ts';
import { sceneOf } from '../../../editor/src/project-view.ts';
import { projectForView } from '../../../editor/src/view-project.ts';
import { createHost } from '../headless/host.ts';
import { readWasm, SHIPPED_WASM } from '../script-runner.ts';
import { giant } from './giant.ts';

/** One edit may take the time of one picture on a screen of 60 pictures a second, one picture of a drag half of it. */
const EDIT_MS = 16;
const DRAG_MS = 8;
const TRIES = 3;

interface Row {
  name: string;
  budget: number;
  runs: number;
  run: (i: number) => unknown;
}

const median = (times: number[]): number => [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)] as number;

async function measure(row: Row): Promise<{ median: number; max: number }> {
  let best = { median: Number.POSITIVE_INFINITY, max: 0 };
  for (let attempt = 0; attempt < TRIES && best.median > row.budget; attempt++) {
    const times: number[] = [];
    for (let i = 0; i < row.runs; i++) {
      const start = performance.now();
      await row.run(attempt * row.runs + i);
      times.push(performance.now() - start);
    }
    const now = { median: median(times), max: Math.max(...times) };
    if (now.median < best.median) best = now;
  }
  return best;
}

export async function checkScale(log: (line: string) => void): Promise<boolean> {
  const project = giant();
  const host = createHost({ rate: { perSecond: 1e9, burst: 1e9 } });
  const me = makeSession('scale', ['read', 'edit', 'run'], { owner: true });
  const core = await GameCore.fromBytes(readWasm(SHIPPED_WASM));
  try {
    const start = performance.now();
    const { issues } = host.doc.load(project, new Map(), { method: 'scale', summary: 'open' });
    const opened = performance.now() - start;
    if (issues.length > 0) throw new Error(`the large project is not valid: ${issues[0]}`);
    const bytes = Buffer.byteLength(formatProject(host.doc.project as JsonObject, undefined));
    log(
      `project: ${(bytes / 1e6).toFixed(1)} MB as one file (a project may have ${(DOCUMENT_LIMITS.projectBytes / 1e6).toFixed(1)} MB), opened in ${opened.toFixed(0)} ms`,
    );
    core.load(JSON.stringify(project));

    const command = (name: string, method: string, params: (i: number) => JsonObject): Row => ({
      name,
      budget: EDIT_MS,
      runs: 40,
      run: (i) => host.dispatcher.execute(method, params(i), me),
    });
    const drag = (i: number): void => {
      const shown = 'scene-3';
      const now = host.doc.project;
      const scene = sceneOf(now, shown);
      if (!scene) throw new Error('the scene is gone');
      const view = projectForView(now, { scene: shown, entity: 25, component: 'Transform2D', value: { position: [i, 2 * i] } }, shown);
      core.load(JSON.stringify(view));
      core.packet(1).slice();
      const world = worldTransforms(scene);
      visualsOf(now, scene, world, gameFrame(now, scene, world));
    };
    const rows: Row[] = [
      command('move a thing', 'component.set', (i) => ({ scene: `scene-${i % 60}`, entity: 20 + (i % 100), name: 'Transform2D', value: { position: [i, i] } })),
      command('put a new thing in', 'entity.create', (i) => ({ scene: `scene-${i % 60}`, name: 'New', components: { Transform2D: {} } })),
      command('write a dialogue', 'dialogue.write', (i) => ({ id: `talk-${i % 50}`, text: `== start\nMia: Hello, this is the text number ${i}.\n` })),
      command('move a key of a cinematic', 'cinematic.setTrack', (i) => ({
        id: `film-${i % 20}`,
        track: { id: 'move-6', type: 'move', entity: 6, keys: [{ time: i % 50, position: [i, i] }] },
      })),
      command('change a sheet that everybody shows', 'asset.update', (i) => ({ id: 'items', grid: { cell: [32, 32], columns: 4, frames: 4 - (i % 2) } })),
      command('undo', 'history.undo', () => ({})),
      { name: 'one picture of a drag', budget: DRAG_MS, runs: 40, run: drag },
    ];
    let good = true;
    for (const row of rows) {
      const t = await measure(row);
      const ok = t.median <= row.budget;
      good &&= ok;
      log(`${ok ? 'ok  ' : 'FAIL'} ${row.name}: median ${t.median.toFixed(1)} ms, longest ${t.max.toFixed(1)} ms (budget ${row.budget} ms)`);
    }
    return good;
  } finally {
    await host.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url) && !(await checkScale((line) => console.log(line)))) process.exitCode = 1;
