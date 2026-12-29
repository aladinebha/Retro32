/**
 * Publishing: the engine plays the game by itself, says what it found, and the person chooses a picture and takes the files. Nothing is sent anywhere: what
 * comes out is a file that the browser saves, and the person decides whether it goes to somebody.
 */
import { artFilesOf, artProblems } from '@retro32/commands';
import type { PageParts } from '@retro32/player/pack';
import { coverOf, type Draft, type Published, type Publish as PublishText, playsOf, publish, SHOP_COVER } from '@retro32/player/publish';
import { packInBrowser } from '@retro32/player/small-pictures';
import { type CoverChoice, coverChoices, type Finding, judge } from '@retro32/player/try-out';
import { inLanguage } from '@retro32/protocol/texts';
import { cutTo, encodePng, type ImageData8 } from '@retro32/runtime';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { scriptCompiler } from './compile-client.ts';
import { useEscape, useModal } from './dialogs.tsx';
import { saveAs } from './download.ts';
import type { Edits } from './edit.ts';
import { EXAMPLE_INFO } from './examples.ts';
import { formatBytes } from './format.ts';
import type { EditorHost } from './host.ts';
import { DomFramePort } from './play-frame.ts';
import { scriptSources } from './play-model.ts';
import { slugFor } from './script-model.ts';
import { messageOf, toast } from './toasts.ts';
import { tryGame } from './try-game.ts';
import { writeZip } from './zip.ts';

/** How many pictures there are to choose from. */
const CHOICES = 8;
const GAME = 'edit-to-publish';

interface Tried {
  draft: Draft;
  findings: Finding[];
  covers: CoverChoice[];
  parts: PageParts;
}

let parts: Promise<PageParts> | undefined;
/** The page of a published game, which is beside the editor (`tools/src/build-editor.ts`). */
function pageParts(): Promise<PageParts> {
  const get = async (path: string): Promise<Response> => {
    const res = await fetch(new URL(path, document.baseURI));
    if (!res.ok) throw new Error(`${path} could not be read (${res.status})`);
    return res;
  };
  const text = async (name: string): Promise<string> => (await get(`player/${name}`)).text();
  parts ??= Promise.all([
    text('player.js'),
    text('player.css'),
    text('worker.js'),
    text('jolt.js'),
    text('effekseer.js'),
    text('LICENSES.txt'),
    get('retro32_ffi.wasm').then((r) => r.arrayBuffer()),
  ]).then(([script, style, worker, jolt, effekseer, licences, core]) => ({ script, style, worker, jolt, effekseer, licences, core: new Uint8Array(core) }));
  parts.catch(() => {
    parts = undefined;
  });
  return parts;
}

const plural = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;

/** What the game has now, compiled. Rejects with a sentence when there is no game to play. */
async function draftOf(host: EditorHost): Promise<Draft> {
  const { project, files } = host;
  const { sources, problems } = scriptSources(project, files);
  const wrong = [...problems, ...artProblems(project, files)];
  if (wrong.length > 0) throw new Error(wrong.join(' '));
  const { scripts, diagnostics } = sources.length > 0 ? await scriptCompiler().compile(sources) : { scripts: [], diagnostics: [] };
  const [first] = diagnostics;
  if (first)
    throw new Error(
      `There ${diagnostics.length === 1 ? 'is' : 'are'} ${plural(diagnostics.length, 'mistake')} in the scripts. The first is in ${first.file}, line ${first.line}: ${first.message}`,
    );
  return { project, files, scripts: scripts.map(({ id, code, map }) => ({ id, code, ...(map ? { map } : {}) })) };
}

const aboutOf = (project: Draft['project']): PublishText => (project as { publish?: PublishText }).publish ?? { key: '' };

/** A picture of the game as an address that an `img` can show. */
function usePictures(covers: readonly CoverChoice[]): string[] {
  const list = useMemo(
    () => covers.map((c) => URL.createObjectURL(new Blob([encodePng(c.picture) as Uint8Array<ArrayBuffer>], { type: 'image/png' }))),
    [covers],
  );
  useEffect(
    () => () => {
      for (const url of list) URL.revokeObjectURL(url);
    },
    [list],
  );
  return list;
}

const NONE: readonly CoverChoice[] = [];
const whenOf = ({ play, step }: CoverChoice, hz: number): string =>
  `${play === 'idle' ? 'Nobody touches anything' : play === 'random' ? 'Pressed by chance' : `Recorded game "${play}"`}, after ${(step / hz).toFixed(step < 10 * hz ? 1 : 0)} seconds`;

