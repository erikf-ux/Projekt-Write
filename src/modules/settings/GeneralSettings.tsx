/**
 * Language, design, line width (ADR 0032), the writing surface as a sheet
 * (ADR 0035), zoom (section 11) and the zoom strength of wheel and pinch
 * (ADR 0033).
 */
import { Trash2, Upload } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { errorText } from '@/components/errorText';
import { useLocale, useT } from '@/i18n';
import { call } from '@/services/ipc';
import type { CommandError } from '@/types/generated/CommandError';
import type { LanguageSetting } from '@/types/generated/LanguageSetting';
import type { SurfaceSettings } from '@/types/generated/SurfaceSettings';
import type { SurfaceStyle } from '@/types/generated/SurfaceStyle';
import { designColors, sheetColors } from '@/modules/editor/surface';
import { isLineWidth, MAX_LINE_WIDTH, MIN_LINE_WIDTH } from './lineWidth';
import { nextZoom, useUi } from './uiStore';

const SECONDARY =
  'text-ui inline-flex h-7 items-center gap-2 rounded-pw border border-muted px-3 text-fg disabled:opacity-60';
const FIELDSET = 'mb-5 border-0 p-0';
const LEGEND = 'text-ui mb-2 font-semibold tracking-wide text-muted uppercase';

