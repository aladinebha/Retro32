/**
 * What builds a template: its pictures are drawn by code, and its project is put together with the same commands that agents use and that the
 * editor runs for a person. So a template can hold nothing that somebody could not have made in the editor.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CommandError, makeSession } from '@retro32/commands';
import type { Cinematic, Track } from '@retro32/protocol/cinematic';
import type { Keep, VariableKind } from '@retro32/protocol/variables';
import type { ImageData8 } from '@retro32/runtime';
import { type DialogueColours, drawDialogueLook } from '../../../commands/src/dialogue-look.ts';
import { isShared } from '../../../editor/src/script-shared.ts';
import { encodePng } from '../../../runtime/src/png-write.ts';
import { createHost, type Host } from '../headless/host.ts';
import { oneFileForm } from '../one-file.ts';
import { root } from '../runtime-build.ts';
import type { Player } from './player.ts';

export interface Template {
  id: string;
  name: string;
  kind: '2d' | '3d' | 'hybrid';
  build(kit: Kit): Promise<void>;
  /** Games from the beginning to an end. Each is kept as a replay and as a test, both with its name. */
  runs: readonly Run[];
}

export interface Run {
  name: string;
  /** What happens in it, in a sentence. */
  says: string;
  /** The settings of the template's bot in this game. */
  bot?: Json;
  /** Plays it, with the bot of the template if it has one. */
  play(player: Player): void;
  /** What is so at the end, as conditions of a test. */
  ends: Json[];
}

export type Json = Record<string, unknown>;

/** The picture of the box, the buttons and the mark that the command for a dialogue's screen draws. */
const LOOK = 'dialogue-look';

export interface Clip {
  frames: number[];
  fps?: number;
  loop?: boolean | 'pingpong';
  next?: string;
}

/** How a picture is cut, and what the parts are. */
export interface Sheet {
  cell: [number, number];
  clips?: Record<string, Clip>;
  /** The point of every frame that is put at the entity's position, in pixels. */
  pivot?: [number, number] | 'center' | 'bottom-center' | 'top-left';
  /** What is solid when a frame is used as a tile: `[x, y, width, height]` inside the frame. */
  solid?: { frames: number[]; bounds: [number, number, number, number] }[];
}

/** A track of a cinematic that names its thing: the numbers of entities are given when the template is built. */
type Named<T> = T extends { entity: number } ? Omit<T, 'entity'> & { entity: string } : T;
/**
 * A cinematic of a template. These were made in the Cinematic Studio of the editor, and the check `directed` of `editor-check.ts` makes them there again, with
 * the mouse and the keyboard alone.
 */
export type Film = Omit<Cinematic, 'scene' | 'tracks'> & { tracks: Named<Track>[] };

export class Kit {
  readonly folder: string;
  readonly call: (method: string, params?: Json) => Promise<Json>;
  scene = 'main';
  private readonly host: Host;

  constructor(folder: string) {
    this.folder = folder;
    this.host = createHost({ folder, validateResults: true, rate: { perSecond: 1e6, burst: 1e6 } });
    const { dispatcher } = this.host;
    const me = makeSession('maker', ['edit', 'read']);
    this.call = async (method, params = {}) => {
      try {
        return (await dispatcher.execute(method, params, me)) as Json;
      } catch (e) {
        throw e instanceof CommandError ? new Error(`${method}: ${e.message} ${JSON.stringify(e.data ?? '').slice(0, 2000)}`) : e;
      }
    };
  }

  /** What the maker of the template is responsible for: the project and its pictures. Its scripts, tests and replays are written by hand (or recorded). */
  made(): Map<string, Uint8Array> {
    const { project, files } = this.host.doc;
    return oneFileForm(project, new Map([...files].filter(([path]) => path.startsWith('assets/'))));
  }

