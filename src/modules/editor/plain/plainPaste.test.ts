/**
 * Pasting into plain text and into the Markdown source: every line arrives
 * as it was copied, the empty ones too (section 12: "Leerzeichen und
 * Tabulatoren bleiben exakt erhalten").
 */
import { afterEach, describe, expect, it } from 'vitest';
import { closeAllSessions, openSession, type EditorSession } from '../session';

function open(format: 'md' | 'txt', text: string): EditorSession {
  const session = openSession({
    id: `plain-${String(Math.random())}`,
    format,
    text,
    label: 'Test',
    editable: true,
    onChange: () => undefined,
    onBlur: () => undefined,
  });
  document.body.append(session.root);
  return session;
}

/** A paste event as the webview sends it. */
function paste(session: EditorSession, data: Record<string, string>): void {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { types: Object.keys(data), files: [], getData: (type: string) => data[type] ?? '' },
  });
  session.editor.view.dom.dispatchEvent(event);
}

const LETTER = 'Sehr geehrte Frau Kim,\n\nvielen Dank für Ihren Brief.\n\n\nMit freundlichen Grüßen\n  Ben';

afterEach(() => {
  closeAllSessions();
});

describe('pasting lines into plain text', () => {
  it('keeps empty lines in a text file', () => {
    const session = open('txt', '');
    paste(session, { 'text/plain': LETTER });
    expect(session.text()).toBe(LETTER);
  });

  it('keeps empty lines of a Windows clipboard, whatever HTML comes with them', () => {
    const session = open('txt', '');
    paste(session, { 'text/plain': LETTER.replaceAll('\n', '\r\n'), 'text/html': '<p>x</p>' });
    expect(session.text()).toBe(LETTER);
  });

  it('keeps the empty lines between the blocks of a Markdown source', () => {
    const session = open('md', '');
    session.toggleView();
    paste(session, { 'text/plain': '# Titel\n\nErster Absatz.\n\nZweiter Absatz.' });
    expect(session.text()).toBe('# Titel\n\nErster Absatz.\n\nZweiter Absatz.');
  });

  it('gives back what was cut from the same text', () => {
    const session = open('txt', LETTER);
    const { editor } = session;
    editor.commands.selectAll();
    const { dom, text } = editor.view.serializeForClipboard(editor.state.selection.content());
    editor.commands.deleteSelection();
    paste(session, { 'text/plain': text, 'text/html': dom.innerHTML });
    expect(session.text()).toBe(LETTER);
  });

  it.each([
    ['a word into a line', 'eins', 'Aeins|B'],
    ['two lines', 'eins\nzwei', 'Aeins\nzwei|B'],
    ['a line with its end', 'eins\n', 'Aeins\n|B'],
    ['a line that starts with a line feed', '\neins', 'A\neins|B'],
    ['an empty line in between', 'eins\n\nzwei', 'Aeins\n\nzwei|B'],
    ['line feeds only', '\n\n', 'A\n\n|B'],
    ['spaces and tabs', '\t eins  \n  ', 'A\t eins  \n  |B'],
  ])('puts %s at the cursor, in one undo step', (_name, pasted, expected) => {
    const session = open('txt', 'AB');
    const { editor } = session;
    editor.commands.setTextSelection(2);
    paste(session, { 'text/plain': pasted });
    editor.commands.insertContent('|');
    expect(session.text()).toBe(expected);
    editor.commands.undo();
    editor.commands.undo();
    expect(session.text()).toBe('AB');
  });

  it('replaces a selection over several lines', () => {
    const session = open('txt', 'eins\nzwei\ndrei');
    // From behind "ei" of the first line to behind "dr" of the last one.
    session.editor.commands.setTextSelection({ from: 3, to: 15 });
    paste(session, { 'text/plain': 'x\n\ny' });
    expect(session.text()).toBe('eix\n\nyei');
  });

  it('keeps the empty lines of an answer of the assistant', () => {
    const session = open('txt', '');
    session.insertText(LETTER);
    expect(session.text()).toBe(LETTER);
  });
});
