/**
 * Find and replace in documents behind the find bar. The Tiptap extension
 * finds and draws the hits and follows the changes of the text; which hit is
 * the current one and what replaces it follows the rule of `matches.ts`
 * (the extension starts at the top with every change of the bar and inserts
 * `$1` as it is written).
 */
import { FindAndReplacePluginKey, findNextIndex } from '@tiptap/extension-find-and-replace';
import type { Editor } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import type { SearchRequest } from '../session';
import { currentIsShown, eachMatch, isTemplate, replacementOf, samePattern } from './matches';

type Range = { from: number; to: number };

interface SearchState {
  request: SearchRequest;
  results: Range[];
  current: number | null;
}

function stateOf(editor: Editor): SearchState | null {
  const state = FindAndReplacePluginKey.getState(editor.state);
  if (!state) {
    return null;
  }
  return {
    request: {
      term: state.searchTerm,
      replacement: state.replaceTerm,
      caseSensitive: state.caseSensitive,
      wholeWord: state.wholeWord,
      regex: state.useRegex,
    },
    results: state.results,
    current: state.currentIndex,
  };
}

export function search(editor: Editor, request: SearchRequest): void {
  const running = stateOf(editor)?.request;
  if (!running) {
    return;
  }
  if (samePattern(running, request)) {
    if (running.replacement !== request.replacement) {
      editor.commands.setReplaceTerm(request.replacement);
    }
    return;
  }
  editor.view.dispatch(
    editor.state.tr.setMeta(FindAndReplacePluginKey, {
      searchTerm: request.term,
      replaceTerm: request.replacement,
      caseSensitive: request.caseSensitive,
      wholeWord: request.wholeWord,
      useRegex: request.regex,
    }),
  );
  followSelection(editor);
  if (!isShown(editor)) {
    // The selection stays: a longer term starts at the same place again.
    editor.view.dom.querySelector('.find-and-replace-result-current')?.scrollIntoView({ block: 'center' });
  }
}

/** Makes the first hit at or behind the cursor the current one. */
export function followSelection(editor: Editor): void {
  const state = stateOf(editor);
  if (!state) {
    return;
  }
  const index = findNextIndex(state.results, editor.state.selection.from);
  if (index !== state.current) {
    editor.view.dispatch(editor.state.tr.setMeta(FindAndReplacePluginKey, { currentIndex: index }));
  }
}

function select(editor: Editor, index: number): void {
  const result = stateOf(editor)?.results[index];
  if (!result) {
    return;
  }
  const { tr } = editor.state;
  editor.view.dispatch(
    tr
      .setSelection(TextSelection.create(tr.doc, result.from, result.to))
      .setMeta(FindAndReplacePluginKey, { currentIndex: index })
      .scrollIntoView(),
  );
}

/** Selects the current hit, or the one after it if it is selected already. */
export function findNext(editor: Editor): void {
  const { results = [], current = null } = stateOf(editor) ?? {};
  if (current === null) {
    return;
  }
  const { from, to } = editor.state.selection;
  const selected = results[current]?.from === from && results[current].to === to;
  select(editor, selected ? (current + 1) % results.length : current);
}

/** Selects the hit before the current one, before the first one the last. */
export function findPrevious(editor: Editor): void {
  const { results = [], current = null } = stateOf(editor) ?? {};
  if (current !== null) {
    select(editor, (current - 1 + results.length) % results.length);
  }
}

export function selectFirst(editor: Editor): void {
  select(editor, 0);
}

/** Replaces the current hit and selects the next one behind the new text. */
export function replaceCurrent(editor: Editor): void {
  const { request, results = [], current = null } = stateOf(editor) ?? {};
  const result = current === null ? undefined : results[current];
  if (!request || !result || current === null || !editor.isEditable) {
    return;
  }
  if (!isShown(editor)) {
    select(editor, current);
    return;
  }
  const { tr } = editor.state;
  const text = replacementsIn(editor.state.doc, request)(result);
  replaceRange(tr, result, text);
  const end = result.from + text.length;
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end)).scrollIntoView());
  const next = findNextIndex(stateOf(editor)?.results ?? [], end);
  if (next !== null) {
    select(editor, next);
  }
}

/** Replaces every hit in one step (one undo). */
export function replaceAll(editor: Editor): void {
  const { request, results = [] } = stateOf(editor) ?? {};
  if (!request || results.length === 0 || !editor.isEditable) {
    return;
  }
  const { doc, tr } = editor.state;
  const textOf = replacementsIn(doc, request);
  // From the end, so that the places before stay valid; hits of one text
  // node together, so that a long text takes few steps.
  for (let last = results.length - 1; last >= 0; last -= 1) {
    const end = results[last];
    if (!end) {
      break;
    }
    const node = textNodeAt(doc, end);
    let text = textOf(end);
    let { from } = end;
    while (node && last > 0) {
      const before = results[last - 1];
      if (!before || before.from < node.from) {
        break;
      }
      text = textOf(before) + node.text.slice(before.to - node.from, from - node.from) + text;
      from = before.from;
      last -= 1;
    }
    replaceRange(tr, { from, to: end.to }, text);
  }
  editor.view.dispatch(tr);
}

function replaceRange(tr: Transaction, { from, to }: Range, text: string): void {
  if (text === '') {
    // `insertText('')` would take an emptied paragraph away with its text.
    tr.delete(from, to);
  } else {
    tr.insertText(text, from, to);
  }
}

/** The text node that holds the whole hit, if there is one. */
function textNodeAt(doc: Node, { from, to }: Range): { from: number; text: string } | null {
  const $from = doc.resolve(from);
  const text = $from.parent.maybeChild($from.index())?.text;
  const start = from - $from.textOffset;
  return text !== undefined && to <= start + text.length ? { from: start, text } : null;
}

/** The replacement of each hit; the groups need the text around it. */
function replacementsIn(doc: Node, request: SearchRequest): (result: Range) => string {
  if (!isTemplate(request)) {
    return () => request.replacement;
  }
  const blocks = new Map<Node, Map<number, string>>();
  return ({ from }) => {
    const $from = doc.resolve(from);
    const block = $from.parent;
    let texts = blocks.get(block);
    if (!texts) {
      const found = new Map<number, string>();
      eachMatch(blockText(block), request, (hit) => {
        found.set(hit.from, replacementOf(request, hit, false));
      });
      blocks.set(block, found);
      texts = found;
    }
    return texts.get(textOffset(block, $from.parentOffset)) ?? request.replacement;
  };
}

/** The text of a block as the extension searches it: other nodes are one line break. */
function blockText(block: Node): string {
  let text = '';
  block.forEach((child) => {
    text += child.text ?? '\n';
  });
  return text;
}

function textOffset(block: Node, position: number): number {
  let offset = 0;
  block.forEach((child, start) => {
    if (start < position) {
      offset += child.isText ? Math.min(child.nodeSize, position - start) : 1;
    }
  });
  return offset;
}

function isShown(editor: Editor): boolean {
  if (stateOf(editor)?.current === null) {
    return true;
  }
  let scroller = editor.view.dom.parentElement;
  while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
    scroller = scroller.parentElement;
  }
  return currentIsShown(editor.view.dom, scroller);
}
