/**
 * Backups in the interface (Phase 10, section 21, ADR 0021): the overview
 * of the settings, "Backup erstellen" with progress, "Backup prüfen" and
 * the restore of stage 5 "Backup".
 */
import { create } from 'zustand';
import { translate, useLocale } from '@/i18n';
import { saveSessionNow, startSessionTracking, stopSessionTracking } from '@/modules/documents/sessionTabs';
import { holdInput, useWorkspace } from '@/modules/documents/workspaceStore';
import { useLibrary } from '@/modules/library/libraryStore';
import { type Notice, useUi } from '@/modules/settings/uiStore';
import { call, callWithProgress } from '@/services/ipc';
import type { AutomaticBackup } from '@/types/generated/AutomaticBackup';
import type { BackupOverview } from '@/types/generated/BackupOverview';
import type { BackupProgress } from '@/types/generated/BackupProgress';
import type { CommandError } from '@/types/generated/CommandError';

const t = (key: Parameters<typeof translate>[1]) => translate(useLocale.getState().locale, key);

/**
 * Saves the open documents of the library; the first one that cannot be
 * saved is the answer. External files do not matter here: they are not in
 * the library, and their tabs stay.
 */
async function saveDocuments(): Promise<{ id: string; title: string } | null> {
  await useWorkspace.getState().flushAll();
  const { tabs, open } = useWorkspace.getState();
  return (
    tabs
      .flatMap((id) => open[id] ?? [])
      .find((document) => !document.external && document.state !== 'saved') ?? null
  );
}

/** What is not in a backup, or not where the user wants it. */
function remarks(about: {
  target?: string | null | undefined;
  missing: number;
  missingNames: string[];
}): NonNullable<Notice['details']> {
  const details: NonNullable<Notice['details']> = [];
  if (about.target) {
    details.push({ key: 'backup.targetMissing', params: { target: about.target } });
  }
  if (about.missing > 0) {
    const names = about.missingNames.join(', ');
    details.push({
      key: 'backup.missingFiles',
      params: {
        count: about.missing,
        names: about.missing > about.missingNames.length ? `${names}, …` : names,
      },
    });
  }
  return details;
}

/** The automatic backup at start needs attention (once, from Rust). */
export function tellAutomaticBackup(result: AutomaticBackup): void {
  useUi.getState().showNotice({
    tone: 'error',
    key: result.error ? 'backup.automaticFailed' : 'backup.automaticDone',
    ...(result.error ? { error: result.error } : {}),
    details: remarks({
      // A backup that failed lies nowhere.
      target: result.error ? null : result.missingTarget,
      missing: result.missing,
      missingNames: result.missingNames,
    }),
  });
}

interface BackupStore {
  overview: BackupOverview | null;
  error: CommandError | null;
  /** A backup, check or restore in progress. */
  progress: BackupProgress | null;
  busy: boolean;
  load: () => Promise<void>;
  chooseTarget: () => Promise<void>;
  resetTarget: () => Promise<void>;
  setOptions: (options: { automatic?: boolean; keep?: number }) => Promise<void>;
  create: () => Promise<boolean>;
  cancel: () => Promise<void>;
  check: () => Promise<boolean>;
  restore: () => Promise<boolean>;
  /** Opens the restored library; what is open in the old one is saved first. */
  openRestored: (folder: string) => Promise<boolean>;
}

