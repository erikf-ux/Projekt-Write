import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocale } from '@/i18n';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { useUi } from '@/modules/settings/uiStore';
import type { CommandError } from '@/types/generated/CommandError';
import { comparisonText, HistoryDialog, useHistory } from './HistoryDialog';

const ID = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
const VERSION = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';

const initial = useWorkspace.getState();
/** Commands that fail, with their error. */
const failing = new Map<string, CommandError>();

describe('HistoryDialog', () => {
  beforeEach(() => {
    useLocale.setState({ locale: 'de' });
    mockIPC((command) => {
      const error = failing.get(command);
      if (error) {
        throw error;
      }
      switch (command) {
        case 'document_versions':
          return [
            {
              id: VERSION,
              documentId: ID,
              kind: 'named',
              name: 'Erste Fassung',
              format: 'md',
              sizeBytes: 20,
              createdAt: '2026-11-05T09:00:00.000Z',
            },
          ];
        case 'document_version_text':
          return {
            version: {
              id: VERSION,
              documentId: ID,
              kind: 'named',
              name: 'Erste Fassung',
              format: 'md',
              sizeBytes: 20,
              createdAt: '2026-11-05T09:00:00.000Z',
            },
            text: 'Kapitel\nAlter Satz.\nEnde\n',
          };
        case 'document_read':
          return {
            document: { id: ID, title: 'Roman', format: 'md' },
            text: 'Kapitel\nNeuer Satz.\nEnde\n',
            readOnly: false,
          };
        case 'document_version_restore':
          return { id: ID, title: 'Roman', format: 'md' };
        case 'document_opened':
          return null;
        default:
          throw new Error(`unexpected ${command}`);
      }
    });
  });

  afterEach(() => {
    cleanup();
    clearMocks();
    failing.clear();
    useUi.setState({ notice: null });
    useHistory.setState({ documentId: null, naming: null });
    useWorkspace.setState(initial, true);
  });

  it('compares a version with the current state side by side and restores it', async () => {
    const restoreVersion = vi.fn(() => Promise.resolve(true));
    useWorkspace.setState({ restoreVersion });
    useHistory.getState().open(ID);
    render(<HistoryDialog />);
    await waitFor(() => {
      expect(screen.getByTestId('history-table')).toBeTruthy();
    });
    expect(screen.getByTestId('history-counts').textContent).toBe('1 Zeilen entfernt, 1 hinzugefügt');
    const removed = document.querySelector('[data-line="removed"]');
    const added = document.querySelector('[data-line="added"]');
    expect(removed?.textContent).toContain('Alter Satz.');
    expect(added?.textContent).toContain('Neuer Satz.');
    const left = screen.getByTestId<HTMLSelectElement>('history-left');
    expect(left.selectedOptions[0]?.textContent).toContain('Erste Fassung');
    fireEvent.click(screen.getByTestId('history-restore'));
    await waitFor(() => {
      expect(restoreVersion).toHaveBeenCalledWith(ID, VERSION);
    });
    await waitFor(() => {
      expect(useHistory.getState().documentId).toBeNull();
    });
  });

  it('is offered when the file of a document is missing, and brings the document back', async () => {
    failing.set('document_read', {
      code: 'DOCUMENT_FILE_MISSING',
      messageKey: 'error.documentFileMissing',
    });
    render(<HistoryDialog />);
    expect(await useWorkspace.getState().openDocument(ID)).toBe(false);
    const notice = useUi.getState().notice;
    expect(notice?.error?.code).toBe('DOCUMENT_FILE_MISSING');
    expect(useWorkspace.getState().tabs).toEqual([]);
    act(() => {
      notice?.action?.run();
    });
    // The version shows although there is nothing to compare it with.
    await waitFor(() => {
      expect(screen.getByTestId('history-table').textContent).toContain('Alter Satz.');
    });
    expect(screen.getByRole('alert').textContent).toBe('Die Datei des Dokuments fehlt in der Bibliothek.');
    failing.clear();
    fireEvent.click(screen.getByTestId('history-restore'));
    await waitFor(() => {
      expect(useWorkspace.getState().active).toBe(ID);
    });
    expect(useHistory.getState().documentId).toBeNull();
  });

  it('compares rich text as Markdown', () => {
    const content = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Fett', marks: [{ type: 'bold' }] }] }],
    });
    expect(comparisonText('pwrite', content)).toBe('**Fett**\n');
    expect(comparisonText('txt', 'roh')).toBe('roh');
  });
});
