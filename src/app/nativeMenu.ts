/**
 * The native menu bar in step with the frontend (section 11): which items
 * are available and which shortcut each shows. Rust builds the menu; the
 * frontend reports the state of every item whenever a store it depends on
 * changes.
 */
import { useLocale } from '@/i18n';
import { useAi } from '@/modules/ai/aiStore';
import { useBackup } from '@/modules/backup/backupStore';
import { formatChord } from '@/modules/commands/keymap';
import { findCommand } from '@/modules/commands/registry';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { onSessionOpened } from '@/modules/editor/session';
import { useTableCursor } from '@/modules/editor/tables';
import { useLibrary } from '@/modules/library/libraryStore';
import { useMedia } from '@/modules/media/mediaStore';
import { useStructure } from '@/modules/structure/structureStore';
import { useUi } from '@/modules/settings/uiStore';
import { call } from '@/services/ipc';
import type { MenuCommand } from '@/types/generated/MenuCommand';
import type { MenuItemState } from '@/types/generated/MenuItemState';
import { currentBindings } from './bindings';

/** Every item of the native menu (the compiler checks completeness). */
const MENU_COMMANDS: Record<MenuCommand, true> = {
  'document.new': true,
  'document.save': true,
  'document.openFile': true,
  'document.newCode': true,
  'document.saveAs': true,
  'document.print': true,
  'export.pdf': true,
  'backup.create': true,
  'tab.close': true,
  'settings.open': true,
  'app.quit': true,
  'palette.show': true,
  'sidebar.toggle': true,
  'focus.toggle': true,
  'zoom.in': true,
  'zoom.out': true,
  'zoom.reset': true,
  'edit.undo': true,
  'edit.redo': true,
  'find.show': true,
  'replace.show': true,
  'search.focus': true,
  'editor.toggleSource': true,
  'code.goToLine': true,
  'code.toggleWrap': true,
  'statistics.show': true,
  'format.bold': true,
  'format.italic': true,
  'format.underline': true,
  'format.strike': true,
  'format.code': true,
  'format.paragraph': true,
  'format.heading1': true,
  'format.heading2': true,
  'format.heading3': true,
  'format.bulletList': true,
  'format.orderedList': true,
  'format.taskList': true,
  'format.blockquote': true,
  'format.codeBlock': true,
  'format.link': true,
  'format.image': true,
  'format.pdfReference': true,
  'format.horizontalRule': true,
  'format.table': true,
  'table.rowAbove': true,
  'table.rowBelow': true,
  'table.columnLeft': true,
  'table.columnRight': true,
  'table.rowDelete': true,
  'table.columnDelete': true,
  'table.headerRow': true,
  'table.delete': true,
  'document.newRichText': true,
  'document.rename': true,
  'document.copy': true,
  'document.moveTo': true,
  'document.assignTo': true,
  'document.tags': true,
  'document.toggleFavorite': true,
  'document.archive': true,
  'document.unarchive': true,
  'document.saveVersion': true,
  'document.history': true,
  'document.delete': true,
  'subnet.new': true,
  'media.gallery': true,
  'media.import': true,
  'media.importFolder': true,
  'mesh.open': true,
  'ai.focus': true,
};

/** Text editing the webview does itself (reserved chords, ADR 0012). */
const FIXED_SHORTCUTS: Partial<Record<MenuCommand, string>> = {
  'edit.undo': 'Ctrl+Z',
  'edit.redo': 'Ctrl+Y',
};

/** The shortcut of a command as shown to the user. */
export function shortcutText(id: string): string | undefined {
  const chord = currentBindings().get(id as MenuCommand)?.[0] ?? FIXED_SHORTCUTS[id as MenuCommand];
  const platform = useUi.getState().state?.platform ?? 'windows';
  return chord ? formatChord(chord, useLocale.getState().locale, platform) : undefined;
}

/** Enabled states and shortcut texts of the native menu items. */
export function menuItems(): Partial<Record<MenuCommand, MenuItemState>> {
  const items: Partial<Record<MenuCommand, MenuItemState>> = {};
  for (const id of Object.keys(MENU_COMMANDS) as MenuCommand[]) {
    items[id] = { enabled: findCommand(id)?.isAvailable() ?? false, shortcut: shortcutText(id) ?? null };
  }
  return items;
}

/**
 * Reports the menu state now and after every change of the stores the
 * commands depend on (batched per task, sent only when it changed).
 * Returns the function that stops it.
 */
export function syncNativeMenu(): () => void {
  let last = '';
  let scheduled = false;
  const sync = () => {
    if (scheduled) {
      return;
    }
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      const items = menuItems();
      const json = JSON.stringify(items);
      if (json !== last) {
        last = json;
        void call('ui_menu_state', { items });
      }
    });
  };
  sync();
  const unsubscribe = [
    useUi.subscribe(sync),
    // "KI-Assistent" follows the switch of the cloud AI.
    useAi.subscribe(sync),
    useWorkspace.subscribe(sync),
    useLibrary.subscribe(sync),
    useLocale.subscribe(sync),
    // "Medien importieren" and "Backup erstellen" wait while one runs;
    // "Zuordnen" needs a subnet.
    useMedia.subscribe(sync),
    useBackup.subscribe(sync),
    useStructure.subscribe(sync),
    // The submenu "Tabelle" works with the cursor in a table.
    useTableCursor.subscribe(sync),
    // Formatting and code functions work once the writing surface is there,
    // which is after the tab.
    onSessionOpened(sync),
  ];
  return () => {
    for (const stop of unsubscribe) {
      stop();
    }
  };
}
