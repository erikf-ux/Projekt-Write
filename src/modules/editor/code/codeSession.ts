/**
 * One open code file in CodeMirror 6 (ADR 0044). This module and
 * CodeMirror are a part of the bundle of their own, loaded with the first
 * code tab (`codeSurface.ts`).
 *
 * The session offers what every writing surface offers (`TextSession`:
 * saving, drafts, the find bar, the session file), plus the code commands
 * of the app (go to line, wrap, comment). It has no language check
 * (decision 7): neither the app's nor the webview's spelling runs here.
 */
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completeAnyWord,
  completionKeymap,
} from '@codemirror/autocomplete';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  isolateHistory,
  redo,
  toggleComment,
  undo,
} from '@codemirror/commands';
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from '@codemirror/language';
import { highlightSelectionMatches, selectNextOccurrence, selectSelectionMatches } from '@codemirror/search';
import { Compartment, EditorSelection, EditorState, type Extension } from '@codemirror/state';
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import type { CodeLanguage } from '@/types/generated/CodeLanguage';
import {
  addTextSession,
  getTextSession,
  type SaveRequest,
  type SearchRequest,
  type SearchResults,
} from '../session';
import {
  useCodeStatus,
  type CodeSessionOptions,
  type CodeStatus,
  type CodeSurface,
  type Indentation,
} from './codeSurface';
import { defaultIndentation, detectIndentation, TAB_WIDTH } from './indentation';
import { loadLanguage } from './languages';
import * as find from './search';
import { codeTheme } from './theme';

/** The status bar follows the cursor this long after the last change. */
const STATUS_DELAY_MS = 120;

function indentationExtension(indentation: Indentation): Extension {
  return [
    indentUnit.of(indentation.unit === 'tab' ? '\t' : ' '.repeat(indentation.size)),
    EditorState.tabSize.of(indentation.unit === 'tab' ? indentation.size : TAB_WIDTH),
  ];
}

function editableExtension(editable: boolean): Extension {
  return [EditorView.editable.of(editable), EditorState.readOnly.of(!editable)];
}

function labelExtension(label: string): Extension {
  return EditorView.contentAttributes.of({
    'aria-label': label,
    'data-testid': 'code-editor',
    // Decision 7: no spelling, no autocorrection in code.
    spellcheck: 'false',
    autocorrect: 'off',
    autocapitalize: 'off',
    translate: 'no',
  });
}

/** Words of the file as completions, in every language (decision 4). */
const wordCompletion = EditorState.languageData.of(() => [{ autocomplete: completeAnyWord }]);

export class CodeSession implements CodeSurface {
  readonly kind = 'code';
  readonly id: string;
  readonly root: HTMLDivElement;
  private readonly options: CodeSessionOptions;
  private readonly view: EditorView;
  private readonly language = new Compartment();
  private readonly indentation = new Compartment();
  private readonly editable = new Compartment();
  private readonly label = new Compartment();
  private readonly wrapping = new Compartment();
  private indent: Indentation;
  private wrap = false;
  private languageRequest = 0;
  private statusTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<() => void>();
  private destroyed = false;
  /** The text comes from the file, not from the user. */
  private loading = false;

