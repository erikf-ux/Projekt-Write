/**
 * Find and replace in code (ADR 0044, decision 5) behind the app's find
 * bar, with the same options, the same matcher and the same rule for the
 * current hit as in other documents (`../find/matches.ts`).
 *
 * The results follow the text while the bar is open; only the visible ones
 * are drawn.
 */
import {
  EditorSelection,
  StateEffect,
  StateField,
  type ChangeSpec,
  type EditorState,
  type Range,
} from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { currentIsShown, eachMatch, replacementOf, samePattern, type SearchPattern } from '../find/matches';
import type { SearchRequest, SearchResults } from '../session';

/** Results as start and end offsets, in pairs: `[from0, to0, from1, to1, …]`. */
export type Matches = readonly number[];

/**
 * In code `^` and `$` mean the lines, not the whole file. (In a document a
 * paragraph is a text of its own, there they do so anyway.)
 */
function byLine(pattern: SearchPattern): SearchPattern {
  return pattern.regex && pattern.term !== '' ? { ...pattern, term: `(?m)${pattern.term}` } : pattern;
}

/** Every non-empty result of `pattern` in `text`, in order. */
export function findMatches(text: string, pattern: SearchPattern): number[] {
  const matches: number[] = [];
  eachMatch(text, byLine(pattern), ({ from, to }) => {
    matches.push(from, to);
  });
  return matches;
}

interface SearchState {
  request: SearchRequest | null;
  matches: Matches;
  current: number | null;
}

const EMPTY: SearchState = { request: null, matches: [], current: null };

const setRequest = StateEffect.define<SearchRequest | null>();

const searchField = StateField.define<SearchState>({
  create: () => EMPTY,
  update(value, transaction) {
    let { request, matches } = value;
    for (const effect of transaction.effects) {
      if (effect.is(setRequest)) {
        request = effect.value;
      }
    }
    if (request === null) {
      return EMPTY;
    }
    if (transaction.docChanged || value.request === null || !samePattern(value.request, request)) {
      matches = findMatches(transaction.newDoc.toString(), request);
    }
    const current = firstFrom(matches, transaction.newSelection.main.from);
    return request === value.request && matches === value.matches && current === value.current
      ? value
      : { request, matches, current };
  },
});

/** The first result at or behind `position`, after the last one the first (binary search). */
function firstFrom(matches: Matches, position: number): number | null {
  const count = matches.length / 2;
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((matches[middle * 2] ?? 0) < position) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return count === 0 ? null : low % count;
}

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
  const running = stateOf(view.state).request;
  const isNew = running === null || !samePattern(running, request);
  view.dispatch({ effects: setRequest.of(request.term === '' ? null : request) });
  const { matches, current } = stateOf(view.state);
  if (isNew && current !== null && !isShown(view)) {
    // The selection stays: a longer term starts at the same place again.
    view.dispatch({ effects: EditorView.scrollIntoView(matches[current * 2] ?? 0, { y: 'center' }) });
  }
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

function isShown(view: EditorView): boolean {
  return currentIsShown(view.contentDOM, view.scrollDOM);
}

/** Selects a result; it is then the current one. */
function select(view: EditorView, index: number): void {
  const { matches } = stateOf(view.state);
  const from = matches[index * 2] ?? 0;
  const to = matches[index * 2 + 1] ?? from;
  view.dispatch({
    selection: EditorSelection.single(from, to),
    effects: EditorView.scrollIntoView(from, { y: 'center' }),
  });
}

/** Selects the current result, or the one after it if it is selected already. */
export function findNext(view: EditorView): void {
  const { matches, current } = stateOf(view.state);
  if (current !== null) {
    const { from, to } = view.state.selection.main;
    const selected = matches[current * 2] === from && matches[current * 2 + 1] === to;
    select(view, selected ? (current + 1) % (matches.length / 2) : current);
  }
}

/** Selects the result before the current one, before the first one the last. */
export function findPrevious(view: EditorView): void {
  const { matches, current } = stateOf(view.state);
  const count = matches.length / 2;
  if (current !== null) {
    select(view, (current - 1 + count) % count);
  }
}

/** Replaces the current result and selects the next one behind the new text. */
export function replaceCurrent(view: EditorView): void {
  const { request, matches, current } = stateOf(view.state);
  if (request === null || current === null || view.state.readOnly) {
    return;
  }
  if (!isShown(view)) {
    select(view, current);
    return;
  }
  const from = matches[current * 2] ?? 0;
  const change = replacements(view.state, request).find((replacement) => replacement.from === from);
  if (!change) {
    return;
  }
  view.dispatch({
    changes: change,
    selection: EditorSelection.cursor(from + change.insert.length),
    userEvent: 'input.replace',
    scrollIntoView: true,
  });
  const next = stateOf(view.state).current;
  if (next !== null) {
    select(view, next);
  }
}

/** Replaces every result in one step (one undo). */
export function replaceAll(view: EditorView): void {
  const { request, matches } = stateOf(view.state);
  if (request === null || matches.length === 0 || view.state.readOnly) {
    return;
  }
  const changes: ChangeSpec[] = replacements(view.state, request);
  view.dispatch({ changes, userEvent: 'input.replace.all' });
}

function replacements(
  state: EditorState,
  request: SearchRequest,
): { from: number; to: number; insert: string }[] {
  const changes: { from: number; to: number; insert: string }[] = [];
  eachMatch(state.doc.toString(), byLine(request), (hit) => {
    changes.push({ from: hit.from, to: hit.to, insert: replacementOf(request, hit, true) });
  });
  return changes;
}
