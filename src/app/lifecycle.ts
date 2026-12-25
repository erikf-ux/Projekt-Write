/**
 * Quitting: everything pending is saved first (section 9: autosave "beim
 * Schließen"). If a save fails, the user decides (the change would be
 * lost otherwise). External files with changes ask "Speichern, Verwerfen,
 * Abbrechen" one by one (ADR 0015).
 */
import { saveSessionNow } from '@/modules/documents/sessionTabs';
import { holdInput, useWorkspace } from '@/modules/documents/workspaceStore';
import { useUi } from '@/modules/settings/uiStore';
import { call } from '@/services/ipc';

/** Grows with every input, in whatever tab. */
function inputs(): number {
  return Object.values(useWorkspace.getState().open).reduce((sum, { revision }) => sum + revision, 0);
}

export async function requestQuit(): Promise<void> {
  const discarded = new Map<string, number>();
  let saved: boolean;
  let before: number;
  // Until the window closes the user may go on typing: what came in during
  // the last steps is saved, or asked about, in another round.
  do {
    saved = await useWorkspace.getState().flushAll();
    if (!(await useWorkspace.getState().confirmUnsaved(discarded))) {
      await call('ui_close_response', { close: false });
      return;
    }
    before = inputs();
    // Stage 1: the tabs as they are now, for the next start.
    await saveSessionNow();
    // Closing the app closes its tabs: versions "beim Schließen" (stage 4).
    await useWorkspace.getState().recordCloseVersions();
  } while (inputs() !== before);
  if (saved) {
    // Nothing is saved from here on, so nothing is taken either.
    const release = holdInput(useWorkspace.getState().tabs);
    const answered = await call('ui_close_response', { close: true });
    if (!answered.ok) {
      release();
    }
    return;
  }
  useUi.setState({ closePrompt: true });
}

export async function answerClosePrompt(quit: boolean): Promise<void> {
  useUi.setState({ closePrompt: false });
  await call('ui_close_response', { close: quit });
}