export function GeneralSettings() {
  const t = useT();
  const state = useUi((store) => store.state);
  const update = useUi((store) => store.update);
  const applyState = useUi((store) => store.applyState);
  const [themeError, setThemeError] = useState<CommandError | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const name = useId();
  if (!state) {
    return null;
  }
  const { settings } = state;

  const languages: { value: LanguageSetting; label: string }[] = [
    { value: 'system', label: t('settings.language.system') },
    { value: 'de', label: 'Deutsch' },
    { value: 'en', label: 'English' },
  ];
  const themes = [
    { value: 'system', label: t('settings.theme.system') },
    { value: 'light', label: t('settings.theme.light') },
    { value: 'dark', label: t('settings.theme.dark') },
    ...state.customThemes.map((theme) => ({ value: `custom:${theme.id}`, label: theme.name, id: theme.id })),
  ];

  const importTheme = async (selected: File | undefined) => {
    setThemeError(null);
    if (!selected) {
      return;
    }
    const content = await selected.text();
    const result = await call('theme_import', { content });
    if (result.ok) {
      applyState(result.value);
    } else {
      setThemeError(result.error);
    }
  };

  const removeTheme = async (id: string) => {
    const result = await call('theme_remove', { id });
    if (result.ok) {
      applyState(result.value);
    } else {
      setThemeError(result.error);
    }
  };

  return (
    <div data-testid="settings-general">
      {state.readOnly ? (
        <p role="note" className="text-ui mb-4 text-danger">
          {t('error.settingsReadOnly')}
        </p>
      ) : null}
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{t('settings.language')}</legend>
        <div className="flex flex-col gap-1">
          {languages.map((language) => (
            <label key={language.value} className="text-ui flex items-center gap-2">
              <input
                type="radio"
                name={`${name}-language`}
                value={language.value}
                checked={settings.language === language.value}
                data-testid={`language-${language.value}`}
                onChange={() => void update({ language: language.value })}
              />
              {language.label}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{t('settings.theme')}</legend>
        <div className="flex flex-col gap-1">
          {themes.map((theme) => (
            <div key={theme.value} className="flex items-center gap-2">
              <label className="text-ui flex items-center gap-2">
                <input
                  type="radio"
                  name={`${name}-theme`}
                  value={theme.value}
                  checked={settings.theme === theme.value}
                  data-testid={`theme-${theme.value}`}
                  onChange={() => void update({ theme: theme.value })}
                />
                {theme.label}
              </label>
              {'id' in theme ? (
                <button
                  type="button"
                  className="inline-flex size-6 items-center justify-center rounded-pw text-muted hover:bg-surface hover:text-fg"
                  aria-label={t('settings.theme.remove', { name: theme.label })}
                  title={t('settings.theme.remove', { name: theme.label })}
                  onClick={() => void removeTheme(theme.id)}
                >
                  <Trash2 aria-hidden="true" className="size-3.5" />
                </button>
              ) : null}
            </div>
          ))}
        </div>
        <div className="mt-2">
          <button
            type="button"
            className={SECONDARY}
            data-testid="theme-import"
            onClick={() => {
              file.current?.click();
            }}
          >
            <Upload aria-hidden="true" className="size-3.5" />
            {t('settings.theme.import')}
          </button>
          <input
            ref={file}
            type="file"
            accept=".json,application/json"
            className="hidden"
            data-testid="theme-file"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(event) => {
              void importTheme(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <p className="text-ui mt-1 text-muted">{t('settings.theme.importHint')}</p>
          {themeError ? (
            <p role="alert" className="text-ui mt-1 text-danger" data-testid="theme-error">
              {errorText(t, themeError)}
            </p>
          ) : null}
        </div>
      </fieldset>

      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{t('settings.writing')}</legend>
        <label className="text-ui flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.limitLineWidth}
            data-testid="limit-line-width"
            onChange={(event) => void update({ limitLineWidth: event.target.checked })}
          />
          {t('settings.limitLineWidth')}
        </label>
        <LineWidth value={settings.lineWidth} disabled={!settings.limitLineWidth} />
        <Surface value={settings.surface} />
        <label className="text-ui mt-3 flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.autosaveExternal}
            data-testid="autosave-external"
            onChange={(event) => void update({ autosaveExternal: event.target.checked })}
          />
          {t('settings.autosaveExternal')}
        </label>
        <p className="text-ui mt-1 text-muted">{t('settings.autosaveExternalHint')}</p>
      </fieldset>

      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{t('settings.statistics')}</legend>
        <label className="text-ui flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.readingTime.visible}
            data-testid="reading-time"
            onChange={(event) =>
              void update({ readingTime: { ...settings.readingTime, visible: event.target.checked } })
            }
          />
          {t('settings.readingTime')}
        </label>
        <WordsPerMinute
          key={settings.readingTime.wordsPerMinute}
          value={settings.readingTime.wordsPerMinute}
          label={t('settings.wordsPerMinute')}
          onChange={(wordsPerMinute) =>
            void update({ readingTime: { ...settings.readingTime, wordsPerMinute } })
          }
        />
      </fieldset>

      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{t('settings.zoom')}</legend>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={SECONDARY}
            disabled={settings.zoom <= 0.5}
            onClick={() => void update({ zoom: nextZoom(settings.zoom, -1) })}
          >
            {t('command.zoom.out')}
          </button>
          <output className="text-ui min-w-14 text-center" data-testid="zoom-value">
            {Math.round(settings.zoom * 100)} %
          </output>
          <button
            type="button"
            className={SECONDARY}
            disabled={settings.zoom >= 2}
            onClick={() => void update({ zoom: nextZoom(settings.zoom, 1) })}
          >
            {t('command.zoom.in')}
          </button>
          <button
            type="button"
            className={SECONDARY}
            disabled={settings.zoom === 1}
            onClick={() => void update({ zoom: 1 })}
          >
            {t('command.zoom.reset')}
          </button>
        </div>
        <ZoomSpeed value={settings.zoomSpeed} />
      </fieldset>
    </div>
  );
}

/** Saving waits for a pause while the slider moves; the text follows at once. */
const LINE_WIDTH_SAVE_DELAY_MS = 250;

/**
 * Characters per line (ADR 0032): a slider and a number field. The writing
 * surface behind the dialog follows every step at once (live preview);
 * the value is saved after a short pause, or when the field is left.
 */
function LineWidth({ value, disabled }: { value: number; disabled: boolean }) {
  const t = useT();
  const id = useId();
  // What is typed or dragged; null shows the saved value.
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shown = draft ?? String(value);

  const save = (width: number) => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    void useUi
      .getState()
      .update({ lineWidth: width })
      .then(() => {
        setDraft(null);
      });
  };

  const change = (text: string) => {
    setDraft(text);
    const width = Number(text);
    if (!isLineWidth(width)) {
      return;
    }
    // Preview: the editor reads the width from the store.
    const state = useUi.getState().state;
    if (state) {
      useUi.setState({ state: { ...state, settings: { ...state.settings, lineWidth: width } } });
    }
    if (timer.current !== null) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => {
      save(width);
    }, LINE_WIDTH_SAVE_DELAY_MS);
  };

  const commit = () => {
    const width = Number(shown);
    if (isLineWidth(width)) {
      save(width);
    } else {
      setDraft(null);
    }
  };

  return (
    <div className="mt-2 flex flex-col gap-1">
      <div className="text-ui flex items-center gap-2">
        <label htmlFor={`${id}-range`}>{t('settings.lineWidth.label')}</label>
        <input
          id={`${id}-range`}
          type="range"
          min={MIN_LINE_WIDTH}
          max={MAX_LINE_WIDTH}
          step={5}
          value={isLineWidth(Number(shown)) ? shown : String(value)}
          disabled={disabled}
          aria-valuetext={t('settings.lineWidth.value', { count: shown })}
          data-testid="line-width-range"
          className="w-40 accent-accent disabled:opacity-60"
          onChange={(event) => {
            change(event.target.value);
          }}
          onBlur={commit}
        />
        <input
          type="number"
          min={MIN_LINE_WIDTH}
          max={MAX_LINE_WIDTH}
          step={1}
          value={shown}
          disabled={disabled}
          aria-label={t('settings.lineWidth.slider')}
          data-testid="line-width"
          className="w-20 rounded-pw border border-muted bg-surface px-2 py-0.5 text-fg disabled:opacity-60"
          onChange={(event) => {
            change(event.target.value);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              commit();
            }
          }}
        />
      </div>
      <p className="text-ui text-muted">{t('settings.lineWidth.hint')}</p>
    </div>
  );
}

const MIN_WORDS_PER_MINUTE = 50;
const MAX_WORDS_PER_MINUTE = 1000;

/** The reading speed: a draft while typing, saved once it is a valid number. */
function WordsPerMinute({
  value,
  label,
  onChange,
}: {
  value: number;
  label: string;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const commit = () => {
    const parsed = Number(draft);
    if (Number.isInteger(parsed) && parsed >= MIN_WORDS_PER_MINUTE && parsed <= MAX_WORDS_PER_MINUTE) {
      if (parsed !== value) {
        onChange(parsed);
      }
    } else {
      setDraft(String(value));
    }
  };
  return (
    <label className="text-ui mt-2 flex items-center gap-2">
      <input
        type="number"
        min={MIN_WORDS_PER_MINUTE}
        max={MAX_WORDS_PER_MINUTE}
        step={10}
        value={draft}
        data-testid="words-per-minute"
        className="w-20 rounded-pw border border-muted bg-surface px-2 py-0.5 text-fg"
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            commit();
          }
        }}
      />
      {label}
    </label>
  );
}

