/**
 * The commands of a table (menu, palette, context menu): rows, columns and
 * the header row, in a Markdown document and in `.pwrite` (section 12).
 */
import type { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CommandId } from '@/modules/commands/types';
import { findCommand, registerCommands } from '@/modules/commands/registry';
import { useWorkspace, type OpenDocument } from '@/modules/documents/workspaceStore';
import { parseMarkdown, serializeMarkdown } from '@/modules/editor/markdown/adapter';
import { closeAllSessions, openSession, type EditorSession } from '@/modules/editor/session';
import { useLibrary } from '@/modules/library/libraryStore';
import type { DocumentFormat } from '@/types/generated/DocumentFormat';
import { createFormatCommands } from './formatCommands';

const TABLE = '| A   | B   |\n| --- | --- |\n| 1   | 2   |\n| 3   | 4   |\n';

/** An open document with this Markdown content, in the active tab. */
function open(text: string, format: DocumentFormat = 'md'): EditorSession {
  const session = openSession({
    id: 'a',
    format,
    text: format === 'pwrite' ? JSON.stringify(parseMarkdown(text).body) : text,
    label: 'a',
    editable: true,
    onChange: () => undefined,
    onBlur: () => undefined,
  });
  window.document.body.append(session.root);
  const document: OpenDocument = {
    id: 'a',
    title: 'a',
    format,
    loadedText: '',
    savedText: '',
    revision: 0,
    state: 'saved',
    error: null,
    losses: [],
    view: 'rich',
    viewIssues: [],
    loaded: true,
    readOnly: false,
    generation: 0,
    external: null,
  };
  useWorkspace.setState({ tabs: ['a'], active: 'a', open: { a: document } });
  return session;
}

function cursorIn(editor: Editor, needle: string): void {
  editor.state.doc.descendants((node, position) => {
    if (node.isText && node.text === needle) {
      editor.commands.setTextSelection(position);
    }
  });
}

/** Runs a command as the menu does; false if it is not offered. */
async function run(id: CommandId): Promise<boolean> {
  const command = findCommand(id);
  const available = command?.isAvailable() ?? false;
  if (available) {
    await command?.run();
  }
  return available;
}

/** The content as Markdown, also of a `.pwrite` document. */
function markdown(session: EditorSession): string {
  return serializeMarkdown({ frontMatter: '', body: session.editor.getJSON() });
}

/** The cells, row by row; header cells in brackets. */
function cells(session: EditorSession): string[] {
  const rows: string[] = [];
  session.editor.state.doc.descendants((node) => {
    if (node.type.name === 'tableRow') {
      const row: string[] = [];
      node.forEach((cell) => {
        row.push(cell.type.name === 'tableHeader' ? `[${cell.textContent}]` : cell.textContent);
      });
      rows.push(row.join(' '));
    }
  });
  return rows;
}

const COMMANDS: readonly CommandId[] = [
  'table.rowAbove',
  'table.rowBelow',
  'table.columnLeft',
  'table.columnRight',
  'table.rowDelete',
  'table.columnDelete',
  'table.delete',
];

describe('commands of a table', () => {
  beforeEach(() => {
    registerCommands(createFormatCommands());
    useLibrary.setState({ status: { state: 'open' } as never });
  });

  afterEach(() => {
    closeAllSessions();
    useWorkspace.setState({ tabs: [], active: null, open: {} });
    registerCommands([]);
  });

  it.each([
    ['table.rowAbove', '| A   | B   |\n| --- | --- |\n|     |     |\n| 1   | 2   |\n| 3   | 4   |\n'],
    ['table.rowBelow', '| A   | B   |\n| --- | --- |\n| 1   | 2   |\n|     |     |\n| 3   | 4   |\n'],
    [
      'table.columnLeft',
      '|     | A   | B   |\n| --- | --- | --- |\n|     | 1   | 2   |\n|     | 3   | 4   |\n',
    ],
    [
      'table.columnRight',
      '| A   |     | B   |\n| --- | --- | --- |\n| 1   |     | 2   |\n| 3   |     | 4   |\n',
    ],
    ['table.rowDelete', '| A   | B   |\n| --- | --- |\n| 3   | 4   |\n'],
    ['table.columnDelete', '| B   |\n| --- |\n| 2   |\n| 4   |\n'],
    ['table.delete', ''],
  ] as const)('%s works on the cell with the cursor, in one undo step', async (id, expected) => {
    for (const format of ['md', 'pwrite'] as const) {
      const session = open(TABLE, format);
      cursorIn(session.editor, '1');
      expect(await run(id)).toBe(true);
      expect(markdown(session)).toBe(expected);
      expect(session.saveRequest()).toMatchObject({ kind: 'text' });
      session.editor.commands.undo();
      expect(markdown(session)).toBe(TABLE);
      closeAllSessions();
    }
  });

  it('keeps the first row the header row, whatever is added or deleted', async () => {
    for (const format of ['md', 'pwrite'] as const) {
      const above = open(TABLE, format);
      cursorIn(above.editor, 'A');
      await run('table.rowAbove');
      expect(cells(above)).toEqual(['[] []', 'A B', '1 2', '3 4']);
      closeAllSessions();

      const below = open(TABLE, format);
      cursorIn(below.editor, 'A');
      await run('table.rowBelow');
      expect(cells(below)).toEqual(['[A] [B]', ' ', '1 2', '3 4']);
      closeAllSessions();

      const deleted = open(TABLE, format);
      cursorIn(deleted.editor, 'A');
      await run('table.rowDelete');
      expect(cells(deleted)).toEqual(['[1] [2]', '3 4']);
      expect(deleted.saveRequest()).toMatchObject({ kind: 'text' });
      closeAllSessions();

      const single = open('| A   |\n| --- |\n', format);
      cursorIn(single.editor, 'A');
      await run('table.columnRight');
      expect(cells(single)).toEqual(['[A] []']);
      closeAllSessions();
    }
  });

  it('deletes the table with its last row or column', async () => {
    for (const id of ['table.rowDelete', 'table.columnDelete'] as const) {
      const session = open('Davor\n\n| A   |\n| --- |\n');
      cursorIn(session.editor, 'A');
      await run(id);
      expect(session.text()).toBe('Davor\n');
      closeAllSessions();
    }
  });

  it('switches the header row on and off in .pwrite', async () => {
    const session = open(TABLE, 'pwrite');
    cursorIn(session.editor, '4');
    await run('table.headerRow');
    expect(cells(session)).toEqual(['A B', '1 2', '3 4']);
    cursorIn(session.editor, 'A');
    await run('table.rowAbove');
    expect(cells(session)).toEqual([' ', 'A B', '1 2', '3 4']);
    await run('table.headerRow');
    expect(cells(session)).toEqual(['[] []', 'A B', '1 2', '3 4']);
  });

  it('does not offer to switch the header row off where Markdown needs it', async () => {
    const session = open(TABLE);
    cursorIn(session.editor, 'A');
    expect(await run('table.headerRow')).toBe(false);
  });

  it('is offered only with the cursor in a table', () => {
    const session = open(`Davor\n\n${TABLE}`);
    cursorIn(session.editor, 'Davor');
    expect(COMMANDS.filter((id) => findCommand(id)?.isAvailable())).toEqual([]);
    cursorIn(session.editor, '1');
    expect(COMMANDS.filter((id) => findCommand(id)?.isAvailable())).toEqual(COMMANDS);
    session.editor.setEditable(false);
    session.toggleView();
    expect(COMMANDS.filter((id) => findCommand(id)?.isAvailable())).toEqual([]);
  });
});
