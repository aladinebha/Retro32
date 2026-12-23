/**
 * The code editor: CodeMirror 6 with what a script needs (TypeScript colouring, line numbers, brackets, indenting,
 * undo, search, suggestions from the script API) or a dialogue (`story-language.ts`), and the problems drawn in the text. This
 * file is loaded the first time a text is opened (`import()` in `code-view.tsx`), because CodeMirror is large and many visits to
 * the editor never open one.
 *
 * It knows nothing of projects: it shows text, reports what the person typed, and is told where the problems are.
 */
import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  startCompletion,
} from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, redo, undo } from '@codemirror/commands';
import { javascript, javascriptLanguage } from '@codemirror/lang-javascript';
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { type Diagnostic, lintGutter, lintKeymap, setDiagnostics } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState, type Extension } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { type ApiIndex, membersAt, parseApi } from './script-api.ts';
import { type Problem, rangeAt } from './script-model.ts';
import { storyLanguage } from './story-language.ts';
import type { StoryWords } from './story-model.ts';

export interface Lines {
  before: string;
  selected: string;
  after: string;
  suggest?: boolean;
}

export interface CodeOptions {
  text: string;
  /** What the person typed (not called for text that `setText` shows). */
  onChange(text: string): void;
  /** What screen readers call the text field. */
  label: string;
  /** The id of an element that says how to leave the field with the keyboard. */
  describedBy?: string | undefined;
  /** For a script: the declarations of the script API, for suggestions. */
  apiText?: string | undefined;
  /** For a dialogue: what it can name. */
  story?: (() => StoryWords) | undefined;
}

export interface CodeView {
  text(): string;
  /** Shows other text, with nothing to undo (a script was opened, or the project's undo changed it). */
  setText(text: string): void;
  /** Draws these problems in the text. They must be about the text that is shown now. */
  setProblems(problems: readonly Problem[]): void;
  /** Puts the cursor at a line and column (counted from 1), scrolls there and takes the focus. */
  reveal(line: number, column: number): void;
  focus(): void;
  /** Types at the cursor, as the extra keys of a phone do; `back` moves the cursor that many characters back afterwards (to the middle of a pair). */
  insert(text: string, back?: number): void;
  /** Writes lines below the one with the cursor (or in it, when it is empty) and selects a part of them, to be typed over; `suggest` shows what can stand there. */
  insertLines(lines: Lines): void;
  /** Draws the colours again: what they depend on has changed. */
  repaint(): void;
  /** The line with the cursor, counted from 1. */
  line(): number;
  undo(): void;
  redo(): void;
  destroy(): void;
}

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword, t.definitionKeyword], color: '#c4a7ff' },
  { tag: [t.string, t.special(t.string), t.regexp], color: '#a5e08a' },
  { tag: [t.number, t.bool, t.null, t.atom], color: '#f6ad55' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#9a9bc0', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: '#7fd4ff' },
  { tag: [t.className, t.typeName, t.namespace], color: '#4fd1c5' },
  { tag: [t.operator, t.punctuation, t.bracket, t.separator], color: '#c9c9e6' },
  { tag: [t.meta, t.annotation], color: '#e6b8e8' },
  { tag: t.invalid, color: '#fc8181' },
]);

/** The editor's look, from the page's own colours (`styles.css`). */
const theme = EditorView.theme(
  {
    '&': { color: 'var(--text)', backgroundColor: 'var(--bg)', height: '100%' },
    '&.cm-focused': { outline: '2px solid var(--accent)', outlineOffset: '-2px' },
    '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.5', overflow: 'auto' },
    '.cm-content': { caretColor: 'var(--accent)', padding: '8px 0' },
    '.cm-line': { padding: '0 8px 0 6px' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: '#3d3d6b' },
    '.cm-gutters': { backgroundColor: 'var(--panel)', color: 'var(--muted)', border: 'none', borderRight: '1px solid var(--line)' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 10px', minWidth: '2.4em' },
    '.cm-activeLine': { backgroundColor: 'rgba(79, 209, 197, 0.07)' },
    '.cm-activeLineGutter': { backgroundColor: 'var(--panel-2)', color: 'var(--text)' },
    '.cm-matchingBracket, .cm-nonmatchingBracket': { outline: '1px solid var(--muted)', backgroundColor: 'transparent' },
    '.cm-selectionMatch': { backgroundColor: 'rgba(246, 173, 85, 0.22)' },
    '.cm-tooltip': { backgroundColor: 'var(--panel-2)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 'var(--radius)' },
    '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--mono)', maxHeight: '14em' },
    '.cm-tooltip-autocomplete > ul > li': { padding: '6px 10px' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--accent-ink)' },
    '.cm-completionDetail': { color: 'var(--muted)', marginLeft: '0.6em', fontStyle: 'normal' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionDetail': { color: 'var(--accent-ink)' },
    '.cm-completionInfo': { padding: '6px 10px', maxWidth: '24em', fontFamily: 'var(--font)', fontSize: '0.9em' },
    '.cm-tooltip-lint': { padding: '6px 10px' },
    '.cm-diagnostic': { padding: '3px 6px', borderLeft: '3px solid var(--danger)' },
    '.cm-diagnosticText': { whiteSpace: 'pre-wrap' },
    '.cm-diagnosticSource': { color: 'var(--muted)' },
    '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--text)', borderColor: 'var(--line)' },
    '.cm-panel.cm-search input, .cm-panel.cm-search button': { color: 'var(--text)', fontSize: 'inherit' },
  },
  { dark: true },
);

