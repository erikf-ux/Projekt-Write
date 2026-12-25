/**
 * The source view (`Ctrl+/`) of a document with content Markdown cannot
 * hold: the source is the Markdown text, so switching asks as saving does
 * (section 10, "Verlustschutz").
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDocumentSource, useWorkspace, type OpenDocument } from '@/modules/documents/workspaceStore';
import * as ipc from '@/services/ipc';
import { closeAllSessions, openSession, type EditorSession } from './session';

function document(id: string): OpenDocument {
  return {
    id,
    title: id,
    format: 'md',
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
}

const MERGED = '<table><tr><th colspan="2">Ergebnis</th></tr><tr><td>1</td><td>2</td></tr></table>';

describe('switching the view with content Markdown cannot hold', () => {
  let session: EditorSession;
  const saved: string[] = [];

  beforeEach(() => {
    saved.length = 0;
    vi.spyOn(ipc, 'call').mockImplementation(((command: string, input: { text?: string }) => {
      if (command === 'document_save') {
        saved.push(input.text ?? '');
      }
      return Promise.resolve({ ok: true, value: { id: 'a', title: 'a' } });
    }) as never);
    useWorkspace.setState({ tabs: ['a'], active: 'a', open: { a: document('a') } });
    session = openSession({
      id: 'a',
      format: 'md',
      text: 'Text\n',
      label: 'a',
      editable: true,
      onChange: () => {
        useWorkspace.getState().edit('a');
      },
      onBlur: () => undefined,
    });
    setDocumentSource('a', session);
    session.editor.commands.focus('end');
    session.editor.view.pasteHTML(MERGED);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeAllSessions();
    useWorkspace.setState({ tabs: [], active: null, open: {} });
  });

  const workspace = () => useWorkspace.getState();

  it('shows the question instead of the source, and saves nothing', async () => {
    // Merged cells: saving stops and names them (section 10).
    expect(await workspace().save('a')).toBe(false);
    expect(workspace().open['a']?.losses.map((loss) => loss.kind)).toEqual(['tableMergedCells']);
    expect(workspace().toggleView('a')).toBe(false);
    expect(session.view).toBe('rich');
    expect(session.editor.getText()).toContain('Ergebnis');
    await workspace().flush('a');
    expect(saved).toEqual([]);
  });

  it('asks when nothing was saved yet, and again after the question was closed', () => {
    expect(workspace().toggleView('a')).toBe(false);
    expect(workspace().open['a']).toMatchObject({
      state: 'blocked',
      view: 'rich',
      losses: [{ kind: 'tableMergedCells' }],
    });
    workspace().dismissLosses('a');
    expect(workspace().toggleView('a')).toBe(false);
    expect(workspace().open['a']?.losses).toHaveLength(1);
  });

  it('switches freely after "Trotzdem speichern"', async () => {
    await workspace().save('a');
    expect(await workspace().saveAnyway('a')).toBe(true);
    expect(saved).toHaveLength(1);
    expect(workspace().toggleView('a')).toBe(true);
    expect(session.view).toBe('source');
    expect(session.text()).toBe(saved[0]);
    expect(workspace().toggleView('a')).toBe(true);
    expect(session.view).toBe('rich');
  });
});
