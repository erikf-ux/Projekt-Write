import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLocale } from '@/i18n';
import { externalTabId, useWorkspace } from '@/modules/documents/workspaceStore';
import { closeSession } from '@/modules/editor/session';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import type { DraftEntry } from '@/types/generated/DraftEntry';
import type { RestoredDraft } from '@/types/generated/RestoredDraft';
import { RecoveryDialog, useRecovery } from './RecoveryDialog';

const ID = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
const OTHER = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const FILE = 'a'.repeat(32);
const TAB = externalTabId(FILE);
const FILE_KEY = `ext-${FILE}`;

const initial = useWorkspace.getState();

let calls: [command: string, request: Record<string, unknown>][] = [];
let restored: RestoredDraft;

function summary(id: string): DocumentSummary {
  return {
    id,
    title: 'Roman',
    format: 'md',
    sizeBytes: 0,
    createdAt: '2026-11-05T09:00:00.000Z',
    updatedAt: '2026-11-05T09:00:00.000Z',
    originalName: null,
    favoritedAt: null,
    lastOpenedAt: null,
    archivedAt: null,
    deletedAt: null,
  };
}

function entry(change: Partial<DraftEntry>): DraftEntry {
  return {
    key: ID,
    external: false,
    title: 'Roman',
    format: 'md',
    updatedAt: '2026-11-05T09:00:00.000Z',
    state: 'same',
    ...change,
  };
}

function offer(entries: DraftEntry[]): void {
  useRecovery.setState({ entries, error: null });
  render(<RecoveryDialog />);
}

function restore(key: string): void {
  const button = document.querySelector(`[data-draft="${key}"] [data-choice="restore"]`);
  fireEvent.click(button as HTMLElement);
}

describe('RecoveryDialog', () => {
  beforeEach(() => {
    calls = [];
    useLocale.setState({ locale: 'de' });
    mockIPC((command, args) => {
      const request = (args as { request?: Record<string, unknown> }).request ?? {};
      calls.push([command, request]);
      switch (command) {
        case 'recovery_restore':
          return restored;
        case 'document_read':
          return { document: summary(String(request['id'])), text: 'Text\n', readOnly: false };
        case 'external_read':
          return {
            text: 'Freitag\n',
            encoding: 'utf8',
            lineEnding: 'lf',
            mixedLineEndings: false,
            readOnly: false,
            newerFormat: false,
          };
        default:
          return null;
      }
    });
  });

  afterEach(() => {
    cleanup();
    clearMocks();
    closeSession(ID);
    closeSession(TAB);
    useRecovery.setState({ entries: [], error: null });
    useWorkspace.setState(initial, true);
  });

  it('says what has happened to each document since the draft', () => {
    offer([
      entry({ key: ID }),
      entry({ key: `${ID}.1`, state: 'changed' }),
      entry({ key: `${ID}.2`, state: 'trashed' }),
      entry({ key: `${ID}.3`, state: 'converted' }),
      entry({ key: `${ID}.4`, state: 'missing' }),
      entry({ key: FILE_KEY, external: true }),
      entry({ key: `${FILE_KEY}.1`, external: true, state: 'changed' }),
      entry({ key: `${FILE_KEY}.2`, external: true, state: 'missing' }),
    ]);
    const hints = [...document.querySelectorAll('[data-draft] .text-muted')].map(
      (line) => line.textContent.split(' · ')[1],
    );
    expect(hints).toEqual([
      undefined,
      'Dokument wurde danach geändert',
      'Dokument liegt im Papierkorb und kommt dabei zurück',
      'Dokument wurde danach umgewandelt, wird als neues Dokument wiederhergestellt',
      'Dokument nicht mehr vorhanden, wird als neues Dokument wiederhergestellt',
      'externe Datei',
      'externe Datei, wurde danach geändert',
      'Datei nicht mehr vorhanden, wird als Bibliotheksdokument wiederhergestellt',
    ]);
  });

  it('asks before the text of a crash replaces a file that was changed after it', async () => {
    const file = {
      id: FILE,
      name: 'Brief.txt',
      folder: '/home/a',
      format: 'txt',
      language: null,
      size: 5,
      large: false,
    } as const;
    restored = { kind: 'external', file, text: 'Montag\nein Satz mehr\n', changed: true };
    offer([entry({ key: FILE_KEY, external: true, state: 'changed' })]);
    restore(FILE_KEY);
    await waitFor(() => {
      expect(useRecovery.getState().entries).toEqual([]);
    });
    const tab = useWorkspace.getState().open[TAB];
    expect(tab?.loadedText).toBe('Montag\nein Satz mehr\n');
    expect(tab?.external?.outside).toBe('changed');
    // Nothing is written before the question is answered.
    expect(await useWorkspace.getState().save(TAB)).toBe(false);
    expect(calls.map(([command]) => command)).not.toContain('external_save');
  });

  it('shows the new document and leaves the converted one alone', async () => {
    useWorkspace.setState({ documents: [summary(ID)] });
    await useWorkspace.getState().openDocument(ID);
    const before = useWorkspace.getState().open[ID];
    restored = { kind: 'created', document: summary(OTHER) };
    offer([entry({ state: 'converted' })]);
    restore(ID);
    await waitFor(() => {
      expect(useRecovery.getState().entries).toEqual([]);
    });
    expect(useWorkspace.getState().active).toBe(OTHER);
    expect(useWorkspace.getState().open[ID]).toEqual(before);
    expect(screen.queryByTestId('recovery-dialog')).toBeNull();
  });

  it('takes a document out of the trash with its text', async () => {
    useWorkspace.setState({ trash: [{ ...summary(ID), deletedAt: '2026-11-05T10:00:00.000Z' }] });
    restored = { kind: 'library', document: summary(ID) };
    offer([entry({ state: 'trashed' })]);
    restore(ID);
    await waitFor(() => {
      expect(useRecovery.getState().entries).toEqual([]);
    });
    expect(useWorkspace.getState().active).toBe(ID);
    expect(useWorkspace.getState().trash).toEqual([]);
    expect(useWorkspace.getState().documents.map((document) => document.id)).toEqual([ID]);
  });
});