  constructor(options: CodeSessionOptions) {
    this.options = options;
    this.id = options.id;
    this.root = document.createElement('div');
    this.root.className = 'pw-session pw-code h-full';
    this.indent = detectIndentation(options.text, defaultIndentation(options.language));
    const state = EditorState.create({
      doc: options.text,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        foldGutter(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        // Decision 4, as in VS Code: Alt + click adds a cursor, Alt + drag a rectangle.
        EditorView.clickAddsSelectionRange.of((event) => event.altKey),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        rectangularSelection(),
        crosshairCursor(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        wordCompletion,
        find.codeSearch,
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...completionKeymap,
          { key: 'Mod-d', run: selectNextOccurrence, preventDefault: true },
          { key: 'Mod-Shift-l', run: selectSelectionMatches, preventDefault: true },
          // Decision 11: Tab indents; Esc and then Tab leaves the editor.
          indentWithTab,
        ]),
        codeTheme,
        this.language.of([]),
        this.indentation.of(indentationExtension(this.indent)),
        this.editable.of(editableExtension(options.editable)),
        this.label.of(labelExtension(options.label)),
        this.wrapping.of([]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !this.loading) {
            this.options.onChange();
          }
          if (update.focusChanged && !update.view.hasFocus) {
            this.options.onBlur();
          }
          if (update.docChanged || update.selectionSet) {
            this.scheduleStatus();
          }
          for (const listener of this.listeners) {
            listener();
          }
        }),
      ],
    });
    this.view = new EditorView({ state, parent: this.root });
    this.updateStatus();
    this.loadLanguage(options.language, options.fileName);
  }

  private loadLanguage(language: CodeLanguage, fileName: string): void {
    const request = ++this.languageRequest;
    void loadLanguage(language, fileName).then(
      (support) => {
        if (!this.destroyed && request === this.languageRequest) {
          this.view.dispatch({ effects: this.language.reconfigure(support) });
        }
      },
      () => {
        // Without its package the file stays readable and editable as text.
      },
    );
  }

  private scheduleStatus(): void {
    if (this.statusTimer !== null) {
      clearTimeout(this.statusTimer);
    }
    this.statusTimer = setTimeout(() => {
      this.statusTimer = null;
      this.updateStatus();
    }, STATUS_DELAY_MS);
  }

  /** Writes line, column, selection, indentation and wrapping to the status store. */
  updateStatus(): void {
    if (this.destroyed) {
      return;
    }
    const { state } = this.view;
    const range = state.selection.main;
    const line = state.doc.lineAt(range.head);
    const before = line.text.slice(0, range.head - line.from);
    let column = 1;
    for (const character of before) {
      column = character === '\t' ? column + state.tabSize - ((column - 1) % state.tabSize) : column + 1;
    }
    const selected = state.selection.ranges.reduce((sum, part) => sum + (part.to - part.from), 0);
    const status: CodeStatus = {
      line: line.number,
      column,
      selected,
      indentation: this.indent,
      wrap: this.wrap,
    };
    useCodeStatus.getState().set(this.id, status);
  }

  text(): string {
    return this.view.state.doc.toString();
  }

  readableText(): string {
    return this.text();
  }

  saveRequest(): SaveRequest {
    return { kind: 'text', text: this.text() };
  }

  /** Plain text loses nothing, so there is nothing to accept. */
  acceptLosses(): void {
    // Nothing to remember.
  }

  selection(): { anchor: number; head: number } {
    const { anchor, head } = this.view.state.selection.main;
    return { anchor, head };
  }

  restoreSelection(anchor: number, head: number): void {
    const end = this.view.state.doc.length;
    const clamp = (position: number) => Math.max(0, Math.min(position, end));
    this.view.dispatch({
      selection: EditorSelection.single(clamp(anchor), clamp(head)),
      effects: EditorView.scrollIntoView(clamp(head), { y: 'center' }),
    });
  }

  selectedText(): string {
    const { from, to } = this.view.state.selection.main;
    return this.view.state.sliceDoc(from, to);
  }

  search(request: SearchRequest): void {
    find.search(this.view, request);
  }

  clearSearch(): void {
    find.clearSearch(this.view);
  }

  searchResults(): SearchResults {
    return find.searchResults(this.view.state);
  }

  findNext(): void {
    find.findNext(this.view);
  }

  findPrevious(): void {
    find.findPrevious(this.view);
  }

  replaceCurrent(): void {
    find.replaceCurrent(this.view);
  }

  replaceAll(): void {
    find.replaceAll(this.view);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  lineCount(): number {
    return this.view.state.doc.lines;
  }

  goToLine(line: number, column = 1): void {
    const { doc } = this.view.state;
    const target = doc.line(Math.max(1, Math.min(Math.trunc(line), doc.lines)));
    const position = target.from + Math.max(0, Math.min(Math.trunc(column) - 1, target.length));
    this.view.dispatch({
      selection: EditorSelection.cursor(position),
      effects: EditorView.scrollIntoView(position, { y: 'center' }),
    });
    this.view.focus();
  }

  toggleWrap(): boolean {
    this.wrap = !this.wrap;
    this.view.dispatch({ effects: this.wrapping.reconfigure(this.wrap ? EditorView.lineWrapping : []) });
    this.updateStatus();
    return this.wrap;
  }

  toggleComment(): void {
    toggleComment(this.view);
  }

  undo(): void {
    this.view.focus();
    undo(this.view);
  }

  redo(): void {
    this.view.focus();
    redo(this.view);
  }

  replaceText(text: string): void {
    const old = this.text();
    // Only the part that differs: the cursor and the folds around it stay.
    const shorter = Math.min(old.length, text.length);
    let start = 0;
    while (start < shorter && old.charCodeAt(start) === text.charCodeAt(start)) {
      start += 1;
    }
    let end = 0;
    while (
      end < shorter - start &&
      old.charCodeAt(old.length - 1 - end) === text.charCodeAt(text.length - 1 - end)
    ) {
      end += 1;
    }
    this.loading = true;
    this.view.dispatch({
      changes: { from: start, to: old.length - end, insert: text.slice(start, text.length - end) },
      annotations: isolateHistory.of('full'),
    });
    this.loading = false;
  }

  setLanguage(language: CodeLanguage, fileName: string): void {
    this.options.language = language;
    this.options.fileName = fileName;
    this.loadLanguage(language, fileName);
  }

  isEditable(): boolean {
    return this.options.editable;
  }

  placeCursorAt(x: number, y: number): boolean {
    const position = this.view.posAtCoords({ x, y });
    if (position === null) {
      return false;
    }
    const inside = this.view.state.selection.ranges.some(
      (range) => !range.empty && position >= range.from && position <= range.to,
    );
    if (!inside) {
      this.view.dispatch({ selection: EditorSelection.cursor(position) });
    }
    return true;
  }

  cursorCoords(): { x: number; y: number } | null {
    const coords = this.view.coordsAtPos(this.view.state.selection.main.head);
    return coords ? { x: coords.left, y: coords.bottom } : null;
  }

  insertText(text: string): void {
    if (!this.options.editable) {
      return;
    }
    this.view.focus();
    this.view.dispatch(this.view.state.replaceSelection(text), {
      userEvent: 'input.paste',
      scrollIntoView: true,
    });
  }

  deleteSelection(): void {
    if (!this.options.editable) {
      return;
    }
    this.view.dispatch(this.view.state.replaceSelection(''), {
      userEvent: 'delete.cut',
      scrollIntoView: true,
    });
  }

  selectAll(): void {
    this.view.focus();
    this.view.dispatch({ selection: EditorSelection.single(0, this.view.state.doc.length) });
  }

  wraps(): boolean {
    return this.wrap;
  }

  setEditable(editable: boolean): void {
    this.options.editable = editable;
    this.view.dispatch({ effects: this.editable.reconfigure(editableExtension(editable)) });
  }

  focus(): void {
    this.view.focus();
  }

  setLabel(label: string): void {
    this.options.label = label;
    this.view.dispatch({ effects: this.label.reconfigure(labelExtension(label)) });
  }

  destroy(): void {
    this.destroyed = true;
    if (this.statusTimer !== null) {
      clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    this.listeners.clear();
    this.view.destroy();
    this.root.remove();
    useCodeStatus.getState().remove(this.id);
  }
}

/** The code session of a tab, created on first use. */
export function openCodeSession(options: CodeSessionOptions): CodeSession {
  const existing = getTextSession(options.id);
  if (existing instanceof CodeSession) {
    return existing;
  }
  const session = new CodeSession(options);
  addTextSession(session);
  return session;
}
