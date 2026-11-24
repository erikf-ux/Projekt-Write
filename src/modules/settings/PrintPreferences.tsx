/**
 * Settings › Drucken (ADR 0030): the print templates with header, footer
 * and page layout. Create, rename (the name field), duplicate, delete and
 * make default; the quick selection before printing lists them.
 */
import { useId, useRef, useState, type ReactNode } from 'react';
import { ask } from '@/components/prompt/promptStore';
import { useLocale, useT, type MessageKey } from '@/i18n';
import {
  DEFAULT_PRINT_SETTINGS,
  expandText,
  localizePlaceholders,
  MAX_FIELD_CHARS,
  MAX_FONT_SIZE,
  MAX_MARGIN,
  MAX_NAME_CHARS,
  MAX_TEMPLATES,
  MIN_FONT_SIZE,
  MIN_MARGIN,
  newTemplateId,
  PLACEHOLDER_NAMES,
  PRINT_FIELDS,
  uniqueName,
  withCopy,
  withoutTemplate,
  withTemplate,
  type PrintValues,
} from '@/modules/export/printTemplate';
import type { PaperSize } from '@/types/generated/PaperSize';
import type { PrintBand } from '@/types/generated/PrintBand';
import type { PrintSettings } from '@/types/generated/PrintSettings';
import type { PrintTemplate } from '@/types/generated/PrintTemplate';
import { useUi } from './uiStore';

const SECONDARY =
  'text-ui inline-flex h-7 items-center gap-2 rounded-pw border border-muted px-3 text-fg disabled:opacity-60';
const INPUT = 'text-ui h-7 rounded-pw border border-muted bg-surface px-2 text-fg';
const FIELDSET = 'mb-5 border-0 p-0';
const LEGEND = 'text-ui mb-2 font-semibold tracking-wide text-muted uppercase';

const PAPERS: { value: PaperSize; label: string }[] = [
  { value: 'a4', label: 'A4' },
  { value: 'a5', label: 'A5' },
  { value: 'letter', label: 'Letter' },
  { value: 'legal', label: 'Legal' },
];
const SIDES = ['left', 'center', 'right'] as const;
const MARGINS = ['top', 'right', 'bottom', 'left'] as const;

/** Sets an input's value the way typing does, so React sees the change. */
function typeInto(input: HTMLInputElement, text: string): void {
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  const next = input.value.slice(0, start) + text + input.value.slice(end);
  if (next.length > MAX_FIELD_CHARS) {
    return;
  }
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, next);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.setSelectionRange(start + text.length, start + text.length);
}

