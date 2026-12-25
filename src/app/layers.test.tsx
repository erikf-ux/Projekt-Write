/** Dialogs, menus and the palette on top of the app: who gets the keys. */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextMenu } from '@/components/ContextMenu';
import { Dialog } from '@/components/Dialog';
import { ask, usePrompt } from '@/components/prompt/promptStore';
import { DEFAULT_PRINT_SETTINGS } from '@/modules/export/printTemplate';
import { registerCommands } from '@/modules/commands/registry';
import { useLibrary } from '@/modules/library/libraryStore';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { useUi } from '@/modules/settings/uiStore';
import type { UiState } from '@/types/generated/UiState';
import { App } from './App';
import { createAppCommands } from './commands';

const uiState: UiState = {
  settings: {
    language: 'de',
    theme: 'system',
    zoom: 1,
    sidebar: { visible: true, width: 260 },
    limitLineWidth: true,
    lineWidth: 90,
    surface: { style: 'both', color: null },
    zoomSpeed: 1,
    autosaveExternal: false,
    readingTime: { visible: false, wordsPerMinute: 200 },
    keybindings: {},
    languageCheck: {
      enabled: true,
      rules: true,
      autocorrect: false,
      autocorrectAsked: true,
      defaultLanguage: null,
      detect: true,
    },
    print: DEFAULT_PRINT_SETTINGS,
  },
  locale: 'de',
  platform: 'linux',
  readOnly: false,
  customThemes: [],
};

const question = {
  titleKey: 'settings.title',
  textKey: 'settings.title',
  choices: [
    { id: 'yes', labelKey: 'dialog.close' },
    { id: 'no', labelKey: 'library.cancel' },
  ],
  cancel: 'no',
} as const;

/** A click in the native menu, as Rust reports it. */
let menuClick: (command: string) => void = () => undefined;

async function start(): Promise<void> {
  render(<App />);
  await vi.waitFor(() => {
    expect(document.getElementById('app-title')).not.toBeNull();
  });
}

const press = (key: string, init: KeyboardEventInit = {}) => {
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
};

describe('keys while something lies on top of the app', () => {
  beforeEach(() => {
    registerCommands(createAppCommands());
    useUi.setState({
      state: null,
      loadError: null,
      focusMode: false,
      paletteOpen: false,
      settingsSection: null,
    });
    usePrompt.setState({ queue: [] });
    useLibrary.setState(useLibrary.getInitialState(), true);
    mockIPC((command, args) => {
      if (command === 'ui_subscribe') {
        const { onEvent } = args as unknown as { onEvent: { onmessage: (event: unknown) => void } };
        menuClick = (id) => {
          onEvent.onmessage({ kind: 'command', command: id });
        };
      }
      if (command === 'ui_update_settings')
        return { ...uiState, ...(args as { request: { settings: UiState['settings'] } }).request };
      if (command === 'ui_state') return uiState;
      if (command === 'library_status')
        return { state: 'closed', configuredPath: null, error: null, settingsNotice: null };
      if (command === 'system_check')
        return { appVersion: '0', platform: 'linux', sqliteVersion: '3', schemaVersion: 1, results: [] };
      return null;
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it('closes the dialog with Escape in focus mode and keeps the focus mode', async () => {
    const onClose = vi.fn();
    await start();
    render(
      <Dialog title="Test" onClose={onClose}>
        <input aria-label="Feld" />
      </Dialog>,
    );
    act(() => {
      useUi.setState({ focusMode: true });
    });
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useUi.getState().focusMode).toBe(true);
  });

  it('runs no shortcut and no menu command behind a dialog, except the zoom', async () => {
    await start();
    act(() => {
      void ask(question);
    });
    const button = document.activeElement;
    press(',', { ctrlKey: true });
    act(() => {
      menuClick('settings.open');
    });
    expect(useUi.getState().settingsSection).toBeNull();
    press('P', { ctrlKey: true, shiftKey: true });
    expect(screen.queryByTestId('command-palette')).toBeNull();
    expect(document.activeElement).toBe(button);
    press('+', { ctrlKey: true });
    expect(useUi.getState().state?.settings.zoom).toBe(1.1);
    // With the dialog gone everything works again.
    act(() => {
      usePrompt.getState().answer('no');
    });
    act(() => {
      menuClick('settings.open');
    });
    expect(useUi.getState().settingsSection).toBe('general');
  });

  it('runs no shortcut while a context menu is open', async () => {
    await start();
    render(
      <ContextMenu
        x={0}
        y={0}
        label="Menü"
        onClose={vi.fn()}
        items={[{ id: 'a', label: 'A', onSelect: vi.fn() }]}
      />,
    );
    press(',', { ctrlKey: true });
    expect(useUi.getState().settingsSection).toBeNull();
  });

  it('keeps an error of the workspace that an information hid', async () => {
    await start();
    act(() => {
      useWorkspace.setState({ lastError: { code: 'FILE_SYSTEM', messageKey: 'error.fileSystem' } });
      useUi.getState().showNotice({ tone: 'info', key: 'status.saved' });
    });
    const close = () => screen.getByTestId('notice').querySelector('button') as HTMLElement;
    fireEvent.click(close());
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(close());
    expect(screen.queryByTestId('notice')).toBeNull();
  });

  it('gives the next question its own focus', async () => {
    await start();
    act(() => {
      void ask(question);
      void ask({ ...question, choices: [{ id: 'other', labelKey: 'library.cancel' }], cancel: 'other' });
    });
    expect((document.activeElement as HTMLElement).dataset['choice']).toBe('yes');
    fireEvent.click(document.activeElement as HTMLElement);
    expect((document.activeElement as HTMLElement).dataset['choice']).toBe('other');
  });
});
