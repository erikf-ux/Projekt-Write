/**
 * A document of a newer version of the app is read-only (section 10), for
 * the commands of menu and palette as well.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerCommands, runCommand } from '@/modules/commands/registry';
import { setDocumentSource, useWorkspace, type OpenDocument } from '@/modules/documents/workspaceStore';
import { closeAllSessions, openSession, type EditorSession } from '@/modules/editor/session';
import { useLibrary } from '@/modules/library/libraryStore';
import * as ipc from '@/services/ipc';
import { createFormatCommands } from './formatCommands';

const TEXT = JSON.stringify({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Aus einer neueren Version' }] }],
});

function document(id: string): OpenDocument {
  return {
    id,
    title: id,
    format: 'pwrite',
    loadedText: TEXT,
    savedText: TEXT,
    revision: 0,
    state: 'saved',
    error: null,
    losses: [],
    view: 'rich',
    viewIssues: [],
    loaded: true,
    readOnly: true,
    generation: 0,
    external: null,
  };
}

describe('a read-only document', () => {
  let session: EditorSession;

  beforeEach(() => {
    registerCommands(createFormatCommands());
    useLibrary.setState({ status: { state: 'open' } as never });
    vi.spyOn(ipc, 'call').mockImplementation(((command: string) =>
      Promise.resolve(
        command === 'document_save'
          ? // What Rust answers (services/documents.rs, `DocumentError::ReadOnly`).
            { ok: false, error: { code: 'DOCUMENT_READ_ONLY', details: null, recoverable: true } }
          : { ok: true, value: null },
      )) as never);
    useWorkspace.setState({ tabs: ['a'], active: 'a', open: { a: document('a') } });
    session = openSession({
      id: 'a',
      format: 'pwrite',
      text: TEXT,
      label: 'a',
      editable: false,
      onChange: () => {
        useWorkspace.getState().edit('a');
      },
      onBlur: () => undefined,
    });
    setDocumentSource('a', session);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeAllSessions();
    useWorkspace.setState({ tabs: [], active: null, open: {} });
  });

  it.each([['format.heading1'], ['format.bulletList'], ['format.table'], ['format.horizontalRule']] as const)(
    'is not changed by %s',
    async (command) => {
      await runCommand(command);
      expect(JSON.parse(session.text())).toEqual(JSON.parse(TEXT));
    },
  );

  it('offers no command that changes the text', () => {
    const offered = createFormatCommands().filter((command) => command.isAvailable());
    expect(offered.map((command) => command.id)).toEqual([]);
  });

  it('keeps what was written before it became read-only from undo', async () => {
    session.setEditable(true);
    session.editor.commands.insertContent('Neu. ');
    const text = session.text();
    session.setEditable(false);
    await runCommand('edit.undo');
    expect(session.text()).toBe(text);
  });

  it('can be closed after such a command', async () => {
    await runCommand('format.heading1');
    expect(await useWorkspace.getState().closeTab('a')).toBe(true);
    expect(useWorkspace.getState().tabs).toEqual([]);
  });
});