  /** Declares the game variables. A name that ends with "*" stands for all that begin like it. */
  async variables(kinds: Record<string, VariableKind | readonly [VariableKind, Keep]>): Promise<void> {
    for (const [name, kind] of Object.entries(kinds)) {
      const [type, keep] = typeof kind === 'string' ? [kind] : kind;
      await this.call('variable.set', { ...(name.endsWith('*') ? { begins: name.slice(0, -1) } : { id: name }), type, ...(keep ? { keep } : {}) });
    }
  }

  /** What variables hold when a game begins. */
  async starts(values: Json): Promise<void> {
    for (const [id, start] of Object.entries(values)) await this.call('variable.set', { id, start });
  }

  /** Adds a picture as a sheet of frames. */
  async sheet(id: string, image: ImageData8, { cell, clips = {}, pivot, solid = [] }: Sheet): Promise<void> {
    await this.call('sprite.import', { id, cell, data: Buffer.from(encodePng(image)).toString('base64') });
    const middle = { center: [cell[0] / 2, cell[1] / 2], 'bottom-center': [cell[0] / 2, cell[1]], 'top-left': [0, 0] };
    if (pivot) await this.call('sprite.setFrameMetadata', { id, pivot: typeof pivot === 'string' ? middle[pivot] : pivot });
    for (const { frames, bounds } of solid) await this.call('sprite.setFrameMetadata', { id, frames, bounds });
    for (const [name, clip] of Object.entries(clips)) await this.call('animation2D.create', { id, name, ...clip });
  }

  /** Adds a picture that lies on 3D shapes. */
  async texture(id: string, image: ImageData8, repeat = true): Promise<void> {
    await this.call('sprite.import', { id, kind: 'texture', data: Buffer.from(encodePng(image)).toString('base64'), ...(repeat ? {} : { repeat }) });
  }

  /** Adds every script that is in the folder. One that is only for others is no asset. */
  async scripts(): Promise<void> {
    for (const file of readdirSync(join(this.folder, 'scripts')).sort()) {
      const source = readFileSync(join(this.folder, 'scripts', file), 'utf8');
      await this.call('script.write', {
        path: `scripts/${file}`,
        source,
        ...(isShared(source) ? {} : { asset: file.replace(/\.ts$/, '-script') }),
      });
    }
  }

  /**
   * Adds sounds that come with the engine, and says what each scene sounds like. A sound whose name a picture has already is written as
   * `[id, the engine's name for it]`.
   */
  async sounds(sounds: readonly (string | [string, string])[], scenes: Record<string, Json>): Promise<void> {
    for (const sound of sounds) {
      const [id, preset] = typeof sound === 'string' ? [sound, sound] : sound;
      await this.call('sound.make', { id, preset });
    }
    for (const [id, sound] of Object.entries(scenes)) await this.call('scene.update', { id, sound });
  }

  /** An entity in the scene that is being built; its number. */
  async entity(name: string, components: Json, parent?: number): Promise<number> {
    const made = await this.call('entity.create', { scene: this.scene, name, components, ...(parent === undefined ? {} : { parent }) });
    return made.id as number;
  }

  /** The number of the entity with this name. */
  async idOf(name: string): Promise<number> {
    const { entities } = (await this.call('entity.list', { scene: this.scene, name })) as { entities: { id: number; name: string }[] };
    const found = entities.find((e) => e.name === name);
    if (!found) throw new Error(`there is no entity called ${name}`);
    return found.id;
  }

  /** What an entity has of a component. */
  async component(entity: number, name: string): Promise<Json> {
    const { components } = (await this.call('component.get', { scene: this.scene, entity, name })) as { components: Record<string, Json> };
    return components[name] ?? {};
  }

  async prefab(id: string, name: string, components: Json): Promise<void> {
    await this.call('prefab.set', { id, name, components });
  }

