import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLibrary } from '@/modules/library/libraryStore';
import { useUi } from '@/modules/settings/uiStore';
import { DEFAULT_PRINT_SETTINGS } from '@/modules/export/printTemplate';
import type { UiState } from '@/types/generated/UiState';
import { App } from './App';
import { useSystemStatus } from './systemStatusStore';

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

describe('App at start', () => {
  let answerStatus: ((status: unknown) => void) | null;

  beforeEach(() => {
    answerStatus = null;
    useUi.setState({ state: null, loadError: null });
    useLibrary.setState(useLibrary.getInitialState(), true);
    useSystemStatus.setState({ status: { phase: 'running' } });
    mockIPC((command) => {
      if (command === 'ui_state') {
        return uiState;
      }
      if (command === 'system_check') {
        return {
          appVersion: '0.1.0',
          platform: 'linux',
          sqliteVersion: '3.54.0',
          schemaVersion: 12,
          results: [{ check: 'database', passed: true }],
        };
      }
      if (command === 'library_status') {
        // Rust still opens the library from the settings (ADR 0042).
        return new Promise((resolve) => {
          answerStatus = resolve;
        });
      }
      return null;
    });
  });

  afterEach(() => {
    clearMocks();
  });

  it('shows that it starts until the library status is known, not the start screen', async () => {
    render(<App />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(useUi.getState().state).not.toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Project Write wird gestartet');
    expect(document.getElementById('app-title')).toBeNull();

    // No library in the settings: now the start screen.
    await act(async () => {
      answerStatus?.({ state: 'closed', configuredPath: null, error: null, settingsNotice: null });
      await Promise.resolve();
    });
    expect(document.getElementById('app-title')).not.toBeNull();
  });
});