/** Saving waits for a pause while the colour picker moves; the sheet follows at once. */
const SURFACE_SAVE_DELAY_MS = 300;

const SURFACE_STYLES: readonly SurfaceStyle[] = ['both', 'background', 'border', 'none'];

/**
 * The writing surface as a sheet (ADR 0035): frame, colour of its own, or
 * both, and the colour. The writing surface behind the dialog follows at
 * once; the colour is saved after a short pause.
 */
function Surface({ value }: { value: SurfaceSettings }) {
  const t = useT();
  const id = useId();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const design = designColors();
  // The colour picker needs a colour: the design's sheet colour by default.
  const surfaceColor = (() => {
    const read = getComputedStyle(document.documentElement).getPropertyValue('--pw-color-surface').trim();
    return /^#[0-9a-f]{6}$/i.test(read) ? read : '#ffffff';
  })();
  const shown = value.color ?? surfaceColor;
  const adjusted =
    value.color !== null && value.style !== 'border' && value.style !== 'none'
      ? sheetColors(value.color, design).adjusted
      : false;

  const save = (next: SurfaceSettings) => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    void useUi.getState().update({ surface: next });
  };

  const preview = (next: SurfaceSettings) => {
    const state = useUi.getState().state;
    if (state) {
      useUi.setState({ state: { ...state, settings: { ...state.settings, surface: next } } });
    }
    if (timer.current !== null) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => {
      save(next);
    }, SURFACE_SAVE_DELAY_MS);
  };

  return (
    <div className="mt-3 flex flex-col gap-2" data-testid="surface-settings">
      <label htmlFor={`${id}-style`} className="text-ui flex items-center gap-2">
        {t('settings.surface.label')}
        <select
          id={`${id}-style`}
          className="h-7 rounded-pw border border-muted bg-surface px-2 text-fg"
          value={value.style}
          data-testid="surface-style"
          onChange={(event) => {
            save({ ...value, style: event.target.value as SurfaceStyle });
          }}
        >
          {SURFACE_STYLES.map((style) => (
            <option key={style} value={style}>
              {t(`settings.surface.${style}`)}
            </option>
          ))}
        </select>
      </label>
      <div className="text-ui flex items-center gap-2">
        <label htmlFor={`${id}-color`}>{t('settings.surface.color')}</label>
        <input
          id={`${id}-color`}
          type="color"
          value={shown}
          disabled={value.style === 'none'}
          data-testid="surface-color"
          className="h-7 w-12 cursor-pointer rounded-pw border border-muted bg-surface disabled:opacity-60"
          onChange={(event) => {
            preview({ ...value, color: event.target.value.toLowerCase() });
          }}
          onBlur={() => {
            if (timer.current !== null) {
              save(useUi.getState().state?.settings.surface ?? value);
            }
          }}
        />
        <button
          type="button"
          className={SECONDARY}
          disabled={value.color === null}
          data-testid="surface-color-reset"
          onClick={() => {
            save({ ...value, color: null });
          }}
        >
          {t('settings.surface.colorDefault')}
        </button>
      </div>
      {adjusted ? (
        <p className="text-ui text-muted" data-testid="surface-readable">
          {t('settings.surface.readable')}
        </p>
      ) : null}
    </div>
  );
}

