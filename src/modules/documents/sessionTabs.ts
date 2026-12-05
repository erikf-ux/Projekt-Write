/**
 * Stage 1, "Sitzung" (ADR 0016, decision 10): the open tabs, the active tab
 * and each tab's view and selection are saved in Rust 2 s after the tabs
 * change and before quitting, and opened again at the next start with the
 * same library. Saving starts only after the restore, so the empty
 * workbench of a start never overwrites the last session.
 */
import { getSession } from '@/modules/editor/session';
import { call } from '@/services/ipc';
import type { SessionTabRequest } from '@/types/generated/SessionTabRequest';
import type { TabView } from '@/types/generated/TabView';
import { externalTabId, useWorkspace } from './workspaceStore';

export const SESSION_SAVE_DELAY_MS = 2000;

interface PendingSelection {
  anchor: number;
  head: number;
  view: TabView;
}

const pending = new Map<string, PendingSelection>();
let tracking = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let unsubscribe: (() => void) | null = null;

/** The selection to put back once the editor of a tab exists. */
export function takePendingSelection(id: string): PendingSelection | undefined {
  const selection = pending.get(id);
  pending.delete(id);
  return selection;
}

function tabRequests(): { tabs: SessionTabRequest[]; active: number | null } {
  const { tabs, open, active } = useWorkspace.getState();
  const requests: SessionTabRequest[] = [];
  let activeIndex: number | null = null;
  for (const id of tabs) {
    const document = open[id];
    if (!document) {
      continue;
    }
    const waiting = pending.get(id);
    let selection = waiting ?? { anchor: 1, head: 1 };
    const session = getSession(id);
    if (session && !waiting) {
      try {
        selection = session.selection();
      } catch {
        // A session without editor keeps the default.
      }
    }
    if (id === active) {
      activeIndex = requests.length;
    }
    requests.push({
      target: document.external
        ? { kind: 'external', id: document.external.fileId }
        : { kind: 'library', id },
      anchor: selection.anchor,
      head: selection.head,
      view: waiting?.view ?? document.view,
    });
  }
  return { tabs: requests, active: activeIndex };
}

/** Saves the session now (before quitting). */
export async function saveSessionNow(): Promise<void> {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  if (!tracking) {
    return;
  }
  await call('session_save', tabRequests());
}

/** Saves 2 s after the tabs or the active tab changed. */
export function startSessionTracking(): void {
  tracking = true;
  if (unsubscribe) {
    return;
  }
  unsubscribe = useWorkspace.subscribe((state, previous) => {
    if (!tracking || (state.tabs === previous.tabs && state.active === previous.active)) {
      return;
    }
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      void saveSessionNow();
    }, SESSION_SAVE_DELAY_MS);
  });
}

/** Stops saving (while another library opens). */
export function stopSessionTracking(): void {
  tracking = false;
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

/**
 * Opens the tabs of the last session in this library again. A tab the user
 * opens or activates meanwhile (a new document, a file from a second
 * start) stays the active one; the tabs of the session open behind it.
 *
 * Only the active tab of the session is activated; the others are added
 * behind it and get their writing surface when first shown (ADR 0036).
 */
export async function restoreSession(): Promise<void> {
  // `own` is the tab this function activates; any other activation is the
  // user's choice. Watched from the start, before Rust answers.
  const choice: { own: string | null; chosen: string | null } = { own: null, chosen: null };
  const stopWatching = useWorkspace.subscribe((state, previous) => {
    if (state.active !== previous.active && state.active !== choice.own) {
      choice.chosen = state.active;
    }
  });
  const keepChoice = () => {
    const workspace = useWorkspace.getState();
    const { chosen } = choice;
    if (chosen !== null && workspace.active !== chosen) {
      workspace.activate(chosen);
    }
  };
  try {
    const result = await call('session_restore', {});
    if (!result.ok || result.value.tabs.length === 0) {
      return;
    }
    const tabId = (tab: (typeof result.value.tabs)[number]) =>
      tab.target.kind === 'library' ? tab.target.id : externalTabId(tab.target.file.id);
    const activeTab = result.value.active === null ? undefined : result.value.tabs[result.value.active];
    const activeId = activeTab ? tabId(activeTab) : null;
    const workspace = useWorkspace.getState();
    // The files are read side by side; each tab takes its place in the row
    // when its call starts. Only a large external file asks first, so the
    // tabs before it are waited for and the order stays.
    const opening: Promise<string | null>[] = [];
    for (const tab of result.value.tabs) {
      const id = tabId(tab);
      pending.set(id, { anchor: tab.anchor, head: tab.head, view: tab.view });
      const activate = id === activeId && choice.chosen === null;
      choice.own = activate ? id : null;
      const options = { activate };
      if (tab.target.kind === 'external' && tab.target.file.large) {
        await Promise.all(opening);
      }
      const opened =
        tab.target.kind === 'library'
          ? workspace.openDocument(tab.target.id, options)
          : workspace.openExternal(tab.target.file, undefined, options);
      choice.own = null;
      keepChoice();
      opening.push(
        opened.then((ok) => {
          if (!ok) {
            pending.delete(id);
          }
          return ok ? id : null;
        }),
      );
    }
    const ids = (await Promise.all(opening)).filter((id): id is string => id !== null);
    keepChoice();
    // Without an active tab in the session (or if it could not open), the
    // last one is shown, as before.
    const last = ids.at(-1);
    if (choice.chosen === null && useWorkspace.getState().active === null && last !== undefined) {
      choice.own = last;
      useWorkspace.getState().activate(last);
    }
  } finally {
    stopWatching();
  }
}
