/**
 * The check of the whole database runs in the background 10 s after a
 * library opens (ADR 0020, decision 14). Until Phase 17 its outcome went
 * only into the log; now the interface asks for it and says when it failed
 * (with the offer to restore from the last backup, stage 5) or when the
 * search index had to be rebuilt.
 */
import { useBackup } from '@/modules/backup/backupStore';
import { useUi } from '@/modules/settings/uiStore';
import { call } from '@/services/ipc';

/** First question after opening: the check starts after 10 s. */
export const FIRST_ASK_MS = 12_000;
/** Then again until it is done. */
export const ASK_EVERY_MS = 5_000;
/** A check of a large library may take minutes; asking stops after this. */
export const STOP_ASKING_MS = 10 * 60_000;

let watching: ReturnType<typeof setTimeout> | null = null;

/** Stops asking (another library opens, or the window goes). */
export function stopWatchingDatabaseCheck(): void {
  if (watching !== null) {
    clearTimeout(watching);
    watching = null;
  }
}

/** Asks for the outcome of the check of the library that just opened. */
export function watchDatabaseCheck(): void {
  stopWatchingDatabaseCheck();
  const started = Date.now();
  const ask = async () => {
    watching = null;
    const result = await call('library_database_check', {});
    if (!result.ok) {
      return;
    }
    switch (result.value) {
      case 'pending':
        if (Date.now() - started < STOP_ASKING_MS) {
          watching = setTimeout(() => void ask(), ASK_EVERY_MS);
        }
        return;
      case 'passed':
        return;
      case 'repairedSearchIndex':
        useUi.getState().showNotice({ tone: 'info', key: 'library.check.repaired' });
        return;
      case 'failed':
        useUi.getState().showNotice({
          tone: 'error',
          key: 'library.check.failed',
          action: {
            labelKey: 'library.check.restore',
            run: () => {
              void useBackup.getState().restore();
            },
          },
        });
        return;
    }
  };
  watching = setTimeout(() => void ask(), FIRST_ASK_MS);
}
