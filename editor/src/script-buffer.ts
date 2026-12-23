/** The script that is open in the code editor (see `text-buffer.ts`): sent as `script.write`, looked at by the compiler. */
import type { JsonObject } from '@retro32/commands';
import { normalizeText, type Problem, problemsOf } from './script-model.ts';
import { type Sent, TextBuffer } from './text-buffer.ts';

const found = (r: JsonObject, path: string): readonly Problem[] =>
  problemsOf((r.diagnostics ?? []) as unknown as { file: string; code: string; line: number; column: number; message: string }[], path);

export class ScriptBuffer extends TextBuffer {
  protected stored(path: string): string | undefined {
    return this.host.files.get(path);
  }

  protected override shown(text: string): string {
    return normalizeText(text);
  }

  protected async send(path: string, text: string): Promise<Sent> {
    return { problems: found(await this.host.call('script.write', { path, source: text }), path) };
  }

  protected async look(path: string): Promise<readonly Problem[]> {
    return found(await this.host.call('script.validate', { path }), path);
  }
}
