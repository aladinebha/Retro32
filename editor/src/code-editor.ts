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
  type Completion,
  type CompletionContext,
  type CompletionResult,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  pickedCompletion,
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
import { importable, importChange, sharedNames, specifierTo } from './script-shared.ts';
import { storyLanguage } from './story-language.ts';
import type { StoryWords } from './story-model.ts';

export interface Lines {
  before: string;
  selected: string;
  after: string;
  suggest?: boolean;
}

interface OpenScripts {
  path: string;
  texts: readonly (readonly [path: string, text: string])[];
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
  /** For a script: which one is open, and all of the project, for what they export. */
  scripts?: (() => OpenScripts) | undefined;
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
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword, t.definitionKeyword], color: 'var(--code-word)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--code-text)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--look)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--quiet)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: 'var(--ice)' },
  { tag: [t.className, t.typeName, t.namespace], color: 'var(--code-type)' },
  { tag: [t.operator, t.punctuation, t.bracket, t.separator], color: 'var(--second)' },
  { tag: [t.meta, t.annotation], color: 'var(--code-word)' },
  { tag: t.invalid, color: 'var(--broken)' },
]);

/** The editor's look, from the page's own colours (`ui/tokens.css`). */
const theme = EditorView.theme(
  {
    '&': { color: 'var(--text)', backgroundColor: 'var(--ground)', height: '100%' },
    // The cursor shows who has the keyboard.
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.5', overflow: 'auto' },
    '.cm-content': { caretColor: 'var(--light-berry)', padding: 'var(--s2) 0' },
    '.cm-line': { padding: '0 8px 0 6px' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--light-berry)', borderLeftWidth: '2px' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--code-chosen)' },
    '.cm-gutters': { backgroundColor: 'var(--panel)', color: 'var(--quiet)', border: 'none', borderRight: '1px solid var(--hair)' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 10px', minWidth: '2.4em' },
    '.cm-activeLine': { backgroundColor: 'var(--panel)' },
    '.cm-activeLineGutter': { backgroundColor: 'var(--raised)', color: 'var(--text)' },
    '.cm-matchingBracket, .cm-nonmatchingBracket': { outline: '1px solid var(--quiet)', backgroundColor: 'transparent' },
    '.cm-selectionMatch': { backgroundColor: 'var(--track-words)' },
    '.cm-tooltip': { backgroundColor: 'var(--raised)', color: 'var(--text)', border: '1px solid var(--hair)', borderRadius: 'var(--corner)' },
    '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--mono)', maxHeight: '14em' },
    '.cm-tooltip-autocomplete > ul > li': { padding: 'var(--s1) var(--s2)' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--chosen)', color: 'var(--text)' },
    '.cm-completionDetail': { color: 'var(--quiet)', marginLeft: '0.6em', fontStyle: 'normal' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionDetail': { color: 'var(--text)' },
    '.cm-completionInfo': { padding: 'var(--s1) var(--s2)', maxWidth: '24em', fontFamily: 'var(--font)', fontSize: 'var(--type-small)' },
    '.cm-tooltip-lint': { padding: 'var(--s1) var(--s2)' },
    '.cm-diagnostic': { padding: 'var(--s-half) var(--s1)', borderLeft: '3px solid var(--broken)' },
    '.cm-diagnosticText': { whiteSpace: 'pre-wrap' },
    '.cm-diagnosticSource': { color: 'var(--quiet)' },
    '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--text)', borderColor: 'var(--hair)' },
    '.cm-panel.cm-search input, .cm-panel.cm-search button': { color: 'var(--text)', fontSize: 'inherit' },
  },
  { dark: true },
);

const TYPES = { function: 'function', constant: 'constant', class: 'class', type: 'type' } as const;

/** Writes a name of another script, and an import for it if there is none. */
const applyShared =
  (name: string, from: string): Completion['apply'] =>
  (view, completion, start, end) => {
    const change = importChange(view.state.sliceDoc(), name, from);
    const word = name.replace(/^type /, '');
    const before = change && change.at <= start ? change.insert.length : 0;
    view.dispatch({
      changes: [{ from: start, to: end, insert: word }, ...(change ? [{ from: change.at, insert: change.insert }] : [])],
      selection: { anchor: start + before + word.length },
      annotations: pickedCompletion.of(completion),
      userEvent: 'input.complete',
    });
  };

/** What an import can be from; between its braces, what is in the script that it names; and the names of all scripts, for wherever one is written. */
function sharedCompletions({ path, texts }: OpenScripts, context: CompletionContext): { result?: CompletionResult; names: Completion[] } {
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const file = /\b(?:from|import)\s*['"]([\w./-]*)$/.exec(before);
  if (file)
    return {
      result: {
        from: context.pos - (file[1] ?? '').length,
        validFor: /^[\w./-]*$/,
        options: importable(
          path,
          texts.map(([p]) => p),
        ).map((label) => ({ label, type: 'namespace' })),
      },
      names: [],
    };
  const importing = /^\s*import\b/.test(before);
  const named = importing ? /from\s*['"]([^'"]+)['"]/.exec(line.text.slice(before.length))?.[1]?.replace(/\.ts$/, '') : undefined;
  const names = texts.flatMap(([other, text]) => {
    const from = specifierTo(path, other);
    if (other === path || (named !== undefined && named !== from)) return [];
    return sharedNames(text).map((n) => ({
      label: n.name,
      type: TYPES[n.kind],
      detail: from,
      ...(n.signature || n.doc ? { info: `${n.signature}\n${n.doc}`.trim() } : {}),
      ...(importing ? {} : { apply: applyShared(n.kind === 'type' ? `type ${n.name}` : n.name, from) }),
    }));
  });
  return { names };
}

/** `world.spawn`, `this.entity.transform2D.x`: the suggestions of the script API, and what other scripts export. */
function apiCompletions(index: ApiIndex, scripts: (() => OpenScripts) | undefined): (context: CompletionContext) => CompletionResult | null {
  return (context) => {
    const shared = scripts ? sharedCompletions(scripts(), context) : { names: [] };
    if (shared.result) return shared.result;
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
        ...shared.names,
      ],
    };
  };
}

const scriptLanguage = ({ apiText, scripts }: CodeOptions): Extension => [
  indentOnInput(),
  bracketMatching(),
  closeBrackets(),
  javascript({ typescript: true }),
  syntaxHighlighting(highlight),
  ...(apiText ? [javascriptLanguage.data.of({ autocomplete: apiCompletions(parseApi(apiText), scripts) })] : []),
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
    options.story ? storyLanguage(options.story) : scriptLanguage(options),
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
