/**
 * Export, import and reset of the settings (ADR 0027, decision 4): the
 * texts of the import preview and what the running app does once Rust has
 * applied an import or a reset. Rust checks the file and keeps its values;
 * the interface only shows the changes and hands back the token.
 */
import type { Locale, MessageKey } from '@/i18n';
import { formatChord } from '@/modules/commands/keymap';
import { findCommand } from '@/modules/commands/registry';
import { useBackup } from '@/modules/backup/backupStore';
import { useSuggestions } from '@/modules/mesh/suggestionStore';
import type { CustomTheme } from '@/types/generated/CustomTheme';
import type { PrintSettings } from '@/types/generated/PrintSettings';
import type { SurfaceSettings } from '@/types/generated/SurfaceSettings';
import type { SettingsApplied } from '@/types/generated/SettingsApplied';
import type { SettingsArea } from '@/types/generated/SettingsArea';
import type { SettingsSkipReason } from '@/types/generated/SettingsSkipReason';
import { useUi } from './uiStore';

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/** The label of each key the settings file carries, by area. */
const LABELS: Record<SettingsArea, Record<string, MessageKey>> = {
  app: {
    language: 'settings.language',
    theme: 'settings.theme',
    zoom: 'settings.zoom',
    sidebar: 'settings.transfer.key.sidebar',
    limitLineWidth: 'settings.limitLineWidth',
    lineWidth: 'settings.lineWidth.label',
    surface: 'settings.surface.label',
    zoomSpeed: 'settings.zoomSpeed.label',
    readingTime: 'settings.readingTime',
    autosaveExternal: 'settings.autosaveExternal',
    keybindings: 'settings.shortcuts',
    languageCheck: 'settings.language.check',
    print: 'settings.print.transferKey',
  },
  library: {
    'trash.retentionDays': 'settings.library.trashRetention',
    'backup.automatic': 'settings.backup.automatic',
    'backup.keep': 'settings.backup.keep',
    'history.keepAllHours': 'settings.library.keepAllHours',
    'history.dailyDays': 'settings.library.dailyDays',
    'history.weeklyDays': 'settings.library.weeklyDays',
    'mesh.suggestionThreshold': 'settings.transfer.key.meshThreshold',
    'media.maxMegapixels': 'settings.transfer.key.maxMegapixels',
  },
};

/** The readable name of a setting; the key itself for keys without a label. */
export function settingLabel(t: Translate, area: SettingsArea, key: string): string {
  const label = LABELS[area][key];
  return label ? t(label) : key;
}

export const SKIP_REASONS: Record<SettingsSkipReason, MessageKey> = {
  unknown: 'settings.transfer.skip.unknown',
  machine: 'settings.transfer.skip.machine',
  noLibrary: 'settings.transfer.skip.noLibrary',
};

const THEMES: Record<string, MessageKey> = {
  system: 'settings.theme.system',
  light: 'settings.theme.light',
  dark: 'settings.theme.dark',
};

/** The parts of a setting that has several. */
const PARTS: Record<string, MessageKey> = {
  visible: 'settings.transfer.part.visible',
  width: 'settings.transfer.part.width',
  wordsPerMinute: 'settings.transfer.part.wordsPerMinute',
  enabled: 'settings.transfer.part.enabled',
  rules: 'settings.transfer.part.rules',
  autocorrect: 'settings.transfer.part.autocorrect',
  autocorrectAsked: 'settings.transfer.part.autocorrectAsked',
  defaultLanguage: 'language.settings.default',
  detect: 'language.settings.detect',
};

const LANGUAGES: Record<string, string> = { de: 'Deutsch', en: 'English' };

/**
 * A value of the preview as text: zoom in percent, themes and languages by
 * name, on/off, numbers in the interface language, shortcuts with the name of
 * their command, other settings with several parts as `part: value`.
 */
