/**
 * Backups in the interface (section 21, ADR 0021): what is open is saved
 * first; restoring changes neither the old library nor the restored one;
 * long work can be cancelled.
 */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoticeBar } from '@/components/NoticeBar';
import { useLocale } from '@/i18n';
import { documentColumns } from '@/modules/documents/documentColumns';
import { setDocumentSource, useWorkspace } from '@/modules/documents/workspaceStore';
import { addTextSession } from '@/modules/editor/session';
import { useLibrary } from '@/modules/library/libraryStore';
import { useUi } from '@/modules/settings/uiStore';
import type { BackupOverview } from '@/types/generated/BackupOverview';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import type { LibraryStatus } from '@/types/generated/LibraryStatus';
import { BackupPreferences } from './BackupPreferences';
import { tellAutomaticBackup, useBackup } from './backupStore';

const ID = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';

const summary: DocumentSummary = {
  id: ID,
  title: 'Kapitel 1',
  format: 'md',
  sizeBytes: 0,
  createdAt: '2026-11-03T10:00:00.000Z',
  updatedAt: '2026-11-03T10:00:00.000Z',
  originalName: null,
  favoritedAt: null,
  lastOpenedAt: null,
  archivedAt: null,
  deletedAt: null,
};

const overview: BackupOverview = {
  target: '/home/a/ProjectWrite/backups',
  defaultTarget: true,
  missingTarget: null,
  sameDrive: false,
  automatic: true,
  keep: 7,
  running: false,
  lastBackupAt: null,
};

function open(displayPath: string): LibraryStatus {
  return {
    state: 'open',
    settingsNotice: null,
    library: {
      displayPath,
      name: 'ProjectWrite',
      location: { kind: 'local' },
      locationAccepted: true,
      journalMode: 'wal',
      schemaVersion: 12,
      documentCount: 1,
      notes: { migratedFrom: null, migrationBackup: null, orphanedFiles: 0, missingFiles: 0 },
    },
  };
}

/** A stand-in for Rust with two libraries: the old one and the restored one. */
function mockBackend() {
  const state = {
    current: 'alt' as 'alt' | 'wiederhergestellt',
    texts: { alt: 'Stand von heute', wiederhergestellt: 'Stand von gestern' },
    order: [] as string[],
    saveFails: false,
    onCommand: null as null | ((command: string) => void),
    missingNames: [] as string[],
    missingTarget: null as string | null,
    finishRestore: null as null | (() => void),
    cancelRestore: null as null | (() => void),
    channel: -1,
  };
  mockIPC((command, args) => {
    const request = (args as { request: Record<string, string> }).request;
    state.order.push(command);
    state.onCommand?.(command);
    switch (command) {
      case 'documents_list':
        return documentColumns([summary]);
      case 'document_read':
        return { document: summary, text: state.texts[state.current], readOnly: false };
      case 'document_save':
        if (state.saveFails) {
          throw { code: 'STORAGE_FULL', messageKey: 'error.storageFull' };
        }
        // Rust saves into the library that is open now.
        state.order.push(`document_save in ${state.current}`);
        state.texts[state.current] = request['text'] ?? '';
        return summary;
      case 'backup_overview':
        return { ...overview, missingTarget: state.missingTarget };
      case 'backup_create':
        return {
          createdAt: '2026-12-25T10:00:00.000Z',
          appVersion: '0.1.0',
          schemaVersion: 12,
          libraryId: ID,
          documents: 1,
          media: 0,
          bytes: 1,
          missing: state.missingNames.length,
          missingNames: state.missingNames,
        };
      case 'backup_restore':
        state.channel = (args as unknown as { onProgress: { id: number } }).onProgress.id;
        return new Promise<boolean>((resolve) => {
          state.finishRestore = () => {
            resolve(true);
          };
          state.cancelRestore = () => {
            resolve(false);
          };
        }).then((finished) => {
          if (!finished) {
            throw { code: 'BACKUP_CANCELLED', messageKey: 'error.backupCancelled' };
          }
          return { folder: '/home/a/ProjectWrite-Wiederherstellung' };
        });
      case 'backup_open_restored':
        state.current = 'wiederhergestellt';
        return open('/home/a/ProjectWrite-Wiederherstellung');
      case 'backup_cancel':
        state.cancelRestore?.();
        return true;
      default:
        return null;
    }
  });
  return state;
}

