import { describe, expect, it, vi } from 'vitest';
import { isSeparator, type ContextMenuEntry, type ContextMenuItem } from '@/components/ContextMenu';
import { translate } from '@/i18n';
import type { CommandId } from '@/modules/commands/types';
import {
  BLOCK_COMMANDS,
  TABLE_COMMANDS,
  buildEditorMenu,
  type EditorMenuContext,
  type EditorMenuSources,
} from './editorMenuItems';

const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate('de', key, params);

const actions = {
  cut: vi.fn(),
  copy: vi.fn(),
  paste: vi.fn(),
  pastePlain: vi.fn(),
  selectAll: vi.fn(),
  run: vi.fn(),
  openLink: vi.fn(),
  copyLink: vi.fn(),
  removeLink: vi.fn(),
};

/**
 * Every formatting command applies, bold is on; `missing` do not apply, and
 * those of a table only with the cursor in one (`inTable`).
 */
function sources(
  missing: CommandId[] = [],
  objects: EditorMenuSources['objectCommands'] = [],
  inTable = false,
): EditorMenuSources {
  return {
    command: (id) =>
      missing.includes(id) || (!inTable && TABLE_COMMANDS.flat().includes(id))
        ? null
        : {
            id,
            label: id,
            shortcut: id === 'format.bold' ? 'Strg+B' : undefined,
            checked: id === 'format.bold',
          },
    objectCommands: objects,
    chord: (chord) => chord.replace('Ctrl', 'Strg'),
  };
}

const RICH: EditorMenuContext = { editable: true, rich: true, selection: true, link: null, check: null };

/** The ids of the entries, separators as `|`, submenus in brackets. */
function shape(entries: readonly ContextMenuEntry[]): string[] {
  return entries.map((entry) =>
    isSeparator(entry) ? '|' : entry.submenu ? `${entry.id}[${shape(entry.submenu).join(',')}]` : entry.id,
  );
}

function item(entries: readonly ContextMenuEntry[], id: string): ContextMenuItem {
  const found = entries.find((entry) => entry.id === id);
  if (!found || isSeparator(found)) {
    throw new Error(`no ${id}`);
  }
  return found;
}

