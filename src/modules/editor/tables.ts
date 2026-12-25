/**
 * Working on a table (section 12): rows, columns and the header row.
 *
 * "Erste Zeile als Kopfzeile" is a property of the table, as in Word: as
 * long as it is on, the first row is the header row, also after that row
 * was deleted or another one was put above it.
 *
 * In a Markdown document it is always on. `MarkdownTables` keeps every
 * table there in the form Markdown can hold, whatever changed it: a paste
 * from Excel or Word, the Tab key, a command.
 */
import { Extension, type Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, type Transaction } from '@tiptap/pm/state';
import { isInTable, selectedRect, TableMap } from '@tiptap/pm/tables';
import { create } from 'zustand';

/** The changes of Tiptap's table extension that keep the table. */
export type TableChange =
  'addRowBefore' | 'addRowAfter' | 'addColumnBefore' | 'addColumnAfter' | 'deleteRow' | 'deleteColumn';

export { isInTable };

function isHeaderRow(row: ProseMirrorNode | null): boolean {
  return row !== null && row.content.content.every((cell) => cell.type.name === 'tableHeader');
}

/** Makes the cells of a row header cells or normal ones. */
function setHeaderRow(tr: Transaction, table: number, index: number, header: boolean): void {
  const node = tr.doc.nodeAt(table);
  if (!node || index >= node.childCount) {
    return;
  }
  const type = node.type.schema.nodes[header ? 'tableHeader' : 'tableCell'];
  let row = table + 1;
  for (let before = 0; before < index; before++) {
    row += node.child(before).nodeSize;
  }
  node.child(index).forEach((cell, offset) => {
    if (type && cell.type !== type) {
      tr.setNodeMarkup(row + 1 + offset, type, cell.attrs);
    }
  });
}

/** Whether the first row of the table at the cursor is a header row. */
export function hasHeaderRow(editor: Editor): boolean {
  return isInTable(editor.state) && isHeaderRow(selectedRect(editor.state).table.firstChild);
}

export function toggleHeaderRow(editor: Editor): void {
  if (!isInTable(editor.state)) {
    return;
  }
  const { table, tableStart } = selectedRect(editor.state);
  editor
    .chain()
    .focus()
    .command(({ tr }) => {
      setHeaderRow(tr, tableStart - 1, 0, !isHeaderRow(table.firstChild));
      return true;
    })
    .run();
}

/** Adds or deletes rows and columns at the cursor, or at the selected cells. */
export function changeTable(editor: Editor, change: TableChange): void {
  if (!isInTable(editor.state)) {
    return;
  }
  const { table, tableStart, map, top, bottom, left, right } = selectedRect(editor.state);
  // Without its last row or column there is no table.
  if (
    (change === 'deleteRow' && top === 0 && bottom === map.height) ||
    (change === 'deleteColumn' && left === 0 && right === map.width)
  ) {
    editor.chain().focus().deleteTable().run();
    return;
  }
  const header = isHeaderRow(table.firstChild);
  const chain = editor.chain().focus();
  chain[change]()
    .command(({ tr }) => {
      if (header) {
        setHeaderRow(tr, tableStart - 1, 0, true);
        if (change === 'addRowBefore' && top === 0) {
          // The old header row is an ordinary row below the new one.
          setHeaderRow(tr, tableStart - 1, 1, false);
        }
      }
      return true;
    })
    .run();
}

/**
 * The alignment most cells of a column with content have; one that is set
 * wins against none. A new empty cell takes the one of its column.
 */
function columnAlignment(cells: readonly ProseMirrorNode[]): string | null {
  const filled = cells.filter((cell) => cell.content.size > 2);
  const counts = new Map<string | null, number>();
  for (const cell of filled.length > 0 ? filled : cells) {
    const align = (cell.attrs['align'] ?? null) as string | null;
    counts.set(align, (counts.get(align) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [align, count] of counts) {
    const most = counts.get(best) ?? 0;
    if (count > most || (count === most && best === null)) {
      best = align;
    }
  }
  return best;
}

/**
 * Header row, one alignment per column, no column widths: what Markdown
 * writes for a table. Merged cells and header cells further down say
 * something; for those the app asks before saving (`losses.ts`).
 */
function tidy(tr: Transaction, position: number, table: ProseMirrorNode): void {
  setHeaderRow(tr, position, 0, true);
  const map = TableMap.get(table);
  // Every cell once: `nodeAt` would walk through the rows for each of them.
  const byOffset = new Map<number, ProseMirrorNode>();
  table.forEach((row, rowOffset) => {
    row.forEach((cell, offset) => {
      byOffset.set(rowOffset + 1 + offset, cell);
    });
  });
  for (let column = 0; column < map.width; column++) {
    const cells = map
      .cellsInRect({ left: column, right: column + 1, top: 0, bottom: map.height })
      .map((offset) => ({ at: position + 1 + offset, cell: byOffset.get(offset) }))
      .filter((entry): entry is { at: number; cell: ProseMirrorNode } => entry.cell !== undefined);
    const align = columnAlignment(cells.map(({ cell }) => cell));
    for (const { at, cell } of cells) {
      if ((cell.attrs['align'] ?? null) !== align) {
        tr.setNodeAttribute(at, 'align', align);
      }
      if ((cell.attrs['colwidth'] ?? null) !== null) {
        tr.setNodeAttribute(at, 'colwidth', null);
      }
    }
  }
}

/** The tables of `doc` whose rows or cells these transactions changed, by position. */
function changedTables(
  transactions: readonly Transaction[],
  doc: ProseMirrorNode,
): Map<number, ProseMirrorNode> {
  const tables = new Map<number, ProseMirrorNode>();
  transactions.forEach((transaction, index) => {
    transaction.mapping.maps.forEach((map, step) => {
      map.forEach((_oldFrom, _oldTo, newFrom, newTo) => {
        let from = transaction.mapping.slice(step + 1).map(newFrom, -1);
        let to = transaction.mapping.slice(step + 1).map(newTo, 1);
        for (const later of transactions.slice(index + 1)) {
          from = later.mapping.map(from, -1);
          to = later.mapping.map(to, 1);
        }
        // Writing in a cell leaves the form of the table as it is. In a
        // long one a check for every letter would be felt.
        const start = doc.resolve(Math.max(0, from));
        if (start.parent.isTextblock && to <= start.end()) {
          return;
        }
        doc.nodesBetween(start.pos, Math.min(to, doc.content.size), (node, position) => {
          if (node.type.name === 'table') {
            tables.set(position, node);
          }
          return !node.isTextblock;
        });
      });
    });
  });
  return tables;
}

/** Only in the rich text of a Markdown document; `.pwrite` holds every table. */
export const MarkdownTables = Extension.create({
  name: 'markdownTables',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction(transactions, _before, state) {
          if (!transactions.some((transaction) => transaction.docChanged)) {
            return null;
          }
          const { tr } = state;
          for (const [position, table] of changedTables(transactions, state.doc)) {
            tidy(tr, position, table);
          }
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});

/**
 * Counts how often the cursor of an editor entered or left a table: the
 * commands above exist only inside one, and the native menu has to know.
 */
export const useTableCursor = create<{ moves: number }>(() => ({ moves: 0 }));

const inside = new WeakMap<Editor, boolean>();

/** Called after every transaction that moved the cursor or changed the text. */
export function noteTableCursor(editor: Editor): void {
  const now = isInTable(editor.state);
  if (now !== (inside.get(editor) ?? false)) {
    inside.set(editor, now);
    useTableCursor.setState((state) => ({ moves: state.moves + 1 }));
  }
}
