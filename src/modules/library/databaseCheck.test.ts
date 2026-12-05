/** The outcome of the background database check in the interface (Phase 17). */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBackup } from '@/modules/backup/backupStore';
import { useUi } from '@/modules/settings/uiStore';
import {
  ASK_EVERY_MS,
  FIRST_ASK_MS,
  STOP_ASKING_MS,
  stopWatchingDatabaseCheck,
  watchDatabaseCheck,
} from './databaseCheck';

function answer(...states: string[]): { asked: () => number } {
  let count = 0;
  mockIPC((command) => {
    if (command === 'library_database_check') {
      const state = states[Math.min(count, states.length - 1)];
      count += 1;
      return state;
    }
    return null;
  });
  return { asked: () => count };
}

describe('the database check in the interface', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useUi.setState({ notice: null });
  });

  afterEach(() => {
    stopWatchingDatabaseCheck();
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearMocks();
  });

  it('asks after the check has started and again while it runs; says nothing when it passes', async () => {
    const ipc = answer('pending', 'pending', 'passed');
    watchDatabaseCheck();
    await vi.advanceTimersByTimeAsync(FIRST_ASK_MS - 1);
    expect(ipc.asked()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(ipc.asked()).toBe(1);
    await vi.advanceTimersByTimeAsync(ASK_EVERY_MS * 5);
    expect(ipc.asked()).toBe(3);
    expect(useUi.getState().notice).toBeNull();
  });

  it('offers the restore from the last backup when the check fails', async () => {
    answer('failed');
    const restore = vi.spyOn(useBackup.getState(), 'restore').mockResolvedValue(true);
    watchDatabaseCheck();
    await vi.advanceTimersByTimeAsync(FIRST_ASK_MS);
    const notice = useUi.getState().notice;
    expect(notice).toMatchObject({ tone: 'error', key: 'library.check.failed' });
    expect(notice?.action?.labelKey).toBe('library.check.restore');
    notice?.action?.run();
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('says when the search index had to be rebuilt', async () => {
    answer('repairedSearchIndex');
    watchDatabaseCheck();
    await vi.advanceTimersByTimeAsync(FIRST_ASK_MS);
    expect(useUi.getState().notice).toMatchObject({ tone: 'info', key: 'library.check.repaired' });
  });

  it('stops asking when another library opens, and after ten minutes', async () => {
    const ipc = answer('pending');
    watchDatabaseCheck();
    stopWatchingDatabaseCheck();
    await vi.advanceTimersByTimeAsync(FIRST_ASK_MS * 2);
    expect(ipc.asked()).toBe(0);

    watchDatabaseCheck();
    await vi.advanceTimersByTimeAsync(STOP_ASKING_MS + FIRST_ASK_MS);
    const asked = ipc.asked();
    await vi.advanceTimersByTimeAsync(ASK_EVERY_MS * 10);
    expect(ipc.asked()).toBe(asked);
  });
});