describe('context menu of the writing surface (ADR 0032)', () => {
  it('offers clipboard and formatting for selected rich text', () => {
    const entries = buildEditorMenu(RICH, sources(), actions, t);
    expect(shape(entries)).toEqual([
      'cut',
      'copy',
      'paste',
      'pastePlain',
      'selectAll',
      '|',
      'format.bold',
      'format.italic',
      'format.underline',
      'format.strike',
      'format.code',
      'format.link',
      `blockFormat[${BLOCK_COMMANDS.join(',')}]`,
    ]);
    expect(item(entries, 'cut').label).toBe('Ausschneiden');
    expect(item(entries, 'pastePlain').shortcut).toBe('Strg+Shift+V');
    const bold = item(entries, 'format.bold');
    expect(bold.shortcut).toBe('Strg+B');
    expect(bold.checked).toBe(true);
    bold.onSelect();
    expect(actions.run).toHaveBeenCalledWith('format.bold');
  });

  it('leaves out marks without a selection and what does not apply', () => {
    const entries = buildEditorMenu(
      { ...RICH, selection: false },
      sources(['format.heading3', 'format.codeBlock']),
      actions,
      t,
    );
    expect(shape(entries)).toEqual([
      'paste',
      'pastePlain',
      'selectAll',
      '|',
      'blockFormat[format.paragraph,format.heading1,format.heading2,format.bulletList,format.orderedList,format.taskList,format.blockquote]',
    ]);
  });

  it('offers rows and columns in the submenu "Tabelle" with the cursor in a table', () => {
    const cursor = { ...RICH, selection: false };
    const table = item(buildEditorMenu(cursor, sources([], [], true), actions, t), 'table');
    expect(table.label).toBe('Tabelle');
    expect(shape(table.submenu ?? [])).toEqual([
      'table.rowAbove',
      'table.rowBelow',
      'table.columnLeft',
      'table.columnRight',
      '|',
      'table.headerRow',
      '|',
      'table.rowDelete',
      'table.columnDelete',
      'table.delete',
    ]);
    item(table.submenu ?? [], 'table.rowBelow').onSelect();
    expect(actions.run).toHaveBeenCalledWith('table.rowBelow');
    // In a Markdown document the header row is fixed: no empty group.
    const markdown = item(
      buildEditorMenu(cursor, sources(['table.headerRow'], [], true), actions, t),
      'table',
    );
    expect(shape(markdown.submenu ?? []).filter((id) => id === '|')).toHaveLength(1);
    expect(shape(buildEditorMenu({ ...cursor, editable: false }, sources([], [], true), actions, t))).toEqual(
      ['selectAll'],
    );
  });

  it('offers no formatting in plain text or the Markdown source', () => {
    const entries = buildEditorMenu({ ...RICH, rich: false }, sources(), actions, t);
    expect(shape(entries)).toEqual(['cut', 'copy', 'paste', 'selectAll']);
  });

  it('offers only copy and select all in read-only text', () => {
    expect(shape(buildEditorMenu({ ...RICH, editable: false }, sources(), actions, t))).toEqual([
      'copy',
      'selectAll',
    ]);
    expect(
      shape(buildEditorMenu({ ...RICH, editable: false, selection: false }, sources(), actions, t)),
    ).toEqual(['selectAll']);
  });

  it('offers opening in the current or a new tab on an internal link', () => {
    const entries = buildEditorMenu(
      { ...RICH, selection: false, link: { href: 'pwrite://x', kind: 'internal' } },
      sources(),
      actions,
      t,
    );
    expect(shape(entries).slice(0, 6)).toEqual([
      'linkOpen',
      'linkOpenTab',
      'linkEdit',
      'linkCopy',
      'linkRemove',
      '|',
    ]);
    expect(item(entries, 'linkOpenTab').shortcut).toBe('Strg+Klick');
    item(entries, 'linkOpen').onSelect();
    expect(actions.openLink).toHaveBeenLastCalledWith(false);
    item(entries, 'linkOpenTab').onSelect();
    expect(actions.openLink).toHaveBeenLastCalledWith(true);
    // "Link …" is not offered twice next to "Link bearbeiten …".
    expect(
      shape(buildEditorMenu({ ...RICH, link: { href: 'a.md', kind: 'relative' } }, sources(), actions, t)),
    ).not.toContain('format.link');
  });

  it('opens web links in the browser and keeps link entries in read-only text', () => {
    const web = buildEditorMenu(
      { ...RICH, editable: false, selection: false, link: { href: 'https://example.org', kind: 'web' } },
      sources(),
      actions,
      t,
    );
    expect(shape(web)).toEqual(['linkOpen', 'linkCopy', '|', 'selectAll']);
    expect(item(web, 'linkOpen').label).toBe('Im Browser öffnen');
    const anchor = buildEditorMenu(
      { ...RICH, selection: false, link: { href: '#teil', kind: 'anchor' } },
      sources(),
      actions,
      t,
    );
    expect(shape(anchor).slice(0, 3)).toEqual(['linkEdit', 'linkCopy', 'linkRemove']);
  });

  it('shows the commands registered for objects, such as "Bild bearbeiten …"', () => {
    const entries = buildEditorMenu(
      RICH,
      sources([], [{ id: 'format.imageEdit', label: 'Bild bearbeiten …' }]),
      actions,
      t,
    );
    expect(shape(entries).slice(0, 2)).toEqual(['format.imageEdit', '|']);
    item(entries, 'format.imageEdit').onSelect();
    expect(actions.run).toHaveBeenLastCalledWith('format.imageEdit');
    expect(
      shape(
        buildEditorMenu(
          { ...RICH, editable: false },
          sources([], [{ id: 'format.imageEdit', label: 'x' }]),
          actions,
          t,
        ),
      ),
    ).not.toContain('format.imageEdit');
  });

  it('puts the language check first on a marked word', () => {
    const check: ContextMenuItem[] = [
      { id: 'suggestion-0', label: 'Fenster', onSelect: vi.fn() },
      { id: 'add', label: 'Hinzufügen', onSelect: vi.fn() },
    ];
    const entries = buildEditorMenu({ ...RICH, selection: false, check }, sources(), actions, t);
    expect(shape(entries).slice(0, 4)).toEqual(['suggestion-0', 'add', '|', 'paste']);
    // Read-only text is not changed by a suggestion.
    expect(shape(buildEditorMenu({ ...RICH, editable: false, check }, sources(), actions, t))).toEqual([
      'copy',
      'selectAll',
    ]);
  });
});
