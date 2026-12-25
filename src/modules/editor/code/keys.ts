/**
 * Keys a user of VS Code expects in code (ADR 0044, decision 4) and that
 * CodeMirror has elsewhere, not at all, or on keys a German keyboard cannot
 * reach. They come before the keymaps of CodeMirror.
 */
import { acceptCompletion } from '@codemirror/autocomplete';
import { indentLess, indentMore, redo, selectLine } from '@codemirror/commands';
import { foldCode, getIndentUnit, indentUnit, matchBrackets, unfoldCode } from '@codemirror/language';
import { countColumn, EditorSelection, type Extension, type StateCommand } from '@codemirror/state';
import { EditorView, keymap, type Command } from '@codemirror/view';

/** More cursors than this only slow the editor down. */
const MAX_CURSORS = 1000;

/**
 * Tab without a selection writes at the cursor, up to the next tab stop;
 * with a selection it indents the lines.
 */
const insertTab: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) {
    return false;
  }
  if (state.selection.ranges.some((range) => !range.empty)) {
    return indentMore({ state, dispatch });
  }
  const unit = getIndentUnit(state);
  const change = state.changeByRange((range) => {
    const line = state.doc.lineAt(range.head);
    const column = countColumn(line.text, state.tabSize, range.head - line.from);
    const insert = state.facet(indentUnit) === '\t' ? '\t' : ' '.repeat(unit - (column % unit));
    return {
      changes: { from: range.head, insert },
      range: EditorSelection.cursor(range.head + insert.length),
    };
  });
  dispatch(state.update(change, { scrollIntoView: true, userEvent: 'input' }));
  return true;
};

/** Ctrl+Shift+Enter: an empty line above, indented like this one. */
const insertLineAbove: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) {
    return false;
  }
  const change = state.changeByRange((range) => {
    const line = state.doc.lineAt(range.head);
    const indentation = /^\s*/.exec(line.text)?.[0] ?? '';
    return {
      changes: { from: line.from, insert: indentation + state.lineBreak },
      range: EditorSelection.cursor(line.from + indentation.length),
    };
  });
  dispatch(state.update(change, { scrollIntoView: true, userEvent: 'input' }));
  return true;
};

/** Ctrl+Shift+L: every occurrence of the selected text, or of the word at the cursor. */
const selectOccurrences: StateCommand = ({ state, dispatch }) => {
  const { main } = state.selection;
  const word = main.empty ? state.wordAt(main.head) : main;
  if (!word || word.empty) {
    return false;
  }
  const text = state.doc.toString();
  const term = text.slice(word.from, word.to);
  const ranges = [];
  let mainIndex = 0;
  for (let at = text.indexOf(term); at !== -1; at = text.indexOf(term, at + term.length)) {
    const found = state.wordAt(at);
    if (main.empty && (found?.from !== at || found.to !== at + term.length)) {
      continue; // From a cursor only whole words, as with Ctrl+D.
    }
    if (at === word.from) {
      mainIndex = ranges.length;
    }
    ranges.push(EditorSelection.range(at, at + term.length));
    if (ranges.length > MAX_CURSORS) {
      return false;
    }
  }
  if (ranges.length === 0) {
    return false;
  }
  dispatch(state.update({ selection: EditorSelection.create(ranges, mainIndex), userEvent: 'select' }));
  return true;
};

/** Ctrl+Shift+^: behind the bracket that belongs to the one at the cursor. */
const goToBracket: Command = (view) => {
  const { state } = view;
  const { head } = state.selection.main;
  for (const [position, direction] of [
    [head, 1],
    [head, -1],
  ] as const) {
    const match = matchBrackets(state, position, direction);
    if (match?.matched && match.end) {
      view.dispatch({
        selection: EditorSelection.cursor(direction === 1 ? match.end.to : match.end.from),
        scrollIntoView: true,
        userEvent: 'select',
      });
      return true;
    }
  }
  return false;
};

/**
 * The keys of VS Code on a German keyboard, where `[`, `]` and `\` need
 * AltGr: Ctrl+Shift+ß folds, Ctrl+Shift+´ unfolds, Ctrl+Shift+^ goes to the
 * bracket. `´` is a dead key without a character, so the place of the key
 * counts; the character keeps other keyboards out.
 */
const germanKeys = EditorView.domEventHandlers({
  keydown: (event, view) => {
    if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) {
      return false;
    }
    const command =
      event.code === 'Minus' && (event.key === '?' || event.key === 'ß')
        ? foldCode
        : event.key === 'Dead' && event.code === 'Equal'
          ? unfoldCode
          : event.code === 'Backquote' && (event.key === '°' || event.key === 'Dead')
            ? goToBracket
            : null;
    if (!command) {
      return false;
    }
    // Handled in any case: a dead key must not wait for the next letter.
    command(view);
    return true;
  },
});

export const codeKeys: Extension = [
  germanKeys,
  keymap.of([
    // Decision 11: Esc and then Tab leaves the editor.
    { key: 'Tab', run: acceptCompletion },
    { key: 'Tab', run: insertTab, shift: indentLess },
    { key: 'Mod-l', run: selectLine, preventDefault: true },
    { key: 'Mod-Shift-l', run: selectOccurrences, preventDefault: true },
    { key: 'Mod-Shift-Enter', run: insertLineAbove, preventDefault: true },
    { key: 'Mod-Shift-z', run: redo, preventDefault: true },
  ]),
];
