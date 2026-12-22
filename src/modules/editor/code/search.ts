/**
 * Find and replace in code (ADR 0044, decision 5) behind the app's find
 * bar, with the same options and the same matcher as in other documents
 * (`createSearchRegex` of the Tiptap extension: regular expressions in the
 * RE2 dialect, so no pattern can hang the editor).
 *
 * The results follow the text while the bar is open; only the visible ones
 * are drawn. As in other documents the first result is the current one
 * until "next" or "previous" selects another; replacing keeps the index,
 * so it then points at the following result.
 */
import { createSearchRegex } from '@tiptap/extension-find-and-replace';
import { EditorSelection, StateEffect, StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import type { SearchRequest, SearchResults } from '../session';

/** Results as start and end offsets, in pairs: `[from0, to0, from1, to1, …]`. */
export type Matches = readonly number[];

/** Every non-empty result of `request` in `text`, in order. */
export function findMatches(text: string, request: SearchRequest): number[] {
  const matcher = createSearchRegex(request.term, {
    caseSensitive: request.caseSensitive,
    useRegex: request.regex,
    wholeWord: request.wholeWord,
  });
  const matches: number[] = [];
  if (!matcher) {
    return matches;
  }
  if (matcher instanceof RegExp) {
    for (const match of text.matchAll(matcher)) {
      if (match[0].length > 0) {
        matches.push(match.index, match.index + match[0].length);
      }
    }
    return matches;
  }
  const found = matcher.matcher(text);
  while (found.find()) {
    const start = found.start();
    const end = found.end();
    if (end > start) {
      matches.push(start, end);
    }
  }
  return matches;
}

interface SearchState {
  request: SearchRequest | null;
  matches: Matches;
  current: number | null;
}

const EMPTY: SearchState = { request: null, matches: [], current: null };

const setRequest = StateEffect.define<SearchRequest | null>();
const setCurrent = StateEffect.define<number>();

const searchField = StateField.define<SearchState>({
  create: () => EMPTY,
  update(value, transaction) {
    let { request, current } = value;
    let rerun = transaction.docChanged && request !== null;
    let fresh = false;
    for (const effect of transaction.effects) {
      if (effect.is(setRequest)) {
        request = effect.value;
        rerun = request !== null;
        fresh = true;
      } else if (effect.is(setCurrent)) {
        current = effect.value;
      }
    }
    if (request === null) {
      return EMPTY;
    }
    if (!rerun) {
      return current === value.current ? value : { ...value, current };
    }
    const matches = findMatches(transaction.state.doc.toString(), request);
    const count = matches.length / 2;
    if (count === 0) {
      current = null;
    } else if (fresh || current === null) {
      current = 0;
    } else {
      current = Math.min(current, count - 1);
    }
    return { request, matches, current };
  },
});

const resultMark = Decoration.mark({ class: 'find-and-replace-result' });
const currentMark = Decoration.mark({ class: 'find-and-replace-result find-and-replace-result-current' });

/** The first result that ends after `position` (binary search). */
function firstEndingAfter(matches: Matches, position: number): number {
  let low = 0;
  let high = matches.length / 2;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((matches[middle * 2 + 1] ?? 0) <= position) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

function visibleMarks(view: EditorView): DecorationSet {
  const { matches, current } = view.state.field(searchField);
  if (matches.length === 0) {
    return Decoration.none;
  }
  const marks: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    for (let index = firstEndingAfter(matches, from); index < matches.length / 2; index += 1) {
      const start = matches[index * 2] ?? 0;
      if (start >= to) {
        break;
      }
      marks.push(
        (index === current ? currentMark : resultMark).range(start, matches[index * 2 + 1] ?? start),
      );
    }
  }
  return Decoration.set(marks, true);
}

const searchMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = visibleMarks(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.state.field(searchField) !== update.startState.field(searchField)
      ) {
        this.decorations = visibleMarks(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** The extension that holds and draws the results. */
export const codeSearch = [searchField, searchMarks];

function stateOf(state: EditorState): SearchState {
  return state.field(searchField, false) ?? EMPTY;
}

export function search(view: EditorView, request: SearchRequest): void {
  view.dispatch({ effects: setRequest.of(request.term === '' ? null : request) });
}

export function clearSearch(view: EditorView): void {
  if (stateOf(view.state).request !== null) {
    view.dispatch({ effects: setRequest.of(null) });
  }
}

export function searchResults(state: EditorState): SearchResults {
  const { matches, current } = stateOf(state);
  return { count: matches.length / 2, current };
}

function select(view: EditorView, index: number): void {
  const { matches } = stateOf(view.state);
  const from = matches[index * 2] ?? 0;
  const to = matches[index * 2 + 1] ?? from;
  view.dispatch({
    selection: EditorSelection.single(from, to),
    effects: [setCurrent.of(index), EditorView.scrollIntoView(from, { y: 'center' })],
  });
}

/** Selects the next result, after the last one the first. */
export function findNext(view: EditorView): void {
  const { matches, current } = stateOf(view.state);
  const count = matches.length / 2;
  if (count > 0) {
    select(view, current === null ? 0 : (current + 1) % count);
  }
}

/** Selects the previous result, before the first one the last. */
export function findPrevious(view: EditorView): void {
  const { matches, current } = stateOf(view.state);
  const count = matches.length / 2;
  if (count > 0) {
    select(view, current === null ? count - 1 : (current - 1 + count) % count);
  }
}

/** Replaces the current result; the index then points at the following one. */
export function replaceCurrent(view: EditorView): void {
  const { request, matches, current } = stateOf(view.state);
  if (request === null || current === null || view.state.readOnly) {
    return;
  }
  const from = matches[current * 2] ?? 0;
  const to = matches[current * 2 + 1] ?? from;
  view.dispatch({
    changes: { from, to, insert: request.replacement },
    selection: EditorSelection.cursor(from + request.replacement.length),
    userEvent: 'input.replace',
    scrollIntoView: true,
  });
}

/** Replaces every result in one step (one undo). */
export function replaceAll(view: EditorView): void {
  const { request, matches } = stateOf(view.state);
  if (request === null || matches.length === 0 || view.state.readOnly) {
    return;
  }
  const changes = [];
  for (let index = 0; index < matches.length; index += 2) {
    changes.push({ from: matches[index] ?? 0, to: matches[index + 1] ?? 0, insert: request.replacement });
  }
  view.dispatch({ changes, userEvent: 'input.replace.all' });
}
