/** The script that is open in the code editor (see `text-buffer.ts`): sent as `script.write`, looked at by the compiler. */
import { type JsonObject, type ScriptDiagnostic, textOf } from '@retro32/commands';
import { normalizeText, type Problem, problemsOf, scriptTexts } from './script-model.ts';
import { type Sent, TextBuffer } from './text-buffer.ts';

const found = (r: JsonObject, path: string): readonly Problem[] => problemsOf((r.diagnostics ?? []) as unknown as ScriptDiagnostic[], path);

export class ScriptBuffer extends TextBuffer {
  protected stored(path: string): string | undefined {
    return textOf(this.host.files, path);
  }

  protected override shown(text: string): string {
    return normalizeText(text);
  }

  /** The other scripts, too: this one may import from them, and they from it. */
  protected override around(path: string): readonly unknown[] {
    return [...super.around(path), ...scriptTexts(this.host.files).flatMap(([other, text]) => (other === path ? [] : [text]))];
  }

  protected async send(path: string, text: string): Promise<Sent> {
    return { problems: found(await this.host.call('script.write', { path, source: text }), path) };
  }

  protected async look(path: string): Promise<readonly Problem[]> {
    return found(await this.host.call('script.validate', { path }), path);
  }
}
