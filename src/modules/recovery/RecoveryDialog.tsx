/**
 * Stage 2, "Absturz" (ADR 0016, decision 9): after a start the drafts of
 * changes that were never saved are offered. Restoring a library document
 * keeps its current state as a version first (Rust); an external file opens
 * with the draft as an unsaved change; a draft whose file or document is gone,
 * or was converted since, becomes a new library document. "Später" keeps the drafts for the next start, also when
 * the user goes on writing in the same document (Rust puts them aside).
 */
import { useState } from 'react';
import { create } from 'zustand';
import { Dialog } from '@/components/Dialog';
import { errorText } from '@/components/errorText';
import { useLocale, useT, type MessageKey } from '@/i18n';
import { externalTabId, useWorkspace } from '@/modules/documents/workspaceStore';
import { call } from '@/services/ipc';
import type { CommandError } from '@/types/generated/CommandError';
import type { DraftEntry } from '@/types/generated/DraftEntry';
import type { DraftState } from '@/types/generated/DraftState';

interface RecoveryStore {
  entries: DraftEntry[];
  error: CommandError | null;
}

export const useRecovery = create<RecoveryStore>(() => ({ entries: [], error: null }));

/** Asks Rust for drafts to offer (after the library has opened). */
export async function offerRecovery(): Promise<void> {
  const result = await call('recovery_list', {});
  useRecovery.setState({ entries: result.ok ? result.value : [], error: null });
}

function done(key: string): void {
  useRecovery.setState((state) => ({ entries: state.entries.filter((entry) => entry.key !== key) }));
}

/** What several drafts have in common: the id of the document, or its file. */
function sourceOf(entry: DraftEntry): string {
  return entry.key.split('.', 1)[0] ?? entry.key;
}

/** Whether restoring creates a document instead of changing one. */
function becomesDocument(entry: DraftEntry): boolean {
  return entry.state === 'missing' || entry.state === 'converted';
}

async function restoreDocument(entry: DraftEntry): Promise<boolean> {
  const workspace = useWorkspace.getState();
  const source = sourceOf(entry);
  let restoredId = source;
  const restore = async () => {
    const result = await call('recovery_restore', { key: entry.key });
    if (!result.ok) {
      useRecovery.setState({ error: result.error });
      return false;
    }
    if (result.value.kind !== 'external') {
      workspace.addDocument(result.value.document);
      restoredId = result.value.document.id;
    }
    return true;
  };
  // What was typed in its tab since the start is saved first (a version).
  const restored = await (becomesDocument(entry) ? restore() : workspace.changeDocument(source, restore));
  return restored && workspace.openDocument(restoredId);
}

async function restoreFile(entry: DraftEntry): Promise<boolean> {
  const workspace = useWorkspace.getState();
  const result = await call('recovery_restore', { key: entry.key });
  if (!result.ok) {
    useRecovery.setState({ error: result.error });
    return false;
  }
  const restored = result.value;
  if (restored.kind !== 'external') {
    workspace.addDocument(restored.document);
    return workspace.openDocument(restored.document.id);
  }
  const { file, text, changed } = restored;
  if (!(await workspace.openExternal(file, { text, changed }))) {
    return false;
  }
  // The text is not in the file yet: the draft of the crash goes only when
  // the tab has one of its own.
  if (await workspace.saveDraft(externalTabId(file.id))) {
    await call('recovery_drop', { key: entry.key });
  }
  return true;
}

/** Restores one draft and shows it in a tab. */
export async function restoreDraft(entry: DraftEntry): Promise<boolean> {
  const restored = await (entry.external ? restoreFile(entry) : restoreDocument(entry));
  if (restored) {
    done(entry.key);
  }
  return restored;
}

/**
 * Restores all drafts. Of several texts of a document the newest comes last,
 * the others are versions then. A file has no versions: only its newest text
 * goes into the tab, the others stay in the list.
 */
