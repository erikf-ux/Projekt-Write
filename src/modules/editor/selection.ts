/**
 * What is selected, whatever the kind of selection. Several table cells are
 * one selection with a range for each cell; its `from` and `to` are only
 * those of the cell where the selection ended.
 */
import type { EditorState, Selection } from '@tiptap/pm/state';
import { leafText } from './statistics';

export interface SelectedRange {
  from: number;
  to: number;
}

/** The selected ranges in the order of the document. */
export function selectedRanges(selection: Selection): SelectedRange[] {
  return selection.ranges
    .map(({ $from, $to }) => ({ from: $from.pos, to: $to.pos }))
    .sort((a, b) => a.from - b.from);
}

/**
 * The selected text. Several cells read as a spreadsheet copies them: tabs
 * between the cells and a line feed after each row, also after a single
 * one, so the find bar never takes them for a term on one line.
 */
export function selectedText({ doc, selection }: EditorState): string {
  const ranges = selectedRanges(selection);
  const texts = ranges.map(({ from, to }) => doc.textBetween(from, to, '\n', leafText));
  if (ranges.length === 1) {
    return texts.join('');
  }
  const rows = new Map<number, string[]>();
  ranges.forEach(({ from }, index) => {
    const row = doc.resolve(from).before(-1);
    rows.set(row, [...(rows.get(row) ?? []), (texts[index] ?? '').replaceAll('\n', ' ')]);
  });
  return Array.from(rows.values(), (cells) => `${cells.join('\t')}\n`).join('');
}
