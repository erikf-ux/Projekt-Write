/** A code tab in the document editor and in the commands of the app. */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAppCommands } from '@/app/commands';
import { createFormatCommands } from '@/app/formatCommands';
import { useLocale } from '@/i18n';
import { useLibrary } from '@/modules/library/libraryStore';
import { externalTabId, hasUnsavedChanges, useWorkspace } from '@/modules/documents/workspaceStore';
import { useStatistics } from '@/modules/editor/statisticsStore';
import { DocumentEditor } from '../DocumentEditor';
import { useFind } from '../find/findStore';
import { closeAllSessions, getSession } from '../session';
import { getCodeSession } from './codeSurface';

const TAB = externalTabId('py');
const TEXT =
  Array.from({ length: 60 }, (_, index) => `wert_${String(index)} = ${String(index)}`).join('\n') + '\n';

let disk = TEXT;
let savedAs = 'neu.py';
let language: string | null = 'python';

function Harness({ readOnly }: { readOnly: boolean }) {
  const tabs = useWorkspace((state) => state.tabs);
  const open = useWorkspace((state) => state.open);
  const active = useWorkspace((state) => state.active);
  return (
    <DocumentEditor
      tabs={tabs}
      open={open}
      active={active}
      tabElementId={(id) => `tab-${id}`}
      limitLineWidth
      focusMode={false}
      readOnly={readOnly}
      onNewDocument={null}
    />
  );
}

const info = (name: string) => ({
  id: 'py',
  name,
  folder: '/x',
  format: 'txt',
  language,
  size: disk.length,
  large: false,
});

async function openCode() {
  await act(async () => {
    await useWorkspace.getState().openFile('Öffnen');
  });
  await screen.findByTestId('code-editor');
  const session = getCodeSession(TAB);
  if (!session) {
    throw new Error('no session');
  }
  return session;
}

const commands = [...createAppCommands(), ...createFormatCommands()];
const available = (id: string) => commands.find((command) => command.id === id)?.isAvailable() ?? false;

describe('a code tab', () => {
  beforeEach(() => {
    disk = TEXT;
    savedAs = 'neu.py';
    language = 'python';
    useLocale.setState({ locale: 'de' });
    useLibrary.setState({ status: { state: 'open', library: { displayPath: '/x', name: 'x' } } as never });
    mockIPC((command) => {
      switch (command) {
        case 'external_open':
          return info('rechner.py');
        case 'external_read':
          return {
            text: disk,
            encoding: 'utf8',
            lineEnding: 'lf',
            mixedLineEndings: false,
            readOnly: false,
            newerFormat: false,
          };
        case 'external_save_as':
          return info(savedAs);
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
    useFind.setState({ bars: {} });
    useStatistics.setState({ dialogOpen: false });
    useWorkspace.setState({ tabs: [], active: null, open: {} });
  });

  it('"Neu laden" keeps the cursor where it was', async () => {
    render(<Harness readOnly={false} />);
    const session = await openCode();
    session.goToLine(41, 3);
    const before = session.selection();
    disk = TEXT.replace('wert_59 = 59', 'wert_59 = 1000');
    await act(async () => {
      await useWorkspace.getState().reloadExternal(TAB);
    });
    await waitFor(() => {
      expect(getCodeSession(TAB)?.text()).toBe(disk);
    });
    expect(getCodeSession(TAB)?.selection()).toEqual(before);
    // Loading is no edit.
    expect(useWorkspace.getState().open[TAB]).toMatchObject({ state: 'saved', savedText: disk });
  });

  it('"Neu laden" keeps the cursor of a text file too', async () => {
    language = null;
    render(<Harness readOnly={false} />);
    await act(async () => {
      await useWorkspace.getState().openFile('Öffnen');
    });
    getSession(TAB)?.restoreSelection(200, 204);
    disk = TEXT.replace('wert_59 = 59', 'wert_59 = 1000');
    await act(async () => {
      await useWorkspace.getState().reloadExternal(TAB);
    });
    expect(getSession(TAB)?.text()).toBe(disk);
    expect(getSession(TAB)?.selection()).toEqual({ anchor: 200, head: 204 });
  });

  it('"Neu laden" can be undone: my version comes back', async () => {
    const { container } = render(<Harness readOnly={false} />);
    const session = await openCode();
    session.goToLine(1);
    session.insertText('# meine Stunde Arbeit\n');
    disk = 'von = "außen"\n';
    await act(async () => {
      await useWorkspace.getState().reloadExternal(TAB);
    });
    await waitFor(() => {
      expect(getCodeSession(TAB)?.text()).toBe(disk);
    });
    const root = container.querySelector<HTMLElement>('.pw-session');
    const view = root ? EditorView.findFromDOM(root) : null;
    expect(view).not.toBeNull();
    if (view) {
      undo(view);
    }
    expect(getCodeSession(TAB)?.text()).toBe(`# meine Stunde Arbeit\n${TEXT}`);
    // Mine again, and not what the file holds.
    const document = useWorkspace.getState().open[TAB];
    expect(document && hasUnsavedChanges(document)).toBe(true);
  });

  it('the open find bar goes on after "Neu laden"', async () => {
    render(<Harness readOnly={false} />);
    await openCode();
    act(() => {
      useFind.getState().open(TAB, false, 'wert_4');
    });
    expect(screen.getByTestId('find-count').textContent).toBe('1 von 11');
    disk = 'wert_4 = 1\nwert_4 = 2\n';
    await act(async () => {
      await useWorkspace.getState().reloadExternal(TAB);
    });
    await waitFor(() => {
      expect(getCodeSession(TAB)?.text()).toBe(disk);
    });
    expect(getCodeSession(TAB)?.searchResults().count).toBe(2);
    fireEvent.click(screen.getByTestId('find-next'));
    expect(getCodeSession(TAB)?.selectedText()).toBe('wert_4');
  });

  it('the accessible name follows "Speichern unter"', async () => {
    render(<Harness readOnly={false} />);
    await openCode();
    expect(screen.getByTestId('code-editor')).toHaveAttribute('aria-label', 'Schreibfläche: rechner.py');
    await act(async () => {
      await useWorkspace.getState().saveAs(TAB, 'Speichern unter');
    });
    expect(useWorkspace.getState().open[TAB]?.title).toBe('neu.py');
    expect(screen.getByTestId('code-editor')).toHaveAttribute('aria-label', 'Schreibfläche: neu.py');
  });

  it('while the library moves the code cannot be changed either', async () => {
    const { rerender } = render(<Harness readOnly={false} />);
    await openCode();
    rerender(<Harness readOnly />);
    expect(getCodeSession(TAB)?.isEditable()).toBe(false);
  });

  it('"Rückgängig" and "Wiederholen" of the menu work in a code tab', async () => {
    render(<Harness readOnly={false} />);
    const session = await openCode();
    session.insertText('x');
    expect(available('edit.undo')).toBe(true);
    const run = (id: string) => commands.find((command) => command.id === id)?.run();
    await run('edit.undo');
    expect(session.text()).toBe(TEXT);
    await run('edit.redo');
    expect(session.text()).toBe(`x${TEXT}`);
  });

  it('"Statistik" is offered only where it shows something', async () => {
    render(<Harness readOnly={false} />);
    await openCode();
    // The workbench draws the dialog only with statistics of the tab, and a code tab has none.
    expect(useStatistics.getState().byDocument[TAB]).toBeUndefined();
    expect(available('statistics.show')).toBe(false);
  });
});
