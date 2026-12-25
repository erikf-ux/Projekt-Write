/**
 * Tables of a Markdown document always have the form Markdown can hold
 * (header row, one alignment per column, no widths), so saving never has to
 * ask about them; `.pwrite` keeps every table as it is.
 */
import { TableMap } from '@tiptap/pm/tables';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeAllSessions, openSession, type EditorSession } from './session';
import { useTableCursor } from './tables';

const EMPTY_PWRITE = '{"type":"doc","content":[{"type":"paragraph"}]}';

function open(text: string, format: 'md' | 'pwrite' = 'md'): EditorSession {
  const session = openSession({
    id: `tables-${String(Math.random())}`,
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

/** Puts the cursor in front of the cell with this text. */
function cursorIn(session: EditorSession, needle: string): void {
  session.editor.state.doc.descendants((node, position) => {
    if (node.isText && node.text === needle) {
      session.editor.commands.setTextSelection(position);
    }
  });
}

/** Cells copied in Excel: no header row, numbers to the right, widths. */
const EXCEL =
  '<table width=240><colgroup><col width=90><col width=80><col width=70></colgroup><tr><td>Name</td><td>Alter</td><td>Ort</td></tr>' +
  '<tr><td>Anna</td><td align=right>12</td><td>Köln</td></tr>' +
  '<tr><td>Ben</td><td align=right>9</td><td align=center></td></tr></table>';

afterEach(() => {
  closeAllSessions();
});

describe('tables of a Markdown document', () => {
  it('take the first row of a pasted table as the header row', () => {
    const session = open('');
    session.editor.view.pasteHTML(EXCEL);
    expect(session.saveRequest()).toEqual({
      kind: 'text',
      text: '| Name | Alter | Ort  |\n| ---- | -----: | ---- |\n| Anna | 12    | Köln |\n| Ben  | 9     |      |\n',
    });
    session.editor.commands.undo();
    expect(session.text()).toBe('');
  });

  it('give a new row the alignment of its columns', () => {
    const session = open('| A   | B   |\n| :--- | ---: |\n| 1   | 2   |\n');
    cursorIn(session, '2');
    const { view } = session.editor;
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    view.someProp('handleKeyDown', (handle) => handle(view, tab));
    session.editor.commands.insertContent('3');
    expect(session.saveRequest()).toEqual({
      kind: 'text',
      text: '| A   | B   |\n| :--- | ---: |\n| 1   | 2   |\n| 3   |     |\n',
    });
  });

  it('keep a header row when the first rows are cut out of the text', () => {
    const session = open('| A   |\n| --- |\n| 1   |\n| 2   |\n');
    const table = session.editor.state.doc.firstChild;
    session.editor.view.dispatch(session.editor.state.tr.delete(1, 1 + (table?.child(0).nodeSize ?? 0)));
    expect(session.saveRequest()).toEqual({ kind: 'text', text: '| 1   |\n| --- |\n| 2   |\n' });
  });

  it('still ask before saving when a table says more than Markdown can', () => {
    const session = open('');
    session.editor.view.pasteHTML(
      '<table><tr><th>A</th><th>B</th></tr><tr><th>Zeile</th><td>1</td></tr></table>',
    );
    expect(session.saveRequest()).toMatchObject({ kind: 'blocked', losses: [{ kind: 'tableHeader' }] });
  });

  it('are left alone while other text is written', () => {
    const session = open('Text\n\n| A   |\n| --- |\n| 1   |\n');
    const before = session.editor.state.doc.child(1);
    session.editor.commands.insertContentAt(1, 'Mehr ');
    expect(session.editor.state.doc.child(1)).toBe(before);
  });
});

describe('typing in a table', () => {
  it('checks the table no more often than in .pwrite, where every form is kept', () => {
    // With thousands of rows a check for every letter would make typing slow.
    const checks = (session: EditorSession) => {
      cursorIn(session, '1');
      const map = vi.spyOn(TableMap, 'get');
      session.editor.view.dispatch(session.editor.state.tr.insertText('2'));
      const count = map.mock.calls.length;
      map.mockRestore();
      return count;
    };
    const pwrite = open(EMPTY_PWRITE, 'pwrite');
    pwrite.editor.view.pasteHTML('<table><tr><th>A</th></tr><tr><td>1</td></tr></table>');
    const markdown = open('| A   |\n| --- |\n| 1   |\n');
    expect(checks(markdown)).toBe(checks(pwrite));
    expect(markdown.text()).toBe('| A   |\n| --- |\n| 21  |\n');
  });
});

describe('tables in .pwrite', () => {
  it('stay as they were pasted', () => {
    const session = open(EMPTY_PWRITE, 'pwrite');
    session.editor.view.pasteHTML(EXCEL);
    const table = session.editor.state.doc.firstChild;
    expect(table?.firstChild?.firstChild?.type.name).toBe('tableCell');
    expect(table?.child(1).child(1).attrs).toMatchObject({ align: 'right', colwidth: [80] });
    expect(table?.child(0).child(1).attrs).toMatchObject({ align: null });
  });
});

describe('the cursor in a table', () => {
  it('is reported when it enters and leaves, for the native menu', () => {
    const session = open('Text\n\n| A   |\n| --- |\n| 1   |\n');
    const moved = vi.fn();
    const stop = useTableCursor.subscribe(moved);
    cursorIn(session, 'Text');
    expect(moved).not.toHaveBeenCalled();
    cursorIn(session, 'A');
    cursorIn(session, '1');
    expect(moved).toHaveBeenCalledTimes(1);
    cursorIn(session, 'Text');
    expect(moved).toHaveBeenCalledTimes(2);
    stop();
  });
});
