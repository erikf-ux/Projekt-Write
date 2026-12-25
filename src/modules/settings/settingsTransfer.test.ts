import { afterEach, describe, expect, it } from 'vitest';
import { translate } from '@/i18n';
import { registerCommands } from '@/modules/commands/registry';
import { formatSettingValue } from './settingsTransfer';

describe('formatSettingValue', () => {
  afterEach(() => {
    registerCommands([]);
  });
  const text = (key: string, value: unknown) =>
    formatSettingValue((name, params) => translate('de', name, params), 'de', key, value);

  it('names commands, keys and parts in words instead of the names in the file', () => {
    registerCommands([
      {
        id: 'document.new',
        category: 'document',
        titleKey: 'command.document.new',
        isAvailable: () => true,
        run: () => undefined,
      },
    ]);
    expect(text('keybindings', { 'document.new': ['Ctrl+Shift+J'] })).toBe('Neues Dokument: Strg+Umschalt+J');
    expect(text('keybindings', { 'document.new': [] })).toBe('Neues Dokument: kein Kürzel');
    expect(text('sidebar', { visible: true, width: 260 })).toBe('sichtbar: an; Breite: 260');
    expect(text('readingTime', { visible: false, wordsPerMinute: 200 })).toBe(
      'sichtbar: aus; Wörter pro Minute: 200',
    );
  });
});