export function formatSettingValue(
  t: Translate,
  locale: Locale,
  key: string,
  value: unknown,
  customThemes: readonly CustomTheme[] = [],
): string {
  if (key === 'zoom' && typeof value === 'number') {
    return `${String(Math.round(value * 100))} %`;
  }
  if (key === 'theme' && typeof value === 'string') {
    const builtIn = THEMES[value];
    if (builtIn) {
      return t(builtIn);
    }
    return customThemes.find((theme) => `custom:${theme.id}` === value)?.name ?? value;
  }
  if (key === 'print' && isPrintSettings(value)) {
    // The names of the templates, the default first.
    return value.templates
      .map((template) =>
        template.id === value.defaultTemplate
          ? `${template.name} (${t('print.template.default')})`
          : template.name,
      )
      .join(', ');
  }
  if (key === 'lineWidth' && typeof value === 'number') {
    return t('settings.lineWidth.value', { count: value.toLocaleString(locale) });
  }
  if (key === 'surface' && isSurfaceSettings(value)) {
    // The style, and the colour if it has one of its own.
    const style = t(`settings.surface.${value.style}`);
    return value.color === null ? style : `${style}, ${value.color}`;
  }
  if (key === 'zoomSpeed' && typeof value === 'number') {
    return t('settings.zoomSpeed.value', { value: value.toLocaleString(locale) });
  }
  if (key === 'language' && typeof value === 'string') {
    return value === 'system' ? t('settings.language.system') : (LANGUAGES[value] ?? value);
  }
  if (key === 'keybindings' && typeof value === 'object' && value !== null) {
    return formatKeybindings(t, locale, value as Record<string, unknown>);
  }
  return formatValue(t, locale, value);
}

/** The commands by name with their keys as on the keyboard. */
function formatKeybindings(t: Translate, locale: Locale, value: Record<string, unknown>): string {
  const platform = useUi.getState().state?.platform ?? 'windows';
  const entries = Object.entries(value).map(([id, chords]) => {
    const command = findCommand(id);
    const keys = Array.isArray(chords)
      ? chords.map((chord) => formatChord(String(chord), locale, platform)).join(', ')
      : '';
    return `${command ? t(command.titleKey) : id}: ${keys || t('shortcuts.none')}`;
  });
  return entries.join('; ') || '–';
}

function isSurfaceSettings(value: unknown): value is SurfaceSettings {
  const style = (value as Partial<SurfaceSettings> | null)?.style;
  return (
    typeof value === 'object' &&
    value !== null &&
    (style === 'none' || style === 'border' || style === 'background' || style === 'both')
  );
}

function isPrintSettings(value: unknown): value is PrintSettings {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as Partial<PrintSettings>).templates) &&
    typeof (value as Partial<PrintSettings>).defaultTemplate === 'string'
  );
}

function formatValue(t: Translate, locale: Locale, value: unknown): string {
  if (value === null || value === undefined) {
    return '–';
  }
  if (typeof value === 'boolean') {
    return t(value ? 'settings.transfer.on' : 'settings.transfer.off');
  }
  if (typeof value === 'number') {
    return value.toLocaleString(locale);
  }
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? '–' : value.map((item) => formatValue(t, locale, item)).join(', ');
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    return entries.length === 0
      ? '–'
      : entries
          .map(([name, item]) => {
            const label = PARTS[name];
            return `${label ? t(label) : name}: ${formatValue(t, locale, item)}`;
          })
          .join('; ');
  }
  return JSON.stringify(value);
}

/**
 * After an import or a reset: the interface takes the new settings at once
 * (theme, language, shortcuts, language check; Rust already set the zoom
 * and the menu), and views of library settings load them again.
 */
export function applySettingsResult(result: SettingsApplied): void {
  useUi.getState().applyState(result.ui);
  if (result.libraryChanged) {
    void useBackup.getState().load();
    if (useSuggestions.getState().open) {
      void useSuggestions.getState().load();
    }
  }
}