export function PublishWindow({ host, edits, onClose }: { host: EditorHost; edits: Edits; onClose(): void }) {
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useModal(box, cancel);
  useEscape(onClose);
  const [tried, setTried] = useState<Tried | undefined>(undefined);
  const [failed, setFailed] = useState<string | undefined>(undefined);
  const [progress, setProgress] = useState<[done: number, of: number]>([0, 0]);
  const [round, setRound] = useState(0);
  const said = aboutOf(host.project);
  const [by, setBy] = useState(said.by ?? '');
  const [about, setAbout] = useState(said.about ?? '');
  const [chosen, setChosen] = useState<CoverChoice | undefined>(undefined);
  const [exact, setExact] = useState(false);
  const [busy, setBusy] = useState(false);
  const pictures = usePictures(tried?.covers ?? NONE);
  const name = String(host.project.name ?? 'Game');
  const hz = Number((host.project.settings as { simulation?: { fixedStepHz?: number } }).simulation?.fixedStepHz ?? 60);

  useEffect(() => {
    const over = new AbortController();
    const port = new DomFramePort();
    stage.current?.append(port.element);
    setProgress([0, 0]);
    void (async () => {
      const [draft, page] = await Promise.all([draftOf(host), pageParts()]);
      if (over.signal.aborted) return;
      const plays = playsOf(draft);
      setProgress([0, plays.length]);
      const played = await tryGame(
        { port, signal: over.signal, onProgress: (n) => setProgress([n, plays.length]) },
        {
          type: 'putGame',
          game: GAME,
          project: JSON.stringify(inLanguage(draft.project)),
          scripts: [...draft.scripts],
          pictures: artFilesOf(draft.project).flatMap((source) => {
            const data = draft.files.get(source);
            return data instanceof Uint8Array ? [{ source, data }] : [];
          }),
        },
        plays,
      );
      const covers = coverChoices(played);
      const wanted = aboutOf(draft.project).cover;
      const cover = coverOf(covers, wanted);
      const made = await publish(draft, aboutOf(draft.project), cover?.picture, page, packInBrowser);
      if (over.signal.aborted) return;
      const findings = [...judge(played, hz), ...made.findings];
      if (EXAMPLE_INFO.some((e) => e.title === name))
        findings.push({ code: 'NAME', level: 'look', text: `The game still has the name of the game that it was made from, "${name}".` });
      setTried({ draft, findings, covers: cover ? [cover, ...covers.filter((c) => c !== cover)].slice(0, CHOICES) : [], parts: page });
      setChosen(cover);
    })().catch((e) => {
      if (!over.signal.aborted) setFailed(messageOf(e));
    });
    return () => {
      over.abort();
      port.dispose();
    };
  }, [host, round]);

  /** Keeps what was written, makes the files and hands one to the browser. */
  const take = async (
    what: (made: Published, cover: ImageData8 | undefined, slug: string) => Promise<{ file: string; bytes: Uint8Array; type: string }>,
  ): Promise<void> => {
    if (!tried || busy) return;
    setBusy(true);
    try {
      const cover = chosen && { play: chosen.play, step: chosen.step };
      const text = { by: by.trim(), about: about.trim() };
      const before = aboutOf(host.project);
      if (
        !before.key ||
        (before.by ?? '') !== text.by ||
        (before.about ?? '') !== text.about ||
        (cover && (before.cover?.play !== cover.play || before.cover.step !== cover.step))
      )
        if (!(await edits.updateProject({ publish: { ...text, ...(cover ? { cover } : {}) } }))) return;
      const made = await publish(tried.draft, aboutOf(host.project), chosen?.picture, tried.parts, exact ? undefined : packInBrowser);
      const { file, bytes, type } = await what(made, chosen?.picture, slugFor(name, 'game'));
      saveAs(file, bytes, type);
      toast('info', `${file} (${formatBytes(bytes.length)}) was handed to your browser to save.`);
    } catch (e) {
      toast('error', messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const zip = (): Promise<void> =>
    take(async (made, _, slug) => ({
      file: `${slug}-web.zip`,
      bytes: await writeZip([...made.files].map(([path, bytes]) => ({ path, bytes }))),
      type: 'application/zip',
    }));
  const page = (): Promise<void> => take(async (made, _, slug) => ({ file: `${slug}.html`, bytes: new TextEncoder().encode(made.page), type: 'text/html' }));
  const picture = (): Promise<void> =>
    take(async (_, cover, slug) => {
      if (!cover) throw new Error('There is no picture of the game.');
      return { file: `${slug}-cover.png`, bytes: encodePng(cutTo(cover, ...SHOP_COVER)), type: 'image/png' };
    });

  const again = (): void => {
    // The frame needs its place on the screen before the game is played.
    setTried(undefined);
    setFailed(undefined);
    setRound(round + 1);
  };
  const show = (where: string): void => {
    const id = where.replace(/^script:/, '');
    const source = (host.project.assets as readonly { id: string; source: string }[] | undefined)?.find((a) => a.id === id)?.source;
    if (!source) return;
    onClose();
    void edits.openScript(source);
  };
  const broken = tried?.findings.some((f) => f.level === 'stop') ?? false;
  const [done, of] = progress;
  return (
    <div class="scrim">
      <div class="dialog publish" ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="publish-title">
        <h2 id="publish-title">Publish {name}</h2>
        {tried ? null : (
          <>
            <div class="publish-stage" ref={stage} hidden={failed !== undefined} inert />
            {failed === undefined ? (
              <output>
                The engine is playing your game by itself, to see whether something breaks.{' '}
                <span class="muted">{of > 0 ? `${Math.min(done + 1, of)} of ${of}` : 'Getting ready…'}</span>
              </output>
            ) : (
              <p class="finding stop" role="alert">
                {failed}
              </p>
            )}
          </>
        )}
        {tried ? (
          <>
            <ul class="findings" aria-label="What the engine found">
              {tried.findings.map((f) => (
                <li key={f.text} class={`finding ${f.level}`}>
                  <span>
                    <strong>{f.level === 'stop' ? 'Broken: ' : f.level === 'look' ? 'Have a look: ' : 'Good: '}</strong>
                    {f.text}
                  </span>
                  {f.where?.startsWith('script:') ? (
                    <button type="button" onClick={() => show(f.where as string)}>
                      Open the script
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            {tried.covers.length > 0 ? (
              <fieldset class="covers">
                <legend>The picture on the title page</legend>
                {tried.covers.map((c, i) => (
                  <label key={`${c.play} ${c.step}`} class={c === chosen ? 'on' : ''}>
                    <input type="radio" name="cover" checked={c === chosen} onChange={() => setChosen(c)} aria-label={whenOf(c, hz)} />
                    <img src={pictures[i]} alt="" title={whenOf(c, hz)} />
                  </label>
                ))}
              </fieldset>
            ) : null}
            <div class="publish-text">
              <label class="field">
                <span>Made by</span>
                <input type="text" maxLength={80} value={by} onInput={(e) => setBy(e.currentTarget.value)} />
              </label>
              <label class="field">
                <span>What the game is about, in a sentence or two</span>
                <textarea rows={2} maxLength={300} value={about} onInput={(e) => setAbout(e.currentTarget.value)} />
              </label>
            </div>
            <label class="switch">
              <input type="checkbox" role="switch" aria-checked={exact} checked={exact} onChange={(e) => setExact(e.currentTarget.checked)} />
              <span>Keep every pixel of the surfaces of models. The game becomes larger and takes longer to load.</span>
            </label>
            {broken ? <p class="finding stop">The game is broken for whoever plays it. You can take the files, but it is better to mend it first.</p> : null}
            <div class="publish-ways">
              <button type="button" class={broken ? '' : 'primary'} disabled={busy} onClick={() => void zip()}>
                ZIP for a website
              </button>
              <span class="muted">For itch.io and any other website. It has everything in it.</span>
              <button type="button" disabled={busy} onClick={() => void page()}>
                One file for a friend
              </button>
              <span class="muted">They open it with a double-click, on a computer.</span>
              {chosen ? (
                <>
                  <button type="button" disabled={busy} onClick={() => void picture()}>
                    The picture alone
                  </button>
                  <span class="muted">{SHOP_COVER.join(' × ')} pixels, as itch.io asks for it.</span>
                </>
              ) : null}
            </div>
            <details>
              <summary>How to put it on itch.io</summary>
              <ol>
                <li>Sign in at itch.io and choose "Upload new project".</li>
                <li>Under "Kind of project" choose HTML.</li>
                <li>Upload the ZIP file, and tick "This file will be played in the browser".</li>
                <li>Under "Embed options" choose "Click to launch in fullscreen", or a size such as 960 × 720. Tick "Mobile friendly".</li>
                <li>Upload the picture as the cover image, and save.</li>
              </ol>
            </details>
          </>
        ) : null}
        <div class="row end">
          {tried || failed !== undefined ? (
            <button type="button" onClick={again}>
              Play it again
            </button>
          ) : null}
          <button type="button" ref={cancel} onClick={onClose}>
            {tried ? 'Close' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  );
}