/** Zoom strength of wheel and pinch in the Mesh and the PDF view (ADR 0033). */
function ZoomSpeed({ value }: { value: number }) {
  const t = useT();
  const locale = useLocale((state) => state.locale);
  const id = useId();
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? value;
  const save = (speed: number) => {
    void useUi
      .getState()
      .update({ zoomSpeed: speed })
      .then(() => {
        setDraft(null);
      });
  };
  return (
    <div className="text-ui mt-3 flex items-center gap-2">
      <label htmlFor={id}>{t('settings.zoomSpeed.label')}</label>
      <input
        id={id}
        type="range"
        min={0.25}
        max={4}
        step={0.25}
        value={shown}
        aria-valuetext={t('settings.zoomSpeed.value', { value: shown.toLocaleString(locale) })}
        data-testid="zoom-speed"
        className="w-40 accent-accent"
        onChange={(event) => {
          setDraft(Number(event.target.value));
        }}
        onPointerUp={() => {
          save(shown);
        }}
        onKeyUp={() => {
          save(shown);
        }}
        onBlur={() => {
          if (draft !== null) {
            save(draft);
          }
        }}
      />
      <output className="min-w-12" data-testid="zoom-speed-value">
        {t('settings.zoomSpeed.value', { value: shown.toLocaleString(locale) })}
      </output>
    </div>
  );
}
