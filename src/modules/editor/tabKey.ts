/**
 * The Tab key where an indentation is text (section 12: "Leerzeichen und
 * Tabulatoren bleiben exakt erhalten"): it writes a tab character in plain
 * text and in the Markdown source, two spaces in a code block. `Shift+Tab`
 * takes it back. With whole or several lines selected both work on every
 * line.
 * Elsewhere in rich text the key keeps its meaning (lists, tables, the next
 * control).
 *
 * The keyboard is never caught in the text: after `Escape` the next Tab
 * moves on, as in the code editor (ADR 0044, no. 11), also out of a table,
 * where Tab would add rows for ever.
 */
import { Extension } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { AllSelection, Plugin, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock']);
/** One step back at the start of a line, whatever it was indented with. */
const INDENTATION = /^(?:\t| {1,2})/;

/** What Tab writes at the selection, or null where it is not text. */
function tabText({ schema, selection }: EditorState): string | null {
  const { $from, $to } = selection;
  if (schema.nodes['line']) {
    return '\t';
  }
  return $from.parent.type.spec.code === true && $from.sameParent($to) ? '  ' : null;
}

interface TextLine {
  start: number;
  text: string;
}

/** The lines the selection touches; one it only reaches the start of is not selected. */
function selectedLines({ doc, selection }: EditorState): TextLine[] {
  const { from, to } = selection;
  const lines: TextLine[] = [];
  doc.nodesBetween(from, to, (node, position) => {
    if (!node.isTextblock) {
      return;
    }
    // `line` blocks hold one line, a code block all of its lines.
    let start = position + 1;
    for (const text of node.textContent.split('\n')) {
      if (start <= to && start + text.length >= from && (start < to || start === from)) {
        lines.push({ start, text });
      }
      start += text.length + 1;
    }
  });
  return lines;
}

/**
 * Gives the lines new texts, in one step: a step for each line would freeze
 * the window for seconds with a long text selected. `edited` answers the new
 * text; only the start of a line changes, and the selection moves with it.
 */
function editLines(state: EditorState, edited: (text: string) => string): Transaction {
  const { tr, doc, schema, selection } = state;
  const lines = selectedLines(state).map(({ start, text }) => ({ start, text, next: edited(text) }));
  const [first] = lines;
  const last = lines.at(-1);
  if (!first || !last || lines.every(({ text, next }) => text === next)) {
    return tr;
  }
  const end = last.start + last.text.length;
  if (schema.nodes['line']) {
    const nodes = lines.map(({ start, next }) =>
      doc.resolve(start).parent.copy(Fragment.from(next === '' ? [] : [schema.text(next)])),
    );
    tr.replace(first.start, end, new Slice(Fragment.from(nodes), 1, 1));
  } else {
    tr.insertText(lines.map(({ next }) => next).join('\n'), first.start, end);
  }
  const moved = (position: number): number => {
    let change = 0;
    for (const { start, text, next } of lines) {
      // At the start of a line it stays there: the whole line stays selected.
      if (position <= start) {
        break;
      }
      const grown = next.length - text.length;
      // What was taken away before the position cannot move it off its line.
      change += Math.max(grown, start - position);
    }
    return position + change;
  };
  if (selection instanceof AllSelection) {
    return tr.setSelection(new AllSelection(tr.doc));
  }
  return tr.setSelection(TextSelection.create(tr.doc, moved(selection.anchor), moved(selection.head)));
}

function indent(state: EditorState, tab: string): Transaction {
  const { from, to, empty } = state.selection;
  const [line] = selectedLines(state);
  // Like any typed character it replaces a part of a line, but not a whole one.
  const end = line ? line.start + line.text.length : 0;
  if (line && (empty || (to <= end && (from > line.start || to < end)))) {
    return state.tr.insertText(tab, from, to);
  }
  // An empty line needs no indentation; it would only be space at its end.
  return editLines(state, (text) => (text === '' ? '' : tab + text));
}

function outdent(state: EditorState, tab: string): Transaction {
  const { $from, from, empty } = state.selection;
  if (empty && $from.parent.textBetween(0, $from.parentOffset).endsWith(tab)) {
    return state.tr.delete(from - tab.length, from);
  }
  return editLines(state, (text) => text.replace(INDENTATION, ''));
}

export const TabKey = Extension.create({
  name: 'tabKey',
  // Before the lists: Tab in the code of a list item indents the code.
  priority: 1000,

  addProseMirrorPlugins() {
    /** Escape was the last key: the next Tab belongs to the webview. */
    let released = false;
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            keydown: (_view, event) => {
              const leave = released && event.key === 'Tab';
              if (!MODIFIERS.has(event.key)) {
                released = event.key === 'Escape';
              }
              // `true` keeps the event from the editor without cancelling it.
              return leave;
            },
            mousedown: () => {
              released = false;
              return false;
            },
            blur: () => {
              released = false;
              return false;
            },
          },
          handleKeyDown: (view, event) => {
            const tab = tabText(view.state);
            if (
              event.key !== 'Tab' ||
              event.ctrlKey ||
              event.altKey ||
              event.metaKey ||
              tab === null ||
              !view.editable
            ) {
              return false;
            }
            const change = event.shiftKey ? outdent(view.state, tab) : indent(view.state, tab);
            view.dispatch(change.scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});
