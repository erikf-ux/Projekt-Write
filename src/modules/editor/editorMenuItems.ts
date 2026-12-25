/**
 * Which entries the context menu of the writing surface shows (ADR 0032),
 * as a pure function of what was clicked, so every case is testable.
 *
 * Order: the language check (when the click is on a marked word), the
 * link, the object (image, PDF reference: every command that registered
 * for the context menu), the clipboard, then the formatting that applies.
 * Read-only text offers only what does not change it.
 */
import { tidyEntries, type ContextMenuEntry, type ContextMenuItem } from '@/components/ContextMenu';
import type { MessageKey } from '@/i18n';
import type { CommandId } from '@/modules/commands/types';
import { opensAsDocument, type LinkKind } from './links';

/** What the menu is opened on. */
export interface EditorMenuContext {
  /** The text may be changed. */
  editable: boolean;
  /** Rich text: formatting is possible (not plain text, not the Markdown source). */
  rich: boolean;
  /** Text is selected. */
  selection: boolean;
  /** The link at the click or the cursor. */
  link: { href: string; kind: LinkKind } | null;
  /** Entries of the language check for a marked word (already built). */
  check: readonly ContextMenuEntry[] | null;
}

/** A registered command as the menu shows it; null where it does not apply. */
export interface MenuCommand {
  id: CommandId;
  label: string;
  shortcut?: string | undefined;
  /** For formatting: whether it is on at the selection. */
  checked?: boolean | undefined;
}

export interface EditorMenuSources {
  /** A formatting command, if it is available and applies to the selection. */
  command: (id: CommandId) => MenuCommand | null;
  /** Commands registered for objects (image, PDF reference) that are available now. */
  objectCommands: readonly MenuCommand[];
  /** Shortcut text of a fixed editing chord such as `Ctrl+C`. */
  chord: (chord: string) => string;
}

export interface EditorMenuActions {
  cut: () => void;
  copy: () => void;
  paste: () => void;
  pastePlain: () => void;
  selectAll: () => void;
  run: (id: CommandId) => void;
  openLink: (newTab: boolean) => void;
  copyLink: () => void;
  removeLink: () => void;
}

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/** Marks for selected text, in the order of the Format menu. */
export const MARK_COMMANDS: readonly CommandId[] = [
  'format.bold',
  'format.italic',
  'format.underline',
  'format.strike',
  'format.code',
];

/** Block formats, in the submenu "Absatzformat". */
export const BLOCK_COMMANDS: readonly CommandId[] = [
  'format.paragraph',
  'format.heading1',
  'format.heading2',
  'format.heading3',
  'format.bulletList',
  'format.orderedList',
  'format.taskList',
  'format.blockquote',
  'format.codeBlock',
];

/** Work on the table at the cursor, in the submenu "Tabelle", in groups. */
export const TABLE_COMMANDS: readonly (readonly CommandId[])[] = [
  ['table.rowAbove', 'table.rowBelow', 'table.columnLeft', 'table.columnRight'],
  ['table.headerRow'],
  ['table.rowDelete', 'table.columnDelete', 'table.delete'],
];

function separator(id: string): ContextMenuEntry {
  return { id: `separator-${id}`, separator: true };
}

function commandItem(command: MenuCommand, run: (id: CommandId) => void): ContextMenuItem {
  return {
    id: command.id,
    label: command.label,
    shortcut: command.shortcut,
    checked: command.checked,
    onSelect: () => {
      run(command.id);
    },
  };
}

function linkItems(
  context: EditorMenuContext,
  sources: EditorMenuSources,
  actions: EditorMenuActions,
  t: Translate,
): ContextMenuItem[] {
  const { link } = context;
  if (!link) {
    return [];
  }
  const items: ContextMenuItem[] = [];
  const open = (newTab: boolean) => () => {
    actions.openLink(newTab);
  };
  const ctrlClick = t('editor.menu.ctrlClick', { key: sources.chord('Ctrl') });
  if (opensAsDocument(link.kind)) {
    items.push(
      { id: 'linkOpen', label: t('editor.menu.linkOpen'), onSelect: open(false) },
      { id: 'linkOpenTab', label: t('editor.menu.linkOpenTab'), shortcut: ctrlClick, onSelect: open(true) },
    );
  } else if (link.kind === 'media') {
    items.push({ id: 'linkOpen', label: t('editor.menu.linkOpen'), onSelect: open(true) });
  } else if (link.kind === 'web') {
    items.push({
      id: 'linkOpen',
      label: t('editor.menu.linkOpenBrowser'),
      shortcut: ctrlClick,
      onSelect: open(true),
    });
  }
  if (context.editable && context.rich) {
    const edit = sources.command('format.link');
    if (edit) {
      items.push({
        id: 'linkEdit',
        label: t('editor.menu.linkEdit'),
        shortcut: edit.shortcut,
        onSelect: () => {
          actions.run('format.link');
        },
      });
    }
  }
  items.push({ id: 'linkCopy', label: t('editor.menu.linkCopy'), onSelect: actions.copyLink });
  if (context.editable && context.rich) {
    items.push({ id: 'linkRemove', label: t('editor.menu.linkRemove'), onSelect: actions.removeLink });
  }
  return items;
}

