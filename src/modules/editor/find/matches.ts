/**
 * What the find bar means by a hit, for both editors: documents
 * (`documentSearch.ts`) and code (`../code/search.ts`). The matcher is the
 * one of the Tiptap extension (`createSearchRegex`): regular expressions in
 * the RE2 dialect, so no pattern can hang the editor.
 *
 * One rule for both: the current hit is the first one at or behind the
 * cursor, after the last one the first. Enter selects it and then goes on
 * from hit to hit, "Ersetzen" changes the current hit and goes on behind the
 * new text.
 */
import { createSearchRegex } from '@tiptap/extension-find-and-replace';
import type { SearchRequest } from '../session';

/** Everything that decides which hits there are; the replacement does not. */
export type SearchPattern = Omit<SearchRequest, 'replacement'>;

export function samePattern(a: SearchPattern, b: SearchPattern): boolean {
  return (
    a.term === b.term &&
    a.caseSensitive === b.caseSensitive &&
    a.wholeWord === b.wholeWord &&
    a.regex === b.regex
  );
}

interface Hit {
  from: number;
  to: number;
  groupCount: number;
  group: (index: number) => string;
}

/** Calls `visit` for every non-empty hit in `text`, in order. */
export function eachMatch(text: string, pattern: SearchPattern, visit: (hit: Hit) => void): void {
  const matcher = createSearchRegex(pattern.term, {
    caseSensitive: pattern.caseSensitive,
    useRegex: pattern.regex,
    wholeWord: pattern.wholeWord,
  });
  if (matcher instanceof RegExp) {
    for (const match of text.matchAll(matcher)) {
      if (match[0].length > 0) {
        const to = match.index + match[0].length;
        visit({ from: match.index, to, groupCount: 0, group: () => match[0] });
      }
    }
    return;
  }
  const found = matcher?.matcher(text);
  while (found?.find()) {
    if (found.end() > found.start()) {
      visit({
        from: found.start(),
        to: found.end(),
        groupCount: found.groupCount(),
        group: (index) => found.group(index) ?? '',
      });
    }
  }
}

/** Whether the replacement differs from hit to hit or holds escapes. */
export function isTemplate(request: SearchRequest): boolean {
  return request.regex && /[$\\]/.test(request.replacement);
}

/**
 * The text that replaces `hit`. With a regular expression `$1` to `$99`
 * stand for its groups, `$&` (or `$0`) for the whole hit and `$$` for a
 * dollar sign; a group the expression does not have stays as it is written.
 * In code (`escapes`) `\n`, `\t` and `\\` work too, because its field has
 * one line and Tab leaves it.
 */
export function replacementOf(request: SearchRequest, hit: Hit, escapes: boolean): string {
  if (!isTemplate(request)) {
    return request.replacement;
  }
  return request.replacement.replace(
    /\$([$&]|\d{1,2})|\\([nt\\])/g,
    (written: string, reference: string | undefined, escape: string | undefined) => {
      if (reference === undefined) {
        return !escapes ? written : escape === 'n' ? '\n' : escape === 't' ? '\t' : '\\';
      }
      if (reference === '$') {
        return '$';
      }
      if (reference === '&') {
        return hit.group(0);
      }
      if (Number(reference) <= hit.groupCount) {
        return hit.group(Number(reference));
      }
      // `$12` with fewer than twelve groups: the first group, then a 2.
      const first = Number(reference.charAt(0));
      return reference.length === 2 && first <= hit.groupCount
        ? `${hit.group(first)}${reference.charAt(1)}`
        : written;
    },
  );
}

/**
 * Whether the mark of the current hit lies in the visible part of `scroller`
 * (`null`: of the window). "Ersetzen" changes nothing the user cannot see.
 */
export function currentIsShown(content: HTMLElement, scroller: HTMLElement | null): boolean {
  const mark = content.querySelector('.find-and-replace-result-current')?.getBoundingClientRect();
  if (!mark) {
    return false;
  }
  const box = scroller?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
  return mark.bottom >= box.top && mark.top <= box.bottom;
}
