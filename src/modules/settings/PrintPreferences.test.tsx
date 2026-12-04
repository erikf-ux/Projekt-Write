import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PromptDialog } from '@/components/prompt/PromptDialog';
import { translate, useLocale } from '@/i18n';
import { PrintChoiceDialog } from '@/modules/export/PrintChoiceDialog';
import { choosePrintTemplate } from '@/modules/export/printChoice';
import { DEFAULT_PRINT_SETTINGS } from '@/modules/export/printTemplate';
import type { PrintSettings } from '@/types/generated/PrintSettings';
import type { PrintTemplate } from '@/types/generated/PrintTemplate';
import type { UiState } from '@/types/generated/UiState';
import { PrintPreferences } from './PrintPreferences';
import { formatSettingValue, settingLabel } from './settingsTransfer';
import { useUi } from './uiStore';

const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate('de', key, params);
const standard = DEFAULT_PRINT_SETTINGS.templates[0] as PrintTemplate;
const letter: PrintTemplate = { ...structuredClone(standard), id: 'brief', name: 'Brief' };

function uiState(print: PrintSettings): UiState {
  return {
    settings: {
      language: 'de',
      theme: 'light',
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
      print,
    },
    locale: 'de',
    platform: 'linux',
    readOnly: false,
    customThemes: [],
  };
}

/** Rust stores what it gets; every saved print setting is recorded. */
function mockSettings(): PrintSettings[] {
  const saved: PrintSettings[] = [];
  mockIPC((command, args) => {
    if (command !== 'ui_update_settings') {
      throw new Error(`unexpected command ${command}`);
    }
    const settings = (args as { request: { settings: UiState['settings'] } }).request.settings;
    saved.push(settings.print);
    return { ...uiState(settings.print), settings };
  });
  return saved;
}

beforeEach(() => {
  useLocale.setState({ locale: 'de' });
  useUi.setState({ state: uiState({ ...DEFAULT_PRINT_SETTINGS, templates: [standard, letter] }) });
});

afterEach(() => {
  clearMocks();
});

