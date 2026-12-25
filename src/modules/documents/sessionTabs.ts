/**
 * Stage 1, "Sitzung" (ADR 0016, decision 10): the open tabs, the active tab
 * and each tab's view and selection are saved in Rust 2 s after the tabs
 * change and before quitting, and opened again at the next start with the
 * same library. Saving starts only after the restore, so the empty
 * workbench of a start never overwrites the last session.
 */
import { getTextSession } from '@/modules/editor/session';
import { call } from '@/services/ipc';
import type { SessionTabRequest } from '@/types/generated/SessionTabRequest';
import type { TabView } from '@/types/generated/TabView';
import type { RestoredTabTarget } from '@/types/generated/RestoredTabTarget';
import { externalTabId, GALLERY_TAB, mediaTabId, MESH_TAB, useWorkspace } from './workspaceStore';

export const SESSION_SAVE_DELAY_MS = 2000;

/** Most tabs Rust takes (`MAX_SESSION_TABS`); with more it saves none at all. */
const MAX_SESSION_TABS = 500;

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

/** The page a PDF tab shows now; the session keeps it (Phase 17). */
const pdfPages = new Map<string, number>();

/** Called by the PDF view when its page changes. */
export function rememberPdfPage(mediaId: string, page: number): void {
  pdfPages.set(mediaId, page);
}

function tabRequests(): { tabs: SessionTabRequest[]; active: number | null } {
  const { tabs, open, views, active } = useWorkspace.getState();
  const requests: SessionTabRequest[] = [];
  let activeIndex: number | null = null;
  for (const id of tabs) {
    const document = open[id];
    const view = views[id];
    if (!document && !view) {
      continue;
    }
    if (id === active) {
      activeIndex = requests.length;
    }
    if (view) {
      // Gallery, Mesh and media (Phase 17): no selection, no view of text.
      const placeholder = { anchor: 1, head: 1, view: 'rich' as const };
      requests.push({
        target:
          view.kind === 'media'
            ? { kind: 'media', id: view.mediaId, page: pdfPages.get(view.mediaId) ?? view.page }
            : { kind: view.kind },
        ...placeholder,
      });
      continue;
    }
    if (!document) {
      continue;
    }
    const waiting = pending.get(id);
    let selection = waiting ?? { anchor: 1, head: 1 };
    const session = getTextSession(id);
    if (session && !waiting) {
      try {
        selection = session.selection();
      } catch {
        // A session without editor keeps the default.
      }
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
  if (activeIndex !== null && activeIndex >= MAX_SESSION_TABS) {
    // The active tab is always among them.
    requests.splice(MAX_SESSION_TABS - 1, 0, ...requests.splice(activeIndex, 1));
    activeIndex = MAX_SESSION_TABS - 1;
  }
  return { tabs: requests.slice(0, MAX_SESSION_TABS), active: activeIndex };
}

/** The id of the tab a restored target opens in. */
function restoredTabId(target: RestoredTabTarget): string {
  switch (target.kind) {
    case 'library':
      return target.id;
    case 'external':
      return externalTabId(target.file.id);
    case 'gallery':
      return GALLERY_TAB;
    case 'mesh':
      return MESH_TAB;
    case 'media':
      return mediaTabId(target.id);
  }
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
    const tabId = (tab: (typeof result.value.tabs)[number]) => restoredTabId(tab.target);
    const activeTab = result.value.active === null ? undefined : result.value.tabs[result.value.active];
    const activeId = activeTab ? tabId(activeTab) : null;
    const workspace = useWorkspace.getState();
    // The files are read side by side; each tab takes its place in the row
    // when its call starts. Only a large external file asks first, so the
    // tabs before it are waited for and the order stays.
    const opening: Promise<string | null>[] = [];
    for (const tab of result.value.tabs) {
      const id = tabId(tab);
      const { target } = tab;
      const activate = id === activeId && choice.chosen === null;
      choice.own = activate ? id : null;
      const options = { activate };
      let opened: Promise<boolean>;
      switch (target.kind) {
        case 'library':
          pending.set(id, { anchor: tab.anchor, head: tab.head, view: tab.view });
          opened = workspace.openDocument(target.id, options);
          break;
        case 'external':
          pending.set(id, { anchor: tab.anchor, head: tab.head, view: tab.view });
          if (target.file.large) {
            await Promise.all(opening);
          }
          opened = workspace.openExternal(target.file, undefined, options);
          break;
        case 'gallery':
          workspace.openGallery(options);
          opened = Promise.resolve(true);
          break;
        case 'mesh':
          workspace.openMesh(options);
          opened = Promise.resolve(true);
          break;
        case 'media':
          if (target.page !== null) {
            rememberPdfPage(target.id, target.page);
          }
          workspace.openMedia(target.id, target.page, options);
          opened = Promise.resolve(true);
          break;
      }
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