function type(text: string): void {
  setDocumentSource(ID, {
    saveRequest: () => ({ kind: 'text', text }),
    acceptLosses: () => undefined,
  });
  useWorkspace.getState().edit(ID);
}

beforeEach(() => {
  useLocale.setState({ locale: 'de' });
  useLibrary.setState({ status: open('/home/a/ProjectWrite') });
  useBackup.setState({ overview: null, error: null, progress: null, busy: false });
  useUi.setState({ notice: null });
});

afterEach(() => {
  clearMocks();
  vi.useRealTimers();
});

describe('backup', () => {
  it('saves what is still open before the backup starts (section 21, step 1)', async () => {
    const backend = mockBackend();
    await useWorkspace.getState().reset();
    await useWorkspace.getState().refresh();
    await useWorkspace.getState().openDocument(ID);
    type('Stand von heute, eben getippt');
    await useBackup.getState().create();
    const save = backend.order.indexOf('document_save');
    const backup = backend.order.indexOf('backup_create');
    expect(save, backend.order.join(', ')).toBeGreaterThanOrEqual(0);
    expect(save).toBeLessThan(backup);
    expect(useUi.getState().notice).toMatchObject({ tone: 'info', key: 'backup.done', details: [] });
  });

  it('names the document whose changes are not in the backup', async () => {
    const backend = mockBackend();
    await useWorkspace.getState().reset();
    await useWorkspace.getState().refresh();
    await useWorkspace.getState().openDocument(ID);
    type('Stand von heute, eben getippt');
    backend.saveFails = true;
    expect(await useBackup.getState().create()).toBe(true);
    // An error stays until it is closed.
    expect(useUi.getState().notice).toMatchObject({
      tone: 'error',
      key: 'backup.done',
      details: [{ key: 'backup.withoutUnsaved', params: { title: 'Kapitel 1' } }],
    });
  });

  it('names missing files and a target that is gone, in the notice and the settings', async () => {
    const backend = mockBackend();
    backend.missingNames = ['Verloren'];
    backend.missingTarget = '/media/a/STICK';
    render(<BackupPreferences />);
    expect((await screen.findByTestId('backup-target-missing')).textContent).toContain('/media/a/STICK');
    expect(screen.getByTestId('backup-reset-target')).toBeTruthy();
    await act(async () => {
      await useBackup.getState().create();
    });
    const details = [
      { key: 'backup.targetMissing', params: { target: '/media/a/STICK' } },
      { key: 'backup.missingFiles', params: { count: 1, names: 'Verloren' } },
    ];
    expect(useUi.getState().notice).toMatchObject({ tone: 'error', key: 'backup.done', details });

    // The automatic backup at start says the same, once.
    tellAutomaticBackup({
      missingTarget: '/media/a/STICK',
      missing: 1,
      missingNames: ['Verloren'],
      error: null,
    });
    const notice = useUi.getState().notice;
    expect(notice).toMatchObject({ tone: 'error', key: 'backup.automaticDone', details });
    render(<NoticeBar notice={notice} onClose={() => undefined} />);
    expect(screen.getByTestId('notice').textContent).toContain('Verloren');
  });

  it('never writes text of the old library into the restored one', async () => {
    const backend = mockBackend();
    await useWorkspace.getState().reset();
    await useWorkspace.getState().refresh();
    await useWorkspace.getState().openDocument(ID);

    const restoring = useBackup.getState().restore();
    await waitFor(() => {
      expect(backend.finishRestore).not.toBeNull();
    });
    // Restoring a large library takes minutes; the user goes on writing.
    type('Stand von heute, weitergeschrieben');
    backend.finishRestore?.();
    await restoring;
    // What the workbench does when another library is open (Workbench.tsx).
    await useWorkspace.getState().reset();

    expect(backend.texts.wiederhergestellt).toBe('Stand von gestern');
    expect(backend.texts.alt).toBe('Stand von heute, weitergeschrieben');
  });

  it('takes no input from before saving until the restore is over', async () => {
    const backend = mockBackend();
    await useWorkspace.getState().reset();
    await useWorkspace.getState().refresh();
    await useWorkspace.getState().openDocument(ID);
    const states: string[] = [];
    let editable = true;
    addTextSession({
      id: ID,
      destroy: () => undefined,
      isEditable: () => editable,
      setEditable: (value: boolean) => {
        editable = value;
      },
    } as never);
    type('Stand von heute, eben getippt');
    backend.onCommand = (command) => {
      states.push(`${command} ${editable ? 'editable' : 'held'}`);
    };
    const restoring = useBackup.getState().restore();
    await waitFor(() => {
      expect(backend.finishRestore).not.toBeNull();
    });
    backend.cancelRestore?.();
    await restoring;
    // Somebody typing all the time would otherwise keep the saving busy.
    expect(states).toContain('document_save held');
    expect(states).toContain('backup_restore held');
    expect(editable).toBe(true);
  });

  it('does not restore while a document cannot be saved, and says which one', async () => {
    const backend = mockBackend();
    await useWorkspace.getState().reset();
    await useWorkspace.getState().refresh();
    await useWorkspace.getState().openDocument(ID);
    type('Stand von heute, eben getippt');
    backend.saveFails = true;
    expect(await useBackup.getState().restore()).toBe(false);
    expect(backend.order).not.toContain('backup_restore');
    expect(useUi.getState().notice).toMatchObject({
      key: 'backup.restoreUnsaved',
      params: { title: 'Kapitel 1' },
    });
    expect(useBackup.getState().busy).toBe(false);
  });

  it('opens the restored library later when a document could not be saved meanwhile', async () => {
    const backend = mockBackend();
    await useWorkspace.getState().reset();
    await useWorkspace.getState().refresh();
    await useWorkspace.getState().openDocument(ID);
    const restoring = useBackup.getState().restore();
    await waitFor(() => {
      expect(backend.finishRestore).not.toBeNull();
    });
    type('Stand von heute, weitergeschrieben');
    backend.saveFails = true;
    backend.finishRestore?.();
    expect(await restoring).toBe(false);
    expect(backend.current).toBe('alt');
    expect(useWorkspace.getState().tabs).toEqual([ID]);
    expect(useUi.getState().notice).toMatchObject({
      key: 'backup.restoredNotOpened',
      params: { folder: '/home/a/ProjectWrite-Wiederherstellung' },
      details: [{ key: 'backup.notSaved', params: { title: 'Kapitel 1' } }],
    });

    backend.saveFails = false;
    useUi.getState().notice?.action?.run();
    await waitFor(() => {
      expect(useUi.getState().notice?.key).toBe('backup.restored');
    });
    expect(backend.texts).toEqual({
      alt: 'Stand von heute, weitergeschrieben',
      wiederhergestellt: 'Stand von gestern',
    });
  });

  it('stops restoring with "Abbrechen"', async () => {
    const backend = mockBackend();
    render(<BackupPreferences />);
    await screen.findByTestId('backup-preferences');
    let restoring: Promise<boolean> = Promise.resolve(true);
    act(() => {
      restoring = useBackup.getState().restore();
    });
    await waitFor(() => {
      expect(backend.channel).toBeGreaterThan(-1);
    });
    act(() => {
      const internals = (
        window as unknown as {
          __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void };
        }
      ).__TAURI_INTERNALS__;
      internals.runCallback(backend.channel, {
        message: { step: 'restoring', done: 64, total: 9000 },
        index: 0,
      });
    });
    const cancel = await screen.findByTestId('backup-cancel');
    act(() => {
      cancel.click();
    });
    await waitFor(() => {
      expect(backend.order).toContain('backup_cancel');
    });
    await act(async () => {
      await restoring;
    });
    expect(await restoring).toBe(false);
    expect(useBackup.getState().busy).toBe(false);
    expect(useUi.getState().notice).toMatchObject({ tone: 'info', key: 'backup.restoreCancelled' });
    expect(backend.order).not.toContain('backup_open_restored');
  });
});
