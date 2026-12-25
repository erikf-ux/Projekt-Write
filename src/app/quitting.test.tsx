/** Quitting: what is asked, what is claimed and what is kept. */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePrompt } from '@/components/prompt/promptStore';
import { useLocale } from '@/i18n';
import { externalTabId, setDocumentSource, useWorkspace } from '@/modules/documents/workspaceStore';
import { useUi } from '@/modules/settings/uiStore';
import { ClosePrompt } from './ClosePrompt';
import { requestQuit } from './lifecycle';

const ID = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
const FILE = '0123456789abcdef0123456789abcdef';
const TAB = externalTabId(FILE);
const calls: { command: string; request: Record<string, unknown> }[] = [];
/** How often a command fails; `Infinity`: always. */
const failures = new Map<string, number>();
const initialUi = useUi.getState();

/** The text of a tab changed. */
function type(id: string, text: string): void {
  setDocumentSource(id, { saveRequest: () => ({ kind: 'text', text }), acceptLosses: () => undefined });
  useWorkspace.getState().edit(id);
}

async function answer(choice: string): Promise<void> {
  await vi.waitFor(() => {
    expect(usePrompt.getState().queue).toHaveLength(1);
  });
  usePrompt.getState().answer(choice);
}

/** What the app told Rust about closing. */
function closing(): unknown[] {
  return calls
    .filter(({ command }) => command === 'ui_close_response')
    .map(({ request }) => request['close']);
}

describe('quitting', () => {
  beforeEach(async () => {
    calls.length = 0;
    failures.clear();
    useLocale.setState({ locale: 'de' });
    mockIPC((command, args) => {
      const { request } = args as { request: Record<string, unknown> };
      calls.push({ command, request });
      const left = failures.get(command) ?? 0;
      if (left > 0) {
        failures.set(command, left - 1);
        throw { code: 'FILE_SYSTEM', messageKey: 'error.fileSystem' };
      }
      switch (command) {
        case 'external_read':
          return {
            text: 'Alt',
            encoding: 'utf8',
            lineEnding: 'lf',
            mixedLineEndings: false,
            readOnly: false,
            newerFormat: false,
          };
        case 'external_save':
          return 'saved';
        case 'external_recent':
          return [];
        case 'document_read':
          return { document: { id: ID, title: 'Roman', format: 'txt' }, text: 'Alt', readOnly: false };
        case 'document_save':
          return { id: ID, title: 'Roman', format: 'txt' };
        default:
          return null;
      }
    });
    await useWorkspace.getState().reset();
  });

  afterEach(() => {
    cleanup();
    clearMocks();
    usePrompt.setState({ queue: [] });
    useUi.setState(initialUi, true);
    useWorkspace.setState({ tabs: [], open: {}, active: null, documents: [], lastError: null });
  });

  it.each(['save', 'discard'])('closes after "%s" for the file that failed before', async (choice) => {
    useUi.setState({ state: { settings: { autosaveExternal: true } } as never });
    await useWorkspace.getState().openExternal({
      id: FILE,
      name: 'Brief.txt',
      folder: '/home/a',
      format: 'txt',
      language: null,
      size: 3,
      large: false,
    });
    type(TAB, 'Neu');
    // The automatic save fails once (a scanner holds the file).
    failures.set('external_save', 1);
    const quitting = requestQuit();
    await answer(choice);
    await quitting;
    expect(usePrompt.getState().queue).toEqual([]);
    expect(useUi.getState().closePrompt).toBe(false);
    expect(closing()).toEqual([true]);
  });

  it('names what could not be saved and keeps it for the next start', async () => {
    await useWorkspace.getState().openDocument(ID);
    type(ID, 'Neu');
    failures.set('document_save', Infinity);
    await requestQuit();
    expect(closing()).toEqual([]);
    expect(useUi.getState().closePrompt).toBe(true);
    render(<ClosePrompt />);
    const text = screen.getByTestId('close-prompt').textContent;
    expect(text).toContain('Roman');
    expect(text).toContain('wird beim nächsten Start zum Wiederherstellen angeboten');
    expect(text).not.toContain('verloren');
    fireEvent.click(screen.getByText('Trotzdem beenden'));
    await vi.waitFor(() => {
      expect(closing()).toEqual([true]);
    });
    const drafts = calls.filter(({ command }) => command.startsWith('recovery_'));
    expect(drafts.at(-1)).toMatchObject({ command: 'recovery_write', request: { target: { id: ID } } });
  });

  it('says that the text is lost when not even the draft can be written', async () => {
    await useWorkspace.getState().openDocument(ID);
    type(ID, 'Neu');
    failures.set('document_save', Infinity);
    failures.set('recovery_write', Infinity);
    await requestQuit();
    render(<ClosePrompt />);
    const text = screen.getByTestId('close-prompt').textContent;
    expect(text).toContain('Roman');
    expect(text).toContain('gehen diese Änderungen verloren');
    expect(text).not.toContain('beim nächsten Start');
  });
});