export async function restoreAllDrafts(): Promise<void> {
  const files = new Set<string>();
  // The list has the newest draft first.
  const chosen = useRecovery.getState().entries.filter((entry) => {
    if (!entry.external || becomesDocument(entry)) {
      return true;
    }
    const first = !files.has(sourceOf(entry));
    files.add(sourceOf(entry));
    return first;
  });
  for (const entry of chosen.reverse()) {
    await restoreDraft(entry);
  }
}

export async function dropDraft(entry: DraftEntry): Promise<void> {
  const result = await call('recovery_drop', { key: entry.key });
  if (result.ok) {
    done(entry.key);
  } else {
    useRecovery.setState({ error: result.error });
  }
}

/** What has happened to the document or file since the draft. */
const DOCUMENT_HINTS: Record<DraftState, MessageKey | null> = {
  same: null,
  changed: 'recovery.documentChanged',
  trashed: 'recovery.documentTrashed',
  converted: 'recovery.documentConverted',
  missing: 'recovery.documentMissing',
};
const FILE_HINTS: Record<DraftState, MessageKey | null> = {
  ...DOCUMENT_HINTS,
  same: 'recovery.externalFile',
  changed: 'recovery.fileChanged',
  missing: 'recovery.fileMissing',
};

const BUTTON = 'text-ui inline-flex h-7 items-center rounded-pw px-3';

export function RecoveryDialog() {
  const t = useT();
  const locale = useLocale((state) => state.locale);
  const entries = useRecovery((state) => state.entries);
  const error = useRecovery((state) => state.error);
  const [busy, setBusy] = useState(false);
  if (entries.length === 0) {
    return null;
  }
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium' });
  const later = () => {
    useRecovery.setState({ entries: [], error: null });
  };
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    await action();
    setBusy(false);
  };
  const dropAll = async () => {
    for (const entry of [...useRecovery.getState().entries]) {
      await dropDraft(entry);
    }
  };
  return (
    <Dialog title={t('recovery.title')} onClose={later} testId="recovery-dialog" width="w-[min(620px,94vw)]">
      <p className="text-ui">{t('recovery.text')}</p>
      <ul className="mt-3 flex flex-col gap-2">
        {entries.map((entry) => {
          const hint = (entry.external ? FILE_HINTS : DOCUMENT_HINTS)[entry.state];
          return (
            <li
              key={entry.key}
              className="text-ui flex items-center gap-3 rounded-pw border border-muted/40 px-3 py-2"
              data-draft={entry.key}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{entry.title}</p>
                <p className="text-muted">
                  {t('recovery.changedAt', { date: dateTime.format(new Date(entry.updatedAt)) })}
                  {hint ? ` · ${t(hint)}` : ''}
                </p>
              </div>
              <button
                type="button"
                className={`${BUTTON} bg-accent font-medium text-surface`}
                data-choice="restore"
                disabled={busy}
                onClick={() => void run(() => restoreDraft(entry))}
              >
                {t('recovery.restore')}
              </button>
              <button
                type="button"
                className={`${BUTTON} border border-muted`}
                data-choice="drop"
                disabled={busy}
                onClick={() => void run(() => dropDraft(entry))}
              >
                {t('recovery.drop')}
              </button>
            </li>
          );
        })}
      </ul>
      {error ? (
        <p role="alert" className="text-ui mt-2 text-danger">
          {errorText(t, error)}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" className={`${BUTTON} border border-muted`} disabled={busy} onClick={later}>
          {t('recovery.later')}
        </button>
        {entries.length > 1 ? (
          <>
            <button
              type="button"
              className={`${BUTTON} border border-danger text-danger`}
              disabled={busy}
              onClick={() => void run(dropAll)}
            >
              {t('recovery.dropAll')}
            </button>
            <button
              type="button"
              className={`${BUTTON} bg-accent font-medium text-surface`}
              disabled={busy}
              data-choice="restoreAll"
              onClick={() => void run(restoreAllDrafts)}
            >
              {t('recovery.restoreAll')}
            </button>
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
