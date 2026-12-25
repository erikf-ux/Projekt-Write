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
import { Plugin, type EditorState, type Transaction } from '@tiptap/pm/state';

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

function indent(state: EditorState, tab: string): Transaction {
  const { tr } = state;
  const { from, to, empty } = state.selection;
  const lines = selectedLines(state);
  const [line] = lines;
  // Like any typed character it replaces a part of a line, but not a whole one.
  const end = line ? line.start + line.text.length : 0;
  if (line && (empty || (to <= end && (from > line.start || to < end)))) {
    return tr.insertText(tab, from, to);
  }
  // An empty line needs no indentation; it would only be space at its end.
  for (const { start } of lines.filter(({ text }) => text !== '').reverse()) {
    tr.insertText(tab, start);
  }
  return tr;
}

function outdent(state: EditorState, tab: string): Transaction {
  const { tr, selection } = state;
  const { $from, from, empty } = selection;
  if (empty && $from.parent.textBetween(0, $from.parentOffset).endsWith(tab)) {
    return tr.delete(from - tab.length, from);
  }
  for (const { start, text } of selectedLines(state).reverse()) {
    tr.delete(start, start + (INDENTATION.exec(text)?.[0].length ?? 0));
  }
  return tr;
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
