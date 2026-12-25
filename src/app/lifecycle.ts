/**
 * Quitting: everything pending is saved first (section 9: autosave "beim
 * Schließen"). External files with changes ask "Speichern, Verwerfen,
 * Abbrechen" one by one (ADR 0015). If a document cannot be saved, the user
 * decides; its text stays as a draft for the next start.
 */
import { create } from 'zustand';
import { saveSessionNow } from '@/modules/documents/sessionTabs';
import { holdInput, useWorkspace } from '@/modules/documents/workspaceStore';
import { useUi } from '@/modules/settings/uiStore';
import { call } from '@/services/ipc';

/** Grows with every input, in whatever tab. */
function inputs(): number {
  return Object.values(useWorkspace.getState().open).reduce((sum, { revision }) => sum + revision, 0);
}

/** What the user answered with "Verwerfen" at the last request to quit. */
let discarded = new Map<string, number>();

interface Unsaved {
  documents: { id: string; title: string }[];
  /** Their text lies in drafts, which the next start offers. */
  drafted: boolean;
}

/** What `ClosePrompt` names: the documents that could not be saved. */
export const useUnsaved = create<Unsaved>(() => ({ documents: [], drafted: true }));

/** After the questions only documents of the library can be left. */
function unsavedDocuments(): Unsaved['documents'] {
  const { tabs, open } = useWorkspace.getState();
  return tabs.flatMap((id) => {
    const document = open[id];
    return document && !document.external && document.state !== 'saved'
      ? [{ id, title: document.title }]
      : [];
  });
}

let quitting: Promise<void> | null = null;

/** Asked for again while the first request still asks or saves, both are one. */
export function requestQuit(): Promise<void> {
  quitting ??= quit().finally(() => {
    quitting = null;
  });
  return quitting;
}

async function quit(): Promise<void> {
  discarded = new Map();
  let drafted: boolean;
  let before: number;
  // Until the window closes the user may go on typing: what came in since a
  // round began is saved, or asked about, in another one.
  do {
    before = inputs();
    await useWorkspace.getState().flushAll();
    if (!(await useWorkspace.getState().confirmUnsaved(discarded))) {
      await call('ui_close_response', { close: false });
      return;
    }
    // Stage 1: the tabs as they are now, for the next start.
    await saveSessionNow();
    // Closing the app closes its tabs: versions "beim Schließen" (stage 4).
    await useWorkspace.getState().recordCloseVersions();
    // A draft of saved or discarded text would be offered as crashed work,
    // that of a text that could not be saved is needed.
    drafted = await useWorkspace.getState().settleDrafts(discarded);
  } while (inputs() !== before);
  const documents = unsavedDocuments();
  if (documents.length === 0) {
    // Nothing is saved from here on, so nothing is taken either.
    const release = holdInput(useWorkspace.getState().tabs);
    const answered = await call('ui_close_response', { close: true });
    if (!answered.ok) {
      release();
    }
    return;
  }
  useUnsaved.setState({ documents, drafted });
  useUi.setState({ closePrompt: true });
}

export async function answerClosePrompt(quit: boolean): Promise<void> {
  useUi.setState({ closePrompt: false });
  if (quit) {
    // What could not be saved is offered at the next start.
    await useWorkspace.getState().settleDrafts(discarded);
  }
  await call('ui_close_response', { close: quit });
}
