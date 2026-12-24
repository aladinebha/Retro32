/** What the code editor does for a dialogue: the parts of a line in their colours, names in the colour of the character, and suggestions. Loaded with `code-editor.ts`. */
import { type CompletionContext, type CompletionResult, closeBrackets } from '@codemirror/autocomplete';
import { EditorState, type Extension, RangeSetBuilder } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { type Part, piecesOf, type StoryWords, type Suggestion, suggestionsFor } from './story-model.ts';

const theme = EditorView.theme({
  '.st-head': { borderTop: '1px solid var(--hair)', paddingTop: '3px' },
  '.st-heading': { color: 'var(--look)', fontWeight: '700' },
  '.st-note': { color: 'var(--quiet)', fontStyle: 'italic' },
  '.st-name': { color: 'var(--ice)', fontWeight: '700' },
  '.st-face': { color: 'var(--code-text)' },
  '.st-choice': { color: 'var(--look)', fontWeight: '700' },
  '.st-command': { color: 'var(--code-word)' },
  '.st-value': { color: 'var(--look)' },
  '.st-target': { color: 'var(--code-type)' },
  '.st-variable': { color: 'var(--look)' },
});

const marks = new Map<string, Decoration>();
function markFor(part: Part, color: string | undefined): Decoration {
  const key = `${part}${color ?? ''}`;
  let mark = marks.get(key);
  if (!mark) {
    mark = Decoration.mark({ class: `st-${part}`, ...(color ? { attributes: { style: `color: ${color}` } } : {}) });
    marks.set(key, mark);
  }
  return mark;
}
const head = Decoration.line({ class: 'st-head' });

function paint(view: EditorView, words: StoryWords): DecorationSet {
  const out = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges)
    for (let at = from; at <= to; ) {
      const line = view.state.doc.lineAt(at);
      const pieces = piecesOf(line.text, words.cast);
      if (pieces[0]?.part === 'heading' && line.number > 1) out.add(line.from, line.from, head);
      for (const p of pieces) if (p.to > p.from) out.add(line.from + p.from, line.from + p.to, markFor(p.part, p.color));
      at = line.to + 1;
    }
  return out.finish();
}

/** Writes a suggestion; a bracket that was closed already is not closed again. */
function write(o: Suggestion): (view: EditorView, completion: unknown, from: number, to: number) => void {
  return (view, _, from, to) => {
    const insert = o.insert ?? o.label;
    const closer = /[)\]}]/.exec(insert)?.[0];
    const end = closer !== undefined && view.state.sliceDoc(to, to + 1) === closer ? to + 1 : to;
    view.dispatch({ changes: { from, to: end, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.complete' });
  };
}

const suggest =
  (words: () => StoryWords) =>
  (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const found = suggestionsFor(before, context.state.doc.toString(), words());
    if (!found) return null;
    const typed = before.slice(found.from).toLowerCase();
    // What is written out already needs no list: Enter begins the next line.
    if (!context.explicit && typed !== '' && found.options.every((o) => o.label.toLowerCase() === typed || !o.label.toLowerCase().startsWith(typed)))
      return null;
    return {
      from: line.from + found.from,
      // In the order they have in the story, not by the alphabet.
      options: found.options.map((o, i) => ({ label: o.label, apply: write(o), boost: -i / 100, ...(o.detail ? { detail: o.detail } : {}) })),
      validFor: /^[\w/-]*$/,
    };
  };

export function storyLanguage(words: () => StoryWords): Extension {
  // One and the same every time: a list of suggestions belongs to the function that made it.
  const data = [{ autocomplete: suggest(words), closeBrackets: { brackets: ['(', '[', '{'] } }];
  return [
    ViewPlugin.define(
      (view) => ({
        parts: paint(view, words()),
        update(u: ViewUpdate) {
          if (u.docChanged || u.viewportChanged || u.transactions.length > 0) this.parts = paint(u.view, words());
        },
      }),
      { decorations: (v) => v.parts },
    ),
    EditorState.languageData.of(() => data),
    closeBrackets(),
    theme,
  ];
}
