/**
 * The app: first start (language and library) until a library is open,
 * then the workbench. Shortcuts, native menu and overlays are set up here
 * once; the commands are registered in `main.tsx`, after the registries
 * they are made from.
 */
import { useCallback, useEffect } from 'react';
import { create } from 'zustand';
import { closeMenus, dialogOpen, menuOpen } from '@/components/layers';
import { NativeMenuGuard } from '@/components/NativeMenuGuard';
import { NoticeBar } from '@/components/NoticeBar';
import { useLocale, useT } from '@/i18n';
import { CommandPalette, type PaletteEntry } from '@/modules/commands/CommandPalette';
import { formatChord } from '@/modules/commands/keymap';
import { availableCommands, runCommand } from '@/modules/commands/registry';
import { installShortcuts, WORK_EVERYWHERE } from '@/modules/commands/shortcuts';
import type { CommandCategory } from '@/modules/commands/types';
import { DropZone } from '@/modules/documents/DropZone';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { notePlainPasteChord } from '@/modules/editor/paste';
import { tellAutomaticBackup } from '@/modules/backup/backupStore';
import { useLibrary } from '@/modules/library/libraryStore';
import { SettingsDialog } from '@/modules/settings/SettingsDialog';
import { useUi } from '@/modules/settings/uiStore';
import { subscribeUiEvents } from '@/services/ipc';
import { currentBindings } from './bindings';
import { focusEditor } from './focus';
import { shortcutText, syncNativeMenu } from './nativeMenu';
import { ClosePrompt } from './ClosePrompt';
import { PromptDialog } from '@/components/prompt/PromptDialog';
import { AiPreviewDialog } from '@/modules/ai/AiPreviewDialog';
import { useAi } from '@/modules/ai/aiStore';
import { requestQuit } from './lifecycle';
import { StartScreen } from './StartScreen';
import { Workbench } from './Workbench';

/** Whether this session started without an open library (first start). */
const useFirstStart = create<{ seen: boolean }>(() => ({ seen: false }));
useLibrary.subscribe((state) => {
  if (state.status?.state === 'closed' && !useFirstStart.getState().seen) {
    useFirstStart.setState({ seen: true });
  }
});

const categoryKeys = {
  document: 'category.document',
  tab: 'category.tab',
  edit: 'category.edit',
  table: 'category.table',
  view: 'category.view',
  app: 'category.app',
} as const satisfies Record<CommandCategory, string>;

export function App() {
  const t = useT();
  const locale = useLocale((state) => state.locale);
  const uiState = useUi((state) => state.state);
  const loadError = useUi((state) => state.loadError);
  const paletteOpen = useUi((state) => state.paletteOpen);
  const settingsSection = useUi((state) => state.settingsSection);
  const closePrompt = useUi((state) => state.closePrompt);
  const notice = useUi((state) => state.notice);
  const lastError = useWorkspace((state) => state.lastError);
  const status = useLibrary((state) => state.status);
  const sawFirstStart = useFirstStart((state) => state.seen);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    void useUi.getState().load();
    void useLibrary.getState().load();
    void useAi.getState().load();
  }, []);

  // Menu clicks and close requests from Rust.
  useEffect(() => {
    void subscribeUiEvents((event) => {
      if (event.kind === 'command') {
        // Behind a dialog the menu does nothing, like the shortcuts.
        if (!dialogOpen() || WORK_EVERYWHERE.has(event.command)) {
          closeMenus();
          void runCommand(event.command);
        }
      } else if (event.kind === 'openRequested') {
        void useWorkspace.getState().takeOpenRequests();
      } else if (event.kind === 'automaticBackup') {
        tellAutomaticBackup(event.result);
      } else {
        void requestQuit();
      }
    });
  }, []);

  // Shortcuts, everywhere in the window.
  useEffect(
    () =>
      installShortcuts({
        platform: () => useUi.getState().state?.platform ?? 'windows',
        bindings: currentBindings,
        isRecording: () => useUi.getState().recording,
        isCovered: () => dialogOpen() || menuOpen(),
        onConflict: (chord) => {
          const platform = useUi.getState().state?.platform ?? 'windows';
          useUi.getState().showNotice({
            tone: 'error',
            key: 'notice.shortcutConflict',
            params: { chord: formatChord(chord, useLocale.getState().locale, platform) },
          });
        },
      }),
    [],
  );

  // Ctrl+Shift+V pastes plain text, also where the webview does not.
  useEffect(() => {
    window.addEventListener('keydown', notePlainPasteChord, { capture: true });
    return () => {
      window.removeEventListener('keydown', notePlainPasteChord, { capture: true });
    };
  }, []);

  // Escape ends focus mode (after dialogs and menus had their turn).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const ui = useUi.getState();
      // ProseMirror cancels every Escape in the writing surface without using it.
      const fromEditor = event.target instanceof Element && event.target.closest('.ProseMirror') !== null;
      if (
        event.key === 'Escape' &&
        (!event.defaultPrevented || fromEditor) &&
        !event.isComposing &&
        ui.focusMode &&
        !dialogOpen() &&
        !menuOpen()
      ) {
        event.preventDefault();
        void ui.setFocusMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Keep the native menu in step: only available commands are enabled.
  useEffect(() => syncNativeMenu(), []);

  // The first start ends when a library is open.
  const libraryOpen = status?.state === 'open' || status?.state === 'moving';

  const closePalette = useCallback(() => {
    useUi.getState().setPaletteOpen(false);
  }, []);
  const closeNotice = useCallback(() => {
    // Only what was on screen: an error behind it has not been read yet.
    if (useUi.getState().notice) {
      useUi.getState().showNotice(null);
    } else {
      useWorkspace.setState({ lastError: null });
    }
    if (document.activeElement?.closest('[data-testid="notice"]')) {
      focusEditor();
    }
  }, []);

  const paletteEntries: PaletteEntry[] = paletteOpen
    ? availableCommands()
        .filter((command) => command.id !== 'palette.show')
        .map((command) => ({
          id: command.id,
          title: t(command.titleKey),
          category: t(categoryKeys[command.category]),
          shortcut: shortcutText(command.id),
        }))
    : [];

  // Until the settings are known and, at start, until Rust has opened the
  // library from the settings (it opens in the background, ADR 0042): the
  // start screen would otherwise show for a moment.
  if (uiState === null || status === null) {
    return (
      <main className="flex h-full items-center justify-center bg-surface text-muted">
        <p role="status" className="text-ui">
          {loadError ? t('error.internal') : t('app.loading')}
        </p>
      </main>
    );
  }

  const shownNotice =
    notice ??
    (lastError ? { tone: 'error' as const, key: 'notice.actionFailed' as const, error: lastError } : null);

  return (
    <>
      {libraryOpen ? (
        <DropZone>
          <Workbench openEmptyDocument={sawFirstStart} />
        </DropZone>
      ) : (
        <StartScreen />
      )}
      {paletteOpen ? (
        <CommandPalette entries={paletteEntries} onRun={(id) => void runCommand(id)} onClose={closePalette} />
      ) : null}
      {settingsSection !== null ? <SettingsDialog /> : null}
      <AiPreviewDialog />
      {closePrompt ? <ClosePrompt /> : null}
      <PromptDialog />
      <NoticeBar notice={shownNotice} onClose={closeNotice} />
      <NativeMenuGuard />
    </>
  );
}