export const useBackup = create<BackupStore>((set, get) => {
  const apply = (result: Awaited<ReturnType<typeof call<'backup_overview'>>>) => {
    if (result.ok) {
      set({ overview: result.value, error: null });
    } else {
      set({ error: result.error });
    }
  };
  const onProgress = (progress: BackupProgress) => {
    set({ progress });
  };
  return {
    overview: null,
    error: null,
    progress: null,
    busy: false,

    load: async () => {
      apply(await call('backup_overview', {}));
    },

    chooseTarget: async () => {
      const result = await call('backup_choose_target', { title: t('backup.chooseTarget') });
      if (result.ok) {
        if (result.value) {
          set({ overview: result.value, error: null });
        }
      } else {
        set({ error: result.error });
      }
    },

    resetTarget: async () => {
      apply(await call('backup_reset_target', {}));
    },

    setOptions: async (options) => {
      apply(await call('backup_set_options', options));
    },

    create: async () => {
      if (get().busy) {
        return false;
      }
      set({ busy: true, progress: null, error: null });
      useUi.getState().showNotice({ tone: 'info', key: 'backup.running' });
      // Section 21, step 1: what is typed belongs into the backup.
      const unsaved = await saveDocuments();
      const result = await callWithProgress('backup_create', {}, onProgress);
      set({ busy: false, progress: null });
      await get().load();
      if (!result.ok) {
        useUi
          .getState()
          .showNotice(
            result.error.code === 'BACKUP_CANCELLED'
              ? { tone: 'info', key: 'backup.cancelled' }
              : { tone: 'error', key: 'backup.failed', error: result.error },
          );
        return false;
      }
      const details = remarks({ target: get().overview?.missingTarget, ...result.value });
      if (unsaved) {
        details.push({ key: 'backup.withoutUnsaved', params: { title: unsaved.title } });
      }
      useUi.getState().showNotice({
        // What is not in the backup must not disappear after a few seconds.
        tone: details.length > 0 ? 'error' : 'info',
        key: 'backup.done',
        params: { documents: result.value.documents, media: result.value.media },
        details,
      });
      return true;
    },

    cancel: async () => {
      await call('backup_cancel', {});
    },

    check: async () => {
      if (get().busy) {
        return false;
      }
      set({ busy: true, progress: null });
      const result = await callWithProgress('backup_check', { title: t('command.backup.check') }, onProgress);
      set({ busy: false, progress: null });
      if (!result.ok) {
        useUi
          .getState()
          .showNotice(
            result.error.code === 'BACKUP_CANCELLED'
              ? { tone: 'info', key: 'backup.checkCancelled' }
              : { tone: 'error', key: 'backup.checkFailed', error: result.error },
          );
        return false;
      }
      if (!result.value) {
        return false;
      }
      const details = remarks(result.value);
      useUi.getState().showNotice({
        tone: details.length > 0 ? 'error' : 'info',
        key: 'backup.checkPassed',
        params: {
          documents: result.value.documents,
          media: result.value.media,
          date: result.value.createdAt.slice(0, 10),
        },
        details,
      });
      return true;
    },

    restore: async () => {
      if (get().busy) {
        return false;
      }
      set({ busy: true, progress: null });
      // Held before saving: with somebody typing all the time, saving would
      // never be done. What is typed now would be missing in the restored
      // library anyway.
      const release = holdInput(useWorkspace.getState().tabs);
      let told = false;
      try {
        const unsaved = await saveDocuments();
        if (unsaved) {
          useWorkspace.getState().activate(unsaved.id);
          useUi.getState().showNotice({
            tone: 'error',
            key: 'backup.restoreUnsaved',
            params: { title: unsaved.title },
          });
          return false;
        }
        const result = await callWithProgress(
          'backup_restore',
          { fileTitle: t('backup.restoreFile'), folderTitle: t('backup.restoreFolder') },
          (progress) => {
            if (!told) {
              told = true;
              useUi.getState().showNotice({ tone: 'info', key: 'backup.restoring' });
            }
            onProgress(progress);
          },
        );
        if (!result.ok) {
          useUi
            .getState()
            .showNotice(
              result.error.code === 'BACKUP_CANCELLED'
                ? { tone: 'info', key: 'backup.restoreCancelled' }
                : { tone: 'error', key: 'backup.restoreFailed', error: result.error },
            );
          return false;
        }
        return result.value ? await get().openRestored(result.value.folder) : false;
      } finally {
        release();
        set({ busy: false, progress: null });
      }
    },

    openRestored: async (folder) => {
      // From here to the last tab closed nothing can be typed: Rust writes
      // into the library that is open, and its documents have the same IDs.
      const release = holdInput(useWorkspace.getState().tabs);
      const notOpened = (reason: Pick<Notice, 'error' | 'details'>) => {
        useUi.getState().showNotice({
          tone: 'error',
          key: 'backup.restoredNotOpened',
          params: { folder },
          ...reason,
          action: {
            labelKey: 'backup.openRestored',
            run: () => {
              void get().openRestored(folder);
            },
          },
        });
        return false;
      };
      try {
        const unsaved = await saveDocuments();
        if (unsaved) {
          useWorkspace.getState().activate(unsaved.id);
          return notOpened({
            details: [{ key: 'backup.notSaved', params: { title: unsaved.title } }],
          });
        }
        const wasOpen = useLibrary.getState().status?.state === 'open';
        if (wasOpen) {
          await saveSessionNow();
          stopSessionTracking();
        }
        const result = await call('backup_open_restored', {});
        if (!result.ok) {
          if (wasOpen) {
            startSessionTracking();
          }
          return notOpened({ error: result.error });
        }
        // The restored library is the open one now; the old one stays. Its
        // tabs close before anything can be typed into them again.
        await useWorkspace.getState().reset();
        useLibrary.setState({ status: result.value });
      } finally {
        release();
      }
      useUi.getState().showNotice({ tone: 'info', key: 'backup.restored' });
      await get().load();
      return true;
    },
  };
});