export function PrintPreferences() {
  const t = useT();
  const locale = useLocale((state) => state.locale);
  const state = useUi((store) => store.state);
  const update = useUi((store) => store.update);
  const listId = useId();
  const [editingId, setEditingId] = useState<string | null>(null);
  /** The header or footer field that had the focus last (for the placeholders). */
  const lastField = useRef<HTMLInputElement | null>(null);
  if (!state) {
    return null;
  }
  const settings = state.settings.print;
  const editing =
    settings.templates.find((template) => template.id === editingId) ??
    settings.templates.find((template) => template.id === settings.defaultTemplate) ??
    settings.templates[0];
  if (!editing) {
    return null;
  }
  const save = (next: PrintSettings) => update({ print: next });
  const change = (next: PrintTemplate) => void save(withTemplate(settings, next));
  const changeBand = (part: 'header' | 'footer', next: Partial<PrintBand>) => {
    change({ ...editing, [part]: { ...editing[part], ...next } });
  };

  const create = () => {
    const base = DEFAULT_PRINT_SETTINGS.templates[0] ?? editing;
    const template: PrintTemplate = {
      ...structuredClone(base),
      id: newTemplateId(),
      name: uniqueName(settings, t('settings.print.newName')),
    };
    setEditingId(template.id);
    void save({ ...settings, templates: [...settings.templates, template] });
  };
  const duplicate = () => {
    const next = withCopy(settings, editing, t('settings.print.copyName', { name: editing.name }));
    const copy = next.templates.find((template) => !settings.templates.includes(template));
    setEditingId(copy?.id ?? null);
    void save(next);
  };
  const remove = async () => {
    const answer = await ask({
      titleKey: 'settings.print.deleteTitle',
      textKey: 'settings.print.deleteText',
      params: { name: editing.name },
      choices: [
        { id: 'delete', labelKey: 'settings.print.delete', tone: 'danger' },
        { id: 'cancel', labelKey: 'print.choice.cancel' },
      ],
      cancel: 'cancel',
      testId: 'print-template-delete-prompt',
    });
    if (answer === 'delete') {
      setEditingId(null);
      await save(withoutTemplate(settings, editing.id));
    }
  };

  const example: PrintValues = {
    title: t('settings.print.field.title'),
    date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date()),
    time: new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(new Date()),
    library: t('settings.print.field.library'),
    subnet: t('settings.print.field.subnet'),
    author: settings.author || t('settings.print.author'),
  };
  const preview = (band: PrintBand) =>
    SIDES.map((side) => expandText(band[side], example, { page: 2, pages: 3 })).join(' | ');

  return (
    <div data-testid="settings-print">
      <p className="text-ui mb-4 text-muted">{t('settings.print.about')}</p>
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{t('settings.print.templates')}</legend>
        <div className="flex flex-wrap items-start gap-3">
          <select
            id={listId}
            size={Math.min(Math.max(settings.templates.length, 3), 8)}
            aria-label={t('settings.print.templateList')}
            className="text-ui min-w-52 rounded-pw border border-muted bg-surface p-1 text-fg"
            data-testid="print-template-list"
            value={editing.id}
            onChange={(event) => {
              setEditingId(event.target.value);
            }}
          >
            {settings.templates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.id === settings.defaultTemplate
                  ? `${template.name} (${t('print.template.default')})`
                  : template.name}
              </option>
            ))}
          </select>
          <div className="flex flex-col gap-1">
            <button
              type="button"
              className={SECONDARY}
              data-testid="print-template-new"
              disabled={settings.templates.length >= MAX_TEMPLATES}
              onClick={create}
            >
              {t('settings.print.new')}
            </button>
            <button
              type="button"
              className={SECONDARY}
              data-testid="print-template-duplicate"
              disabled={settings.templates.length >= MAX_TEMPLATES}
              onClick={duplicate}
            >
              {t('settings.print.duplicate')}
            </button>
            <button
              type="button"
              className={SECONDARY}
              data-testid="print-template-delete"
              disabled={settings.templates.length <= 1}
              onClick={() => void remove()}
            >
              {t('settings.print.delete')}
            </button>
            <button
              type="button"
              className={SECONDARY}
              data-testid="print-template-default"
              disabled={editing.id === settings.defaultTemplate}
              onClick={() => void save({ ...settings, defaultTemplate: editing.id })}
            >
              {t('settings.print.makeDefault')}
            </button>
          </div>
        </div>
      </fieldset>

      <fieldset className={FIELDSET} key={editing.id} data-testid="print-template-editor">
        <legend className={LEGEND}>{t('settings.print.edit', { name: editing.name })}</legend>
        {editing.id === settings.defaultTemplate ? (
          <p className="text-ui mb-2 text-muted">{t('settings.print.isDefault')}</p>
        ) : null}
        <DraftText
          label={t('settings.print.name')}
          value={editing.name}
          maxLength={MAX_NAME_CHARS}
          testId="print-template-name"
          onCommit={(name) => {
            if (name.trim() !== '') {
              change({ ...editing, name: name.trim() });
              return true;
            }
            return false;
          }}
        />
        {(['header', 'footer'] as const).map((part) => (
          <div key={part} className="mt-3" data-testid={`print-${part}-fields`}>
            <p className="text-ui mb-1 font-medium text-fg">{t(`settings.print.${part}`)}</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {SIDES.map((side) => (
                <DraftText
                  key={side}
                  label={t(`settings.print.${side}`)}
                  value={localizePlaceholders(editing[part][side], locale)}
                  maxLength={MAX_FIELD_CHARS}
                  testId={`print-${part}-${side}`}
                  onFocus={(input) => {
                    lastField.current = input;
                  }}
                  onCommit={(text) => {
                    changeBand(part, { [side]: text });
                    return true;
                  }}
                />
              ))}
            </div>
            <label className="text-ui mt-1 flex items-center gap-2">
              <input
                type="checkbox"
                checked={editing[part].line}
                data-testid={`print-${part}-line`}
                onChange={(event) => {
                  changeBand(part, { line: event.target.checked });
                }}
              />
              {t(part === 'header' ? 'settings.print.headerLine' : 'settings.print.footerLine')}
            </label>
            <p className="text-ui mt-1 truncate text-muted" data-testid={`print-${part}-preview`}>
              {t('settings.print.preview')}: {preview(editing[part])}
            </p>
          </div>
        ))}

        <div className="mt-3" role="group" aria-label={t('settings.print.placeholders')}>
          <p className="text-ui mb-1 font-medium text-fg">{t('settings.print.placeholders')}</p>
          <div className="flex flex-wrap gap-1">
            {PRINT_FIELDS.map((field) => {
              const token = `{${PLACEHOLDER_NAMES[locale][field]}}`;
              return (
                <button
                  key={field}
                  type="button"
                  className="text-ui rounded-pw border border-muted px-2 py-0.5 font-mono text-fg hover:bg-surface"
                  title={t(`settings.print.field.${field}` as MessageKey)}
                  aria-label={`${token}: ${t(`settings.print.field.${field}` as MessageKey)}`}
                  data-testid={`print-placeholder-${field}`}
                  // The field keeps the focus and the cursor.
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => {
                    const input = lastField.current;
                    if (input?.isConnected) {
                      input.focus();
                      typeInto(input, token);
                    }
                  }}
                >
                  {token}
                </button>
              );
            })}
          </div>
          <p className="text-ui mt-1 text-muted">
            {t('settings.print.placeholdersHint', { example: `{${PLACEHOLDER_NAMES[locale].title}}` })}
          </p>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-4">
          <DraftNumber
            label={t('settings.print.fontSize')}
            value={editing.fontSize}
            min={MIN_FONT_SIZE}
            max={MAX_FONT_SIZE}
            testId="print-font-size"
            onCommit={(fontSize) => {
              change({ ...editing, fontSize });
            }}
          />
          <label className="text-ui flex items-center gap-2">
            {t('settings.print.paper')}
            <select
              className={INPUT}
              value={editing.paper}
              data-testid="print-paper"
              onChange={(event) => {
                change({ ...editing, paper: event.target.value as PaperSize });
              }}
            >
              {PAPERS.map((paper) => (
                <option key={paper.value} value={paper.value}>
                  {paper.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="text-ui mt-2 flex items-center gap-2">
          <input
            type="checkbox"
            checked={editing.firstPage}
            data-testid="print-first-page"
            onChange={(event) => {
              change({ ...editing, firstPage: event.target.checked });
            }}
          />
          {t('settings.print.firstPage')}
        </label>
        <div className="mt-3" role="group" aria-label={t('settings.print.margins')}>
          <p className="text-ui mb-1 font-medium text-fg">{t('settings.print.margins')}</p>
          <div className="flex flex-wrap gap-3">
            {MARGINS.map((side) => (
              <DraftNumber
                key={side}
                label={t(`settings.print.margin.${side}`)}
                value={editing.margins[side]}
                min={MIN_MARGIN}
                max={MAX_MARGIN}
                testId={`print-margin-${side}`}
                onCommit={(value) => {
                  change({ ...editing, margins: { ...editing.margins, [side]: value } });
                }}
              />
            ))}
          </div>
        </div>
        <p className="text-ui mt-2 text-muted">{t('settings.print.linuxNote')}</p>
      </fieldset>

      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{t('settings.print.author')}</legend>
        <DraftText
          label={t('settings.print.author')}
          value={settings.author}
          maxLength={100}
          testId="print-author"
          onCommit={(author) => {
            void save({ ...settings, author: author.trim() });
            return true;
          }}
        />
        <p className="text-ui mt-1 text-muted">
          {t('settings.print.authorHint', { example: `{${PLACEHOLDER_NAMES[locale].author}}` })}
        </p>
      </fieldset>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="text-ui flex flex-col gap-0.5 text-fg">
      <span className="text-muted">{label}</span>
      {children}
    </label>
  );
}

/**
 * A text saved when the field is left or Enter is pressed. `onCommit`
 * returns false to refuse the text (the field shows the saved value again).
 */
function DraftText({
  label,
  value,
  maxLength,
  testId,
  onCommit,
  onFocus,
}: {
  label: string;
  value: string;
  maxLength: number;
  testId: string;
  onCommit: (text: string) => boolean;
  onFocus?: (input: HTMLInputElement) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  // A new saved value (another template, an import) replaces the draft.
  if (shown !== value) {
    setShown(value);
    setDraft(value);
  }
  const commit = () => {
    if (draft !== value && !onCommit(draft)) {
      setDraft(value);
    }
  };
  return (
    <Field label={label}>
      <input
        type="text"
        className={INPUT}
        value={draft}
        maxLength={maxLength}
        data-testid={testId}
        onChange={(event) => {
          // Line breaks and other control characters have no place here.
          setDraft(event.target.value.replace(/\p{Cc}/gu, ''));
        }}
        onFocus={(event) => onFocus?.(event.currentTarget)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            commit();
          }
        }}
      />
    </Field>
  );
}

/** A whole number in a range, saved when valid; otherwise the saved value comes back. */
function DraftNumber({
  label,
  value,
  min,
  max,
  testId,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  testId: string;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setDraft(String(value));
  }
  const commit = () => {
    const parsed = Number(draft);
    if (Number.isInteger(parsed) && parsed >= min && parsed <= max) {
      if (parsed !== value) {
        onCommit(parsed);
      }
    } else {
      setDraft(String(value));
    }
  };
  return (
    <Field label={label}>
      <input
        type="number"
        min={min}
        max={max}
        className={`${INPUT} w-20`}
        value={draft}
        data-testid={testId}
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
    </Field>
  );
}
