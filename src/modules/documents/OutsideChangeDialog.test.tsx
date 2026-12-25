/** The question about a change from outside while the user types. */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLocale } from '@/i18n';
import { DocumentEditor } from '@/modules/editor/DocumentEditor';
import { getCodeSession } from '@/modules/editor/code/codeSurface';
import { closeAllSessions } from '@/modules/editor/session';
import { OutsideChangeDialog } from './OutsideChangeDialog';
import { activeDocument, externalTabId, hasUnsavedChanges, useWorkspace } from './workspaceStore';

const TAB = externalTabId('py');
let disk = 'x = 1\n';
let status = 'unchanged';
let calls: string[] = [];

function Harness() {
  const state = useWorkspace();
  const current = activeDocument(state);
  return (
    <>
      <DocumentEditor
        tabs={state.tabs}
        open={state.open}
        active={state.active}
        tabElementId={(id) => `tab-${id}`}
        limitLineWidth
        focusMode={false}
        readOnly={false}
        onNewDocument={null}
      />
      {current ? <OutsideChangeDialog document={current} /> : null}
    </>
  );
}

describe('a change from outside while typing', () => {
  beforeEach(() => {
    disk = 'x = 1\n';
    status = 'unchanged';
    calls = [];
    useLocale.setState({ locale: 'de' });
    mockIPC((command) => {
      calls.push(command);
      switch (command) {
        case 'external_open':
          return {
            id: 'py',
            name: 'a.py',
            folder: '/x',
            format: 'txt',
            language: 'python',
            size: 6,
            large: false,
          };
        case 'external_read':
          status = 'unchanged';
          return {
            text: disk,
            encoding: 'utf8',
            lineEnding: 'lf',
            mixedLineEndings: false,
            readOnly: false,
            newerFormat: false,
          };
        case 'external_check':
          return { status, readOnly: false };
        case 'external_recent':
          return [];
        default:
          return null;
      }
    });
  });

  afterEach(() => {
    cleanup();
    clearMocks();
    closeAllSessions();
    useWorkspace.setState({ tabs: [], active: null, open: {} });
  });

  /** Opens the file, writes into it and lets another program touch it. */
  async function typeAndChangeOutside(next: string) {
    render(<Harness />);
    await act(async () => {
      await useWorkspace.getState().openFile('Öffnen');
    });
    const editor = await screen.findByTestId('code-editor');
    const session = getCodeSession(TAB);
    act(() => {
      session?.focus();
      session?.insertText('# eine Stunde Arbeit\n');
    });
    expect(document.activeElement).toBe(editor);
    const current = useWorkspace.getState().open[TAB];
    expect(current && hasUnsavedChanges(current)).toBe(true);
    disk = 'x = 2\n';
    status = next;
    // The check of every two seconds sees it.
    await act(async () => {
      await useWorkspace.getState().checkExternalFiles();
    });
    return screen.findByTestId('outside-change');
  }

  it.each(['changed', 'missing'])('gives no button the focus (%s)', async (next) => {
    const dialog = await typeAndChangeOutside(next);
    // Space and Enter press the focused button: the next key typed would answer.
    expect(document.activeElement).toBe(dialog);
    expect(getCodeSession(TAB)?.text()).toContain('# eine Stunde Arbeit');
  });

  it('says that loading again discards the unsaved text', async () => {
    await typeAndChangeOutside('changed');
    expect(screen.getByTestId('outside-unsaved')).toHaveTextContent('„Neu laden“ verwirft sie.');
  });

  it('goes back to the text when the decision is postponed', async () => {
    await typeAndChangeOutside('changed');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('outside-change')).toBeNull();
    });
    expect(document.activeElement).toBe(screen.getByTestId('code-editor'));
  });
});
