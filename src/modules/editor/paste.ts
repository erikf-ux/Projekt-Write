/**
 * Pasting into rich text (section 12: "Eingefügtes HTML durchläuft das
 * Editor-Schema. `Ctrl + Shift + V` fügt reinen Text ein."; "Kürzel und
 * eingefügtes Markdown wirken auch …").
 *
 * * HTML: ProseMirror reads it with the schema; what the schema cannot hold
 *   (colours, fonts, scripts) is left out. Images become notes and are never
 *   loaded; links keep only `http`, `https` and `mailto`. Lists of Word are
 *   made real lists first (`wordHtml.ts`).
 * * Text that looks like Markdown is read as Markdown.
 * * `Ctrl+Shift+V`: the text only. Not every webview pastes plain text on
 *   this chord, so the editor remembers it for the paste that follows.
 */
import type { JSONContent } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { parseMarkdown } from './markdown/adapter';

/** Markdown blocks at the start of a line, or inline syntax with its pair. */
const MARKDOWN = [
  /^ {0,3}#{1,6}[ \t]+\S/m,
  /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+\S/m,
  /^ {0,3}>/m,
  /^ {0,3}(?:```|~~~)/m,
  /^ {0,3}\|.*\|[ \t]*\n {0,3}\|?[ \t]*:?-{3,}/m,
  /\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~/,
  /!?\[[^\]\n]+\]\([^)\s]+\)/,
  /`[^`\n]+`/,
];

export function looksLikeMarkdown(text: string): boolean {
  return MARKDOWN.some((pattern) => pattern.test(text));
}

/** The blocks of pasted Markdown, ready to insert. */
export function markdownContent(text: string): JSONContent[] {
  return parseMarkdown(text.replace(/\r\n?/g, '\n')).body.content ?? [];
}

/** How long after `Ctrl+Shift+V` a paste counts as plain text. */
const PLAIN_PASTE_WINDOW_MS = 1000;

let plainPasteAt = Number.NEGATIVE_INFINITY;

/** Remembers `Ctrl+Shift+V` (installed once for the window). */
export function notePlainPasteChord(event: KeyboardEvent): void {
  if (
    (event.ctrlKey || event.metaKey) &&
    event.shiftKey &&
    !event.altKey &&
    event.key.toLowerCase() === 'v'
  ) {
    plainPasteAt = performance.now();
  }
}

function takePlainPaste(): boolean {
  const requested = performance.now() - plainPasteAt <= PLAIN_PASTE_WINDOW_MS;
  plainPasteAt = Number.NEGATIVE_INFINITY;
  return requested;
}

/**
 * Puts `text` in place of the selection with every character as it is
 * (`Ctrl+Shift+V`, "Als reinen Text einfügen"): one paragraph per line, in
 * the formatting at the cursor. Not as a paste of the editor, whose rules
 * would read `*fett*` or `5 * 3 * 2` as formatting and an address as a link.
 */
export function insertPlainText(view: EditorView, text: string): void {
  const { state } = view;
  const { schema, tr } = state;
  const { $from } = state.selection;
  const paragraph = schema.nodes['paragraph'];
  if (!paragraph) {
    // Plain text has no formatting to read (`plain/schema.ts`).
    view.pasteText(text);
    return;
  }
  if ($from.parent.type.spec.code) {
    tr.insertText(text);
  } else {
    const marks = state.storedMarks ?? $from.marks();
    const lines = text
      .split(/\n+/)
      .map((line) => paragraph.create(null, line === '' ? null : schema.text(line, marks)));
    tr.replaceSelection(new Slice(Fragment.from(lines), 1, 1));
  }
  view.dispatch(tr.scrollIntoView().setMeta('preventAutolink', true));
}

/**
 * Whether the HTML of a paste says nothing but "a picture": a browser puts
 * an `<img>` beside a copied picture. Excel, Word and PowerPoint do the
 * reverse and put a picture of the cells or the text beside them; there the
 * content counts, a table is a table and no photo of one.
 */
export function isPictureOnly(html: string): boolean {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  for (const element of body.querySelectorAll('style, script')) {
    element.remove();
  }
  return body.querySelector('table') === null && body.textContent.trim() === '';
}

/**
 * `handlePaste` of the rich editor. `insertMarkdown` inserts parsed blocks
 * at the selection. Returns true if it handled the paste.
 */
export function handleRichPaste(
  view: EditorView,
  event: Pick<ClipboardEvent, 'clipboardData'>,
  insertMarkdown: (content: JSONContent[]) => void,
): boolean {
  const data = event.clipboardData;
  if (!data) {
    return false;
  }
  const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
  if (takePlainPaste()) {
    if (text === '') {
      return false;
    }
    insertPlainText(view, text);
    return true;
  }
  if (Array.from(data.types).includes('text/html')) {
    // Through the schema (ProseMirror's own clipboard parser).
    return false;
  }
  if (text !== '' && looksLikeMarkdown(text)) {
    insertMarkdown(markdownContent(text));
    return true;
  }
  return false;
}
