/**
 * Interface state: the settings from `settings.json` (through Rust), the
 * language, the theme, focus mode, and which overlay is open.
 */
import { create } from 'zustand';
import { useLocale, type MessageKey } from '@/i18n';
import { applyCustomTheme, applyTheme, followSystemTheme } from '@/modules/themes/applyTheme';
import { call } from '@/services/ipc';
import type { CommandError } from '@/types/generated/CommandError';
import type { CustomTheme } from '@/types/generated/CustomTheme';
import type { UiSettings } from '@/types/generated/UiSettings';
import type { UiState } from '@/types/generated/UiState';

/** Zoom steps of the interface (section 11: "Oberflächenzoom"). */
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2;

export type SettingsSection = 'general' | 'language' | 'shortcuts' | 'library' | 'print' | 'ai' | 'advanced';

/** A short message at the bottom of the window. */
export interface Notice {
  tone: 'info' | 'error';
  key: MessageKey;
  params?: Record<string, string | number>;
  error?: CommandError;
  /** Further lines, such as what a backup does not contain. */
  details?: { key: MessageKey; params?: Record<string, string | number> }[];
  /** A button in the notice, such as "Rückgängig" after a structural step. */
  action?: { labelKey: MessageKey; run: () => void };
}

/** What the side bar shows (section 11: Explorer or Suche; the AI assistant, ADR 0045). */
export type SideView = 'explorer' | 'search' | 'ai';

interface UiStore {
  state: UiState | null;
  loadError: CommandError | null;
  focusMode: boolean;
  sideView: SideView;
  setSideView: (view: SideView) => void;
  /** Shows one of the views, and the side bar if it is hidden. */
  showSideView: (view: SideView) => Promise<void>;
  paletteOpen: boolean;
  settingsSection: SettingsSection | null;
  /** The shortcut recorder has the keyboard. */
  recording: boolean;
  notice: Notice | null;
  /** An error an information covers for its few seconds; it comes back then. */
  coveredError: Notice | null;
  /** Quitting although a save failed: ask first. */
  closePrompt: boolean;
  load: () => Promise<void>;
  /** Changes some settings; returns whether they were saved. */
  update: (change: Partial<UiSettings>) => Promise<boolean>;
  applyState: (state: UiState) => void;
  setFocusMode: (enabled: boolean) => Promise<void>;
  setPaletteOpen: (open: boolean) => void;
  openSettings: (section: SettingsSection) => void;
  closeSettings: () => void;
  setRecording: (recording: boolean) => void;
  showNotice: (notice: Notice | null) => void;
}

let stopFollowingSystem: (() => void) | null = null;

/** Applies the theme setting; an unknown imported theme falls back to the system. */
export function applyThemeSetting(theme: string, customThemes: readonly CustomTheme[]): void {
  stopFollowingSystem?.();
  stopFollowingSystem = null;
  if (theme === 'light' || theme === 'dark') {
    applyTheme(theme);
    return;
  }
  const custom = theme.startsWith('custom:')
    ? customThemes.find((t) => `custom:${t.id}` === theme)
    : undefined;
  if (custom) {
    applyCustomTheme({ base: custom.base, colors: custom.colors });
    return;
  }
  stopFollowingSystem = followSystemTheme();
}

export function nextZoom(current: number, direction: 1 | -1): number {
  if (direction === 1) {
    return ZOOM_STEPS.find((step) => step > current + 1e-9) ?? MAX_ZOOM;
  }
  return [...ZOOM_STEPS].reverse().find((step) => step < current - 1e-9) ?? MIN_ZOOM;
}

/**
 * Changes of settings go to Rust one after the other, each on top of what
 * Rust answered last: two quick steps (Ctrl++ twice, a slider and a
 * checkbox) would otherwise overwrite each other, on screen or in the file.
 */
let saving: Promise<unknown> = Promise.resolve();
let saved: UiState;
const waiting: Partial<UiSettings>[] = [];

export const useUi = create<UiStore>((set, get) => ({
  state: null,
  loadError: null,
  focusMode: false,
  sideView: 'explorer',
  setSideView: (sideView) => {
    set({ sideView });
  },
  showSideView: async (sideView) => {
    set({ sideView });
    const sidebar = get().state?.settings.sidebar;
    if (sidebar && !sidebar.visible) {
      await get().update({ sidebar: { ...sidebar, visible: true } });
    }
  },
  paletteOpen: false,
  settingsSection: null,
  recording: false,
  notice: null,
  coveredError: null,
  closePrompt: false,

  load: async () => {
    const result = await call('ui_state', {});
    if (result.ok) {
      get().applyState(result.value);
    } else {
      set({ loadError: result.error });
    }
  },

  applyState: (state) => {
    set({ state, loadError: null });
    useLocale.getState().setLocale(state.locale);
    applyThemeSetting(state.settings.theme, state.customThemes);
  },

  update: async (change) => {
    const current = get().state;
    if (!current) {
      return false;
    }
    if (waiting.length === 0) {
      saved = current;
    }
    waiting.push(change);
    // Apply at once; revert if Rust refuses.
    get().applyState({ ...current, settings: { ...current.settings, ...change } });
    const turn = saving.then(async () => {
      const result = await call('ui_update_settings', { settings: { ...saved.settings, ...change } });
      waiting.shift();
      saved = result.ok ? result.value : saved;
      // What changed meanwhile and waits for its own turn stays.
      get().applyState({
        ...saved,
        settings: waiting.reduce<UiSettings>((all, next) => ({ ...all, ...next }), saved.settings),
      });
      return result;
    });
    saving = turn.catch(() => undefined);
    const result = await turn;
    if (!result.ok) {
      set({ notice: { tone: 'error', key: 'notice.settingsNotSaved', error: result.error } });
    }
    return result.ok;
  },

  setFocusMode: async (enabled) => {
    set({ focusMode: enabled });
    await call('ui_set_focus_mode', { enabled });
  },

  setPaletteOpen: (open) => {
    set({ paletteOpen: open });
  },
  openSettings: (section) => {
    set({ settingsSection: section, paletteOpen: false });
  },
  closeSettings: () => {
    set({ settingsSection: null, recording: false });
  },
  setRecording: (recording) => {
    set({ recording });
  },
  showNotice: (notice) => {
    set((state) => {
      if (notice === null) {
        return { notice: state.coveredError, coveredError: null };
      }
      const error = state.notice?.tone === 'error' ? state.notice : state.coveredError;
      return { notice, coveredError: notice.tone === 'info' ? error : null };
    });
  },
}));