describe('print settings', () => {
  it('shows the templates and the fields with German placeholders', () => {
    render(<PrintPreferences />);
    const list = screen.getByTestId<HTMLSelectElement>('print-template-list');
    expect([...list.options].map((option) => option.text)).toEqual(['Standard (Standard)', 'Brief']);
    expect(screen.getByTestId<HTMLInputElement>('print-header-left').value).toBe('{Titel}');
    expect(screen.getByTestId<HTMLInputElement>('print-footer-center').value).toBe('{Seite} / {Seiten}');
    expect(screen.getByTestId('print-footer-preview').textContent).toContain('2 / 3');
  });

  it('saves a changed field when it is left, and a placeholder goes where the cursor was', async () => {
    const saved = mockSettings();
    render(<PrintPreferences />);
    const field = screen.getByTestId<HTMLInputElement>('print-footer-left');
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'Entwurf –  ' } });
    field.setSelectionRange(10, 10);
    fireEvent.click(screen.getByTestId('print-placeholder-author'));
    expect(field.value).toBe('Entwurf – {Autor} ');
    fireEvent.blur(field);
    await waitFor(() => {
      expect(saved.at(-1)?.templates[0]?.footer.left).toBe('Entwurf – {Autor} ');
    });
    // Line breaks cannot be typed in.
    fireEvent.change(field, { target: { value: 'a\nb' } });
    expect(field.value).toBe('ab');
  });

  it('creates, duplicates, makes default and deletes templates', async () => {
    const saved = mockSettings();
    render(
      <>
        <PrintPreferences />
        <PromptDialog />
      </>,
    );
    fireEvent.click(screen.getByTestId('print-template-new'));
    await waitFor(() => {
      expect(saved.at(-1)?.templates.map((entry) => entry.name)).toEqual([
        'Standard',
        'Brief',
        'Neue Vorlage',
      ]);
    });
    expect(screen.getByTestId<HTMLInputElement>('print-template-name').value).toBe('Neue Vorlage');

    fireEvent.change(screen.getByTestId('print-template-list'), { target: { value: 'brief' } });
    fireEvent.click(screen.getByTestId('print-template-duplicate'));
    await waitFor(() => {
      expect(saved.at(-1)?.templates.map((entry) => entry.name)).toEqual([
        'Standard',
        'Brief',
        'Brief (Kopie)',
        'Neue Vorlage',
      ]);
    });

    fireEvent.click(screen.getByTestId('print-template-default'));
    await waitFor(() => {
      expect(saved.at(-1)?.defaultTemplate).toBe(saved.at(-1)?.templates[2]?.id);
    });

    // Renamed through its name field.
    const name = screen.getByTestId<HTMLInputElement>('print-template-name');
    fireEvent.change(name, { target: { value: 'Brief kurz' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() => {
      expect(saved.at(-1)?.templates[2]?.name).toBe('Brief kurz');
    });
    // An empty name is not taken.
    fireEvent.change(name, { target: { value: '  ' } });
    fireEvent.blur(name);
    expect(name.value).toBe('Brief kurz');

    fireEvent.click(screen.getByTestId('print-template-delete'));
    const prompt = await screen.findByTestId('print-template-delete-prompt');
    fireEvent.click(within(prompt).getByText('Löschen'));
    await waitFor(() => {
      expect(saved.at(-1)?.templates.map((entry) => entry.name)).toEqual([
        'Standard',
        'Brief',
        'Neue Vorlage',
      ]);
    });
    // The default went with it: the first template is the default now.
    expect(saved.at(-1)?.defaultTemplate).toBe('standard');
  });

  it('keeps the last template', () => {
    useUi.setState({ state: uiState(DEFAULT_PRINT_SETTINGS) });
    render(<PrintPreferences />);
    expect(screen.getByTestId('print-template-delete')).toBeDisabled();
    expect(screen.getByTestId('print-template-default')).toBeDisabled();
  });

  it('names the templates in the preview of a settings import', () => {
    expect(settingLabel(t, 'app', 'print')).toBe('Druckvorlagen');
    expect(
      formatSettingValue(t, 'de', 'print', {
        ...DEFAULT_PRINT_SETTINGS,
        templates: [standard, letter],
        defaultTemplate: 'brief',
      }),
    ).toBe('Standard, Brief (Standard)');
  });
});

describe('quick selection', () => {
  it('preselects the template used last; Enter takes it', async () => {
    render(<PrintChoiceDialog />);
    let answer: Promise<PrintTemplate | null> = Promise.resolve(null);
    act(() => {
      answer = choosePrintTemplate(true, {
        ...DEFAULT_PRINT_SETTINGS,
        templates: [standard, letter],
        lastUsed: 'brief',
      });
    });
    const dialog = await screen.findByTestId('print-choice');
    expect(within(dialog).getByText('Als PDF exportieren')).toBeInTheDocument();
    const preselected = within(dialog).getByTestId<HTMLInputElement>('print-choice-brief');
    expect(preselected.checked).toBe(true);
    expect(preselected).toHaveFocus();
    fireEvent.keyDown(preselected, { key: 'Enter' });
    expect((await answer)?.id).toBe('brief');
    expect(screen.queryByTestId('print-choice')).toBeNull();
  });

  it('takes another choice, or none on Cancel', async () => {
    render(<PrintChoiceDialog />);
    let answer: Promise<PrintTemplate | null> = Promise.resolve(null);
    act(() => {
      answer = choosePrintTemplate(false, { ...DEFAULT_PRINT_SETTINGS, templates: [standard, letter] });
    });
    const dialog = await screen.findByTestId('print-choice');
    // Without a last used one, the default.
    expect(within(dialog).getByTestId<HTMLInputElement>('print-choice-standard').checked).toBe(true);
    fireEvent.click(within(dialog).getByTestId('print-choice-brief'));
    fireEvent.click(within(dialog).getByTestId('print-choice-confirm'));
    expect((await answer)?.id).toBe('brief');

    act(() => {
      answer = choosePrintTemplate(false, { ...DEFAULT_PRINT_SETTINGS, templates: [standard, letter] });
    });
    fireEvent.click(within(await screen.findByTestId('print-choice')).getByText('Abbrechen'));
    expect(await answer).toBeNull();
  });
});
