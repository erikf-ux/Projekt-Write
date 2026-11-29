/**
 * A field for choosing an existing tag (ADR 0032, ARIA combobox pattern):
 * on focus it lists all tags at once, the most used first and with their
 * counts; typing filters the list. ArrowDown and ArrowUp move through it,
 * Enter takes the marked tag (or, where offered, the typed name as a new
 * one), Escape closes the list. At most `MAX_SHOWN` tags are rendered, so
 * a library with a thousand tags stays fast; typing narrows the rest.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useLocale, useT } from '@/i18n';
import type { TagSummary } from '@/types/generated/TagSummary';
import { useStructure } from './structureStore';
import { rankTags, tagCounts } from './tagSuggestions';

export const MAX_SHOWN = 100;

interface TagComboboxProps {
  /** Accessible name of the field; shown above it unless `labelHidden`. */
  label: string;
  labelHidden?: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  /** Tags that are not offered (already chosen). */
  exclude: readonly string[];
  onPick: (tag: TagSummary) => void;
  /** Enter without a marked tag: the typed text (a new tag). */
  onEnterText?: (text: string) => void;
  /** The list stays visible without focus (the filter panel of the Explorer). */
  alwaysOpen?: boolean;
  /** Attribute carrying the tag id on each option (tests). */
  optionAttribute: 'data-tag-suggestion' | 'data-tag-choice';
  inputTestId: string;
  listTestId?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  inputClassName?: string;
  /** Shown under the field, before the list. */
  hint?: ReactNode;
}

export function TagCombobox({
  label,
  labelHidden = false,
  query,
  onQueryChange,
  exclude,
  onPick,
  onEnterText,
  alwaysOpen = false,
  optionAttribute,
  inputTestId,
  listTestId,
  autoFocus = false,
  disabled = false,
  inputClassName = 'text-ui h-8 rounded-pw border border-muted bg-surface px-2 text-fg',
  hint,
}: TagComboboxProps) {
  const t = useT();
  const locale = useLocale((store) => store.locale);
  const tags = useStructure((store) => store.tags);
  const byElement = useStructure((store) => store.byElement);
  const id = useId();
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  const field = useRef<HTMLInputElement>(null);

  // A dialog focuses the field right after it mounts; where the webview
  // sends no focus event for that (an inactive window), the list opens
  // all the same.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (field.current !== null && document.activeElement === field.current) {
        setFocused(true);
      }
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);

  const counts = useMemo(() => tagCounts(byElement), [byElement]);
  const ranked = useMemo(
    () => rankTags(tags, counts, query, exclude, locale),
    [tags, counts, query, exclude, locale],
  );
  const shown = ranked.slice(0, MAX_SHOWN);
  const open = !disabled && (alwaysOpen || (focused && !dismissed)) && tags.length > 0;
  const current = active < shown.length ? active : -1;
  const optionId = (index: number) => `${id}-option-${String(index)}`;

  const pick = (tag: TagSummary) => {
    setActive(-1);
    onPick(tag);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        setDismissed(false);
        setActive(shown.length === 0 ? -1 : (current + 1) % shown.length);
        break;
      case 'ArrowUp':
        setDismissed(false);
        setActive(shown.length === 0 ? -1 : current <= 0 ? shown.length - 1 : current - 1);
        break;
      case 'Enter': {
        const marked = open && current >= 0 ? shown[current] : undefined;
        if (marked) {
          pick(marked.tag);
        } else if (onEnterText && query.trim() !== '') {
          onEnterText(query);
        } else {
          return;
        }
        break;
      }
      case 'Escape':
        if (query !== '' && alwaysOpen) {
          onQueryChange('');
        } else if (open && !alwaysOpen) {
          setDismissed(true);
          setActive(-1);
        } else {
          return;
        }
        // Not the dialog around it: the list (or the text) goes first.
        event.stopPropagation();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const input = (
    <input
      type="text"
      ref={field}
      role="combobox"
      aria-expanded={open}
      aria-controls={`${id}-list`}
      aria-autocomplete="list"
      aria-activedescendant={open && current >= 0 ? optionId(current) : undefined}
      aria-label={labelHidden ? label : undefined}
      data-autofocus={autoFocus ? true : undefined}
      data-testid={inputTestId}
      maxLength={100}
      autoComplete="off"
      spellCheck={false}
      disabled={disabled}
      className={inputClassName}
      value={query}
      onFocus={() => {
        setFocused(true);
        setDismissed(false);
      }}
      onBlur={() => {
        setFocused(false);
        setActive(-1);
      }}
      onClick={() => {
        setDismissed(false);
      }}
      onChange={(event) => {
        setDismissed(false);
        setActive(-1);
        onQueryChange(event.target.value);
      }}
      onKeyDown={onKeyDown}
    />
  );

  return (
    <div className="flex flex-col gap-1">
      {labelHidden ? (
        input
      ) : (
        <label className="flex flex-col gap-1">
          {label}
          {input}
        </label>
      )}
      {hint}
      <div hidden={!open} className="flex flex-col gap-0.5">
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label={t('tags.suggestions')}
          data-testid={listTestId}
          className="max-h-48 overflow-y-auto rounded-pw border border-muted p-0.5"
        >
          {shown.map(({ tag, count }, index) => (
            <li
              key={tag.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === current}
              aria-label={t('tags.option', { tag: tag.name, count })}
              {...{ [optionAttribute]: tag.id }}
              ref={(element) => {
                if (index === current) {
                  element?.scrollIntoView({ block: 'nearest' });
                }
              }}
              className={`flex cursor-default items-center justify-between gap-3 rounded-pw px-1.5 py-0.5 text-fg ${
                index === current ? 'bg-accent text-surface' : 'hover:bg-surface'
              }`}
              // The field keeps the focus, so typing goes on.
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={() => {
                pick(tag);
              }}
            >
              <span className="truncate"># {tag.name}</span>
              <span className={index === current ? '' : 'text-muted'}>{t('tags.usage', { count })}</span>
            </li>
          ))}
        </ul>
        {shown.length === 0 ? <p className="text-ui text-muted">{t('tags.noMatch')}</p> : null}
        {ranked.length > shown.length ? (
          <p className="text-ui text-muted">{t('tags.more', { count: ranked.length - shown.length })}</p>
        ) : null}
      </div>
    </div>
  );
}