  /** Makes the screen for a dialogue, with the box and the buttons in the colours of the game. `words` is the colour of what is written on them. */
  async dialogue(options: Json, colours: DialogueColours, words: string): Promise<void> {
    await this.call('dialogue.createPlayer', { scene: this.scene, ...options });
    const { value } = (await this.call('project.get', { path: '/assets' })) as { value: { id: string; rects?: [number, number, number, number][] }[] };
    const [box, choice] = value.find((a) => a.id === LOOK)?.rects ?? [];
    if (!box || !choice) throw new Error(`the project has no picture "${LOOK}"`);
    const { picture } = drawDialogueLook([box[2], box[3]], [choice[2], choice[3]], colours);
    await this.call('sprite.import', { id: LOOK, replace: true, data: Buffer.from(encodePng(picture)).toString('base64') });
    const { entities } = (await this.call('entity.list', { scene: this.scene })) as { entities: { id: number; name: string }[] };
    // The choices and the lines. The name keeps the colour of whoever speaks.
    for (const { id } of entities.filter((e) => /^(Line|Choice \d)$/.test(e.name)))
      await this.call('component.set', { scene: this.scene, entity: id, name: 'Text2D', value: { tint: words, shadow: null } });
  }

  /** The text that the studio makes for the first words of a cinematic: at the bottom of the picture, and empty until something is said. */
  async subtitles(): Promise<void> {
    const { value } = (await this.call('project.get', { path: '/settings/render2d' })) as { value: { virtualWidth: number; virtualHeight: number } };
    const [width, height] = [value.virtualWidth, value.virtualHeight];
    await this.entity('Subtitles', {
      Transform2D: { position: [Math.round(width / 2), Math.round(height * 0.86)] },
      Text2D: {
        atlas: 'letters',
        text: '',
        align: 'center',
        valign: 'middle',
        space: 'screen',
        layer: 100,
        width: width - 2 * Math.round(width / 16),
        speed: 40,
        shadow: '#000000',
      },
    });
  }

  /** A cinematic of the scene that is being built, still without its tracks: a dialogue can name it from now on. */
  async film({ tracks: _, ...film }: Film): Promise<void> {
    await this.call('cinematic.create', { ...film, scene: this.scene });
  }

  /** What happens in it, as soon as everything is there that it is about. */
  async direct({ id, tracks }: Film): Promise<void> {
    for (const t of tracks) await this.call('cinematic.setTrack', { id, track: 'entity' in t ? { ...t, entity: await this.idOf(t.entity) } : t });
  }

  /** Words on the screen, in the engine's own letters. */
  async text(name: string, at: [number, number], text: string, more: Json = {}, scale = 1, tags: string[] = []): Promise<number> {
    return this.entity(name, {
      Transform2D: { position: at, ...(scale === 1 ? {} : { scale: [scale, scale] }) },
      Text2D: { atlas: 'letters', text, space: 'screen', layer: 100, shadow: '#1b1430', ...more },
      ...(tags.length > 0 ? { Tags: tags } : {}),
    });
  }
}

/** Builds a template in a folder of its own and says what its maker made. */
export async function buildTemplate(template: Template): Promise<Map<string, Uint8Array>> {
  const from = join(root, 'examples', template.id);
  const folder = mkdtempSync(join(tmpdir(), `r32-${template.id}-`));
  for (const kept of ['scripts', 'dialogues', 'tests', 'replays'])
    if (existsSync(join(from, kept))) cpSync(join(from, kept), join(folder, kept), { recursive: true });
  const kit = new Kit(folder);
  await kit.call('project.create', { id: template.id, name: template.name, kind: template.kind });
  // These games are drawn in their own pixels, and one that wants something else says so.
  await kit.call('look.set', { look: null });
  await template.build(kit);
  rmSync(folder, { recursive: true, force: true });
  return kit.made();
}

/** Puts what was built into `examples/`. */
export function keepTemplate(id: string, made: ReadonlyMap<string, Uint8Array>): string[] {
  const to = join(root, 'examples', id);
  mkdirSync(join(to, 'assets'), { recursive: true });
  for (const [path, bytes] of made) writeFileSync(join(to, path), bytes);
  return [...made.keys()];
}
