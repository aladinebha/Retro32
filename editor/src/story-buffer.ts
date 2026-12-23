/**
 * The dialogue that is open in the story editor (see `text-buffer.ts`): sent as `dialogue.write`. The project has no place for a text
 * with mistakes; such a text stays here, is kept as a draft, and goes into the project as soon as it is right.
 */
import { type Json, type JsonObject, printDialogue, storyOf } from '@retro32/commands';
import { Drafts } from './drafts.ts';
import { CallError, type EditorHost } from './host.ts';
import type { Problem } from './script-model.ts';
import { type BufferOptions, type Sent, TextBuffer } from './text-buffer.ts';

function found(list: Json | undefined, severity?: 'warning'): Problem[] {
  const problems = (list ?? []) as unknown as { line: number; message: string; about?: 'picture' }[];
  return problems.map((p) => ({ code: '', column: 1, ...p, ...(severity ? { severity } : {}) }));
}

type Dialogues = NonNullable<ReturnType<typeof storyOf>['dialogues']>;

export class StoryBuffer extends TextBuffer {
  readonly drafts: Drafts;
  private printed: { passages: unknown; characters: unknown; text: string } | undefined;
  /** While the text is sent to have pictures drawn for it: what was drawn. */
  private drawing: { drew: readonly string[] } | undefined;

  constructor(host: EditorHost, options: BufferOptions & { drafts?: Drafts } = {}) {
    super(host, options);
    this.drafts = options.drafts ?? new Drafts('', undefined);
  }

  /** Nothing is lost when the page is closed now: what the project does not take is kept in the browser. */
  override get pending(): boolean {
    const s = this.state.get();
    return super.pending && !(s.refused && s.checked === s.text && this.drafts.safe);
  }

  protected stored(path: string): string | undefined {
    const { characters = [], dialogues = [] as Dialogues } = storyOf(this.host.project);
    const passages = dialogues.find((d) => d.id === path)?.passages;
    if (!passages) return undefined;
    if (this.printed?.passages !== passages || this.printed.characters !== characters)
      this.printed = { passages, characters, text: printDialogue(passages, characters) };
    return this.printed.text;
  }

  protected override draft(path: string): string | undefined {
    return this.drafts.get(path);
  }

  protected override keeps(path: string): boolean {
    return this.drafts.get(path) !== undefined;
  }

  protected async send(path: string, text: string): Promise<Sent> {
    try {
      const fillIn = this.drawing ? ['passages', 'pictures'] : ['passages'];
      const r: JsonObject = await this.host.call('dialogue.write', { id: path, text, fillIn });
      this.drafts.set(path, undefined);
      if (this.drawing) this.drawing.drew = r.drawn as string[];
      return { problems: found(r.warnings, 'warning') };
    } catch (e) {
      const problems = e instanceof CallError ? e.data?.problems : undefined;
      if (problems === undefined) throw e;
      this.drafts.set(path, text);
      return { problems: found(problems), refused: true };
    }
  }

  protected async look(path: string): Promise<readonly Problem[]> {
    return found((await this.host.call('dialogue.read', { id: path })).warnings, 'warning');
  }

  /** Sends the text and has plain pictures drawn for the people and places that it names. Returns the sheets that were drawn. */
  async drawPictures(): Promise<readonly string[]> {
    const drawing = { drew: [] as readonly string[] };
    await this.flush();
    this.drawing = drawing;
    try {
      await this.commit(true);
    } finally {
      this.drawing = undefined;
    }
    return drawing.drew;
  }
}