/** `world.spawn`, `this.entity.transform2D.x`: the suggestions of the script API. */
function apiCompletions(index: ApiIndex): (context: CompletionContext) => CompletionResult | null {
  return (context) => {
    const chain = context.matchBefore(/(?:[\w$]+(?:\?\.|\.))+[\w$]*$/);
    if (chain) {
      const parts = chain.text.split(/\?\.|\./);
      const typed = parts.pop() ?? '';
      const members = membersAt(index, parts);
      if (!members) return null;
      return {
        from: chain.to - typed.length,
        validFor: /^[\w$]*$/,
        options: members.map((m) => ({
          label: m.name,
          type: m.kind === 'method' ? 'method' : 'property',
          detail: m.signature,
          ...(m.doc ? { info: m.doc } : {}),
        })),
      };
    }
    const word = context.matchBefore(/[\w$]+$/);
    if (!word || (word.from === word.to && !context.explicit)) return null;
    return {
      from: word.from,
      validFor: /^[\w$]*$/,
      options: [
        ...index.roots.map((r) => ({ label: r.name, type: 'variable', detail: r.type })),
        { label: 'Behavior', type: 'class', detail: 'the base class of scripts' },
      ],
    };
  };
}

const scriptLanguage = (apiText: string | undefined): Extension => [
  indentOnInput(),
  bracketMatching(),
  closeBrackets(),
  javascript({ typescript: true }),
  syntaxHighlighting(highlight),
  ...(apiText ? [javascriptLanguage.data.of({ autocomplete: apiCompletions(parseApi(apiText)) })] : []),
];

export function createCodeView(parent: HTMLElement, options: CodeOptions): CodeView {
  // Tab indents. A person who moves with the keyboard must be able to leave, too: Escape lets the next Tab move on.
  let tabMovesOn = false;
  const extensions: Extension[] = [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    EditorState.tabSize.of(2),
    indentUnit.of('  '),
    EditorView.lineWrapping,
    options.story ? storyLanguage(options.story) : scriptLanguage(options.apiText),
    lintGutter(),
    autocompletion({ icons: false, activateOnTyping: true }),
    keymap.of([
      ...closeBracketsKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...completionKeymap,
      ...lintKeymap,
      {
        key: 'Escape',
        run: () => {
          tabMovesOn = true;
          return true;
        },
      },
      { key: 'Tab', run: (v) => (tabMovesOn ? false : indentMore(v)), shift: (v) => (tabMovesOn ? false : indentLess(v)) },
      ...defaultKeymap,
    ]),
    EditorView.domEventHandlers({
      keydown: (e) => {
        if (e.key !== 'Escape' && e.key !== 'Tab' && e.key !== 'Shift') tabMovesOn = false;
        return false;
      },
      blur: () => {
        tabMovesOn = false;
        return false;
      },
    }),
    EditorView.contentAttributes.of({
      'aria-label': options.label,
      ...(options.describedBy ? { 'aria-describedby': options.describedBy } : {}),
      // A dialogue is written in a language that people speak.
      spellcheck: options.story ? 'true' : 'false',
      autocapitalize: options.story ? 'sentences' : 'off',
      autocorrect: options.story ? 'on' : 'off',
      autocomplete: 'off',
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) options.onChange(u.state.doc.toString());
    }),
    theme,
  ];

  const stateOf = (doc: string): EditorState => EditorState.create({ doc, extensions });
  const view = new EditorView({ state: stateOf(options.text), parent });

  return {
    text: () => view.state.doc.toString(),
    setText(text) {
      // A fresh state, so that nothing typed in another script can be undone here.
      if (text === view.state.doc.toString() && view.state.doc.length === text.length) return;
      view.setState(stateOf(text));
    },
    setProblems(problems) {
      const doc = view.state.doc.toString();
      const diagnostics: Diagnostic[] = [];
      for (const p of problems) {
        const r = rangeAt(doc, p.line, p.column);
        if (r) diagnostics.push({ from: r.from, to: r.to, severity: p.severity ?? 'error', message: p.message, ...(p.code ? { source: p.code } : {}) });
      }
      view.dispatch(setDiagnostics(view.state, diagnostics));
    },
    reveal(line, column) {
      const doc = view.state.doc;
      const at = doc.line(Math.max(1, Math.min(line, doc.lines)));
      const pos = Math.min(at.from + Math.max(column - 1, 0), at.to);
      view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
      view.focus();
    },
    focus: () => view.focus(),
    insert(text, back = 0) {
      const at = view.state.selection.main;
      view.dispatch({
        changes: { from: at.from, to: at.to, insert: text },
        selection: { anchor: at.from + text.length - back },
        scrollIntoView: true,
        userEvent: 'input',
      });
      view.focus();
    },
    insertLines({ before, selected, after, suggest }) {
      const line = view.state.doc.lineAt(view.state.selection.main.head);
      const isEmpty = line.text.trim() === '';
      const from = isEmpty ? line.from : line.to;
      const lead = `${isEmpty ? '' : '\n'}${before}`;
      const anchor = from + lead.length;
      view.dispatch({
        changes: { from, to: line.to, insert: `${lead}${selected}${after}` },
        selection: { anchor, head: anchor + selected.length },
        scrollIntoView: true,
        userEvent: 'input',
      });
      view.focus();
      if (suggest) startCompletion(view);
    },
    repaint: () => view.dispatch({}),
    line: () => view.state.doc.lineAt(view.state.selection.main.head).number,
    undo: () => {
      undo(view);
      view.focus();
    },
    redo: () => {
      redo(view);
      view.focus();
    },
    destroy: () => view.destroy(),
  };
}