function clipboardItems(
  context: EditorMenuContext,
  sources: EditorMenuSources,
  actions: EditorMenuActions,
  t: Translate,
): ContextMenuItem[] {
  const items: ContextMenuItem[] = [];
  if (context.editable && context.selection) {
    items.push({
      id: 'cut',
      label: t('editor.menu.cut'),
      shortcut: sources.chord('Ctrl+X'),
      onSelect: actions.cut,
    });
  }
  if (context.selection) {
    items.push({
      id: 'copy',
      label: t('editor.menu.copy'),
      shortcut: sources.chord('Ctrl+C'),
      onSelect: actions.copy,
    });
  }
  if (context.editable) {
    items.push({
      id: 'paste',
      label: t('editor.menu.paste'),
      shortcut: sources.chord('Ctrl+V'),
      onSelect: actions.paste,
    });
    if (context.rich) {
      items.push({
        id: 'pastePlain',
        label: t('editor.menu.pastePlain'),
        shortcut: sources.chord('Ctrl+Shift+V'),
        onSelect: actions.pastePlain,
      });
    }
  }
  items.push({
    id: 'selectAll',
    label: t('editor.menu.selectAll'),
    shortcut: sources.chord('Ctrl+A'),
    onSelect: actions.selectAll,
  });
  return items;
}

function formatItems(
  context: EditorMenuContext,
  sources: EditorMenuSources,
  actions: EditorMenuActions,
  t: Translate,
): ContextMenuItem[] {
  if (!context.editable || !context.rich) {
    return [];
  }
  const items: ContextMenuItem[] = [];
  if (context.selection) {
    for (const id of MARK_COMMANDS) {
      const command = sources.command(id);
      if (command) {
        items.push(commandItem(command, actions.run));
      }
    }
    const link = context.link ? null : sources.command('format.link');
    if (link) {
      items.push(commandItem(link, actions.run));
    }
  }
  const blocks = BLOCK_COMMANDS.map((id) => sources.command(id))
    .filter((command): command is MenuCommand => command !== null)
    .map((command) => commandItem(command, actions.run));
  if (blocks.length > 0) {
    items.push({
      id: 'blockFormat',
      label: t('editor.menu.blockFormat'),
      submenu: blocks,
      onSelect: () => undefined,
    });
  }
  const table = tidyEntries(
    TABLE_COMMANDS.flatMap((group, index) => [
      separator(`table-${String(index)}`),
      ...group
        .map((id) => sources.command(id))
        .filter((command): command is MenuCommand => command !== null)
        .map((command) => commandItem(command, actions.run)),
    ]),
  );
  if (table.length > 0) {
    items.push({ id: 'table', label: t('menu.table'), submenu: table, onSelect: () => undefined });
  }
  return items;
}

/** The entries of the context menu of the writing surface. */
export function buildEditorMenu(
  context: EditorMenuContext,
  sources: EditorMenuSources,
  actions: EditorMenuActions,
  t: Translate,
): ContextMenuEntry[] {
  const objects = context.editable
    ? sources.objectCommands.map((command) => commandItem(command, actions.run))
    : [];
  const check = context.editable ? (context.check ?? []) : [];
  return tidyEntries([
    ...check,
    separator('check'),
    ...linkItems(context, sources, actions, t),
    separator('link'),
    ...objects,
    separator('object'),
    ...clipboardItems(context, sources, actions, t),
    separator('clipboard'),
    ...formatItems(context, sources, actions, t),
  ]);
}
