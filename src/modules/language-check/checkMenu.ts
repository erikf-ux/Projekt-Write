/**
 * The entries of a finding in the context menu of the writing surface
 * (section 14): suggestions (at most five, in the order of section 14),
 * "add to dictionary" with one click and "ignore"; for the rules their
 * replacement. They lead the menu of the writing surface
 * (`modules/editor/EditorMenu.tsx`, ADR 0032), which opens with the right
 * mouse button, the context menu key or `Shift + F10`.
 */
import type { EditorView } from '@tiptap/pm/view';
import type { ContextMenuItem } from '@/components/ContextMenu';
import { translate, useLocale, type MessageKey } from '@/i18n';
import { call } from '@/services/ipc';
import { useLanguage } from './languageStore';
import { findingAt, replaceFinding, type FindingSpec } from './plugin';

function t(key: MessageKey, params?: Record<string, string | number>): string {
  return translate(useLocale.getState().locale, key, params);
}

function replacementLabel(finding: FindingSpec, replacement: string): string {
  if (finding.finding.rule === 'doubleWord') {
    return t('language.menu.removeRepeat');
  }
  if (finding.finding.rule === 'doubleSpace') {
    return t('language.menu.oneSpace');
  }
  return replacement;
}

function apply(view: EditorView, finding: FindingSpec, replacement: string): void {
  replaceFinding(view, finding, replacement);
  view.focus();
}

function spellingItems(view: EditorView, finding: FindingSpec, word: string, suggestions: string[] | null) {
  const items: ContextMenuItem[] = [];
  if (suggestions === null) {
    items.push({ id: 'searching', label: t('language.menu.searching'), onSelect: () => undefined });
  } else if (suggestions.length === 0) {
    items.push({ id: 'none', label: t('language.menu.none'), onSelect: () => undefined });
  } else {
    suggestions.forEach((suggestion, index) => {
      items.push({
        id: `suggestion-${String(index)}`,
        label: suggestion,
        onSelect: () => {
          apply(view, finding, suggestion);
        },
      });
    });
  }
  items.push({
    id: 'add',
    label: t('language.menu.add', { word }),
    onSelect: () => {
      void call('dictionary_add_word', { word, defaultName: t('language.ownWordsName') }).then((result) => {
        if (result.ok) {
          useLanguage.getState().bump();
        }
      });
    },
  });
  items.push({
    id: 'ignore',
    label: t('language.menu.ignore'),
    onSelect: () => {
      useLanguage.getState().ignore(word);
    },
  });
  return items;
}

/**
 * The entries for the finding at `position`, or null when there is none.
 * Spelling suggestions come later: `onSuggestions` receives the entries
 * again once they are there.
 */
export function checkMenuItems(
  view: EditorView,
  position: number,
  documentId: string | null,
  onSuggestions: (items: ContextMenuItem[]) => void,
): ContextMenuItem[] | null {
  const finding = findingAt(view.state, position);
  if (!finding) {
    return null;
  }
  const word = view.state.doc.textBetween(finding.from, finding.to);
  if (finding.finding.kind !== 'spelling') {
    const items: ContextMenuItem[] = finding.finding.replacements.map((replacement, index) => ({
      id: `replacement-${String(index)}`,
      label: replacementLabel(finding, replacement),
      onSelect: () => {
        apply(view, finding, replacement);
      },
    }));
    // LanguageTool explains its findings; the explanation leads the menu.
    if (items.length === 0 || (finding.finding.message && finding.finding.rule.startsWith('lt:'))) {
      items.unshift({
        id: 'message',
        label: finding.finding.message ?? t(`language.rule.${finding.finding.rule}` as MessageKey),
        onSelect: () => undefined,
      });
    }
    return items;
  }
  void call('language_suggest', {
    ...(documentId ? { documentId } : {}),
    word,
    language: finding.language,
  }).then((result) => {
    const suggestions = result.ok && Array.isArray(result.value) ? result.value : [];
    onSuggestions(spellingItems(view, finding, word, suggestions));
  });
  return spellingItems(view, finding, word, null);
}
