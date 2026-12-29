/** `retro32 publish`: plays the project's game, says what it found, and writes the files that somebody gives away. The editor's Publish window does the same. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { JsonObject, RuntimeController } from '@retro32/commands';
import type { PageParts } from '@retro32/player/pack';
import { coverOf, type Draft, type Publish, type Published, playsOf, publish, SHOP_COVER } from '@retro32/player/publish';
import type { PackPicture } from '@retro32/player/small-pictures';
import { coverChoices, type Finding, judge, type Play, type Played } from '@retro32/player/try-out';
import { cutTo, decodePng, encodePng, type ProjectFile, pictureOnly, pictureSize } from '@retro32/runtime';
import { writeZip } from '../../../editor/src/zip.ts';
import { presentLayout } from '../../../renderer/src/shared/layout.ts';
import type { Host } from './host.ts';
import { type PictureChrome, pictureChrome } from './picture-chrome.ts';

const PLAYER_DIR = fileURLToPath(new URL('../../../dist/player', import.meta.url));

/** The page of a published game, as the build has made it. */
export function pageParts(dir = PLAYER_DIR): PageParts {
  if (!existsSync(`${dir}/player.js`)) throw new Error(`${dir} is missing; run \`pnpm build\` first`);
  const text = (name: string): string => readFileSync(`${dir}/${name}`, 'utf8');
  return {
    script: text('player.js'),
    style: text('player.css'),
    worker: text('worker.js'),
    jolt: text('jolt.js'),
    effekseer: text('effekseer.js'),
    core: new Uint8Array(readFileSync(`${dir}/core.wasm`)),
    licences: text('LICENSES.txt'),
  };
}

type Prepared = Awaited<ReturnType<RuntimeController['prepare']>>;

/** One play in a new game of the sandboxed runner. */
async function playOne(host: Host, prepared: Prepared, { name, save, holds, marks }: Play): Promise<Played> {
  const project = prepared.project as unknown as ProjectFile;
  const [width, height] = pictureSize(project);
  const { displayAspect = [4, 3], scaling } = project.settings.render2d ?? {};
  const played: Played = { name, steps: 0, marks: [] };
  let run: Awaited<ReturnType<RuntimeController['launch']>> | undefined;
  try {
    run = await host.runtime.launch(prepared, host.doc.revision, {
      runner: 'sandbox',
      ...(save === undefined ? {} : { save: JSON.parse(save) as JsonObject }),
    });
    const rest = holds.map((h) => ({ ...h }));
    for (const mark of marks) {
      const segments: Play['holds'] = [];
      for (let left = mark - played.steps; left > 0 && rest[0]; ) {
        const steps = Math.min(left, rest[0].steps);
        segments.push({ ...rest[0], steps });
        left -= steps;
        rest[0].steps -= steps;
        if (rest[0].steps === 0) rest.shift();
      }
      if (segments.length > 0) {
        const out = await run.session.step(segments);
        played.steps = out.tick;
        if (out.failure) {
          const { message, script, line } = out.failure.diagnostic;
          played.failure = { message, script, line };
        }
        if (out.failure || !out.complete) break;
      }
      const shot = decodePng((await run.session.screenshot()).png);
      const at = presentLayout(shot.width, shot.height, width, height, displayAspect === 'square' ? [0, 0] : displayAspect, scaling === 'fit');
      played.marks.push({ step: mark, hash: await run.session.hash(), picture: pictureOnly(shot, at, [width, height]) });
    }
  } catch (e) {
    played.failure = { message: e instanceof Error ? e.message : String(e) };
  } finally {
    await run?.session.close().catch(() => undefined);
  }
  return played;
}

/** The page with what watches it in front of it. */
export function measuring(parts: PageParts, dir = PLAYER_DIR): PageParts {
  const text = (name: string): string => readFileSync(`${dir}/${name}`, 'utf8');
  return { ...parts, script: `${text('measure.js')}\n${parts.script}`, style: `${parts.style}\n${text('measure.css')}` };
}

export interface PublishTo {
  zip?: string | undefined;
  page?: string | undefined;
  cover?: string | undefined;
  /** One page that measures itself while somebody plays. */
  measure?: string | undefined;
}

export interface PublishResult {
  findings: Finding[];
  written: { path: string; bytes: number }[];
  /** Which moment is on the title page. */
  cover: { play: string; step: number } | undefined;
}

/** Publishes the project that is open in `host`. With a finding that stops it, nothing is written unless `anyway`. */
export async function publishTo(host: Host, to: PublishTo, anyway = false, exactPictures = false): Promise<PublishResult> {
  const { project, files } = host.doc;
  const parts = pageParts();
  const prepared = await host.runtime.prepare(project, files);
  const draft: Draft = { project, files, scripts: prepared.scripts };
  const played: Played[] = [];
  for (const play of playsOf(draft)) played.push(await playOne(host, prepared, play));
  const hz = (project as unknown as ProjectFile).settings.simulation.fixedStepHz;
  const { cover: wanted, ...about } = (project as { publish?: Publish }).publish as Publish;
  const cover = coverOf(coverChoices(played), wanted);
  // Chrome packs the pictures. It starts with the first one that is to be packed.
  let chrome: Promise<PictureChrome> | undefined;
  const pack: PackPicture | undefined = exactPictures
    ? undefined
    : async (picture) => {
        chrome ??= pictureChrome();
        return (await chrome).pack(picture);
      };
  const make = async (what: typeof about, page: PageParts) => publish(draft, what, cover?.picture, page, pack);
  let made: Published;
  let measured: Published | undefined;
  try {
    made = await make(about, parts);
    if (to.measure) measured = await make({ ...about, key: `${about.key.slice(0, 24)}measure` }, measuring(parts));
  } finally {
    await (await chrome?.catch(() => undefined))?.close();
  }
  const findings = [...judge(played, hz), ...made.findings];
  const written: PublishResult['written'] = [];
  const write = (path: string, bytes: Uint8Array): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    written.push({ path, bytes: bytes.length });
  };
  if (anyway || !findings.some((f) => f.level === 'stop')) {
    if (to.zip) write(to.zip, await writeZip([...made.files].map(([path, bytes]) => ({ path, bytes }))));
    if (to.page) write(to.page, new TextEncoder().encode(made.page));
    if (to.measure && measured) write(to.measure, new TextEncoder().encode(measured.page));
    if (to.cover && cover) write(to.cover, encodePng(cutTo(cover.picture, ...SHOP_COVER)));
  }
  return { findings, written, cover: cover && { play: cover.play, step: cover.step } };
}
