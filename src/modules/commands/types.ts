/**
 * Commands of Phases 3 and 4. Menu, toolbar, command palette, shortcuts and context
 * menus all run commands from one registry (ADR 0012), so every way to
 * reach a function behaves the same.
 */
import type { MessageKey } from '@/i18n';
import type { MenuCommand } from '@/types/generated/MenuCommand';

export type CommandId =
  | 'document.new'
  | 'document.newRichText'
  | 'document.save'
  | 'document.openFile'
  | 'document.newCode'
  | 'document.saveAs'
  | 'document.takeIntoLibrary'
  | 'document.convertToText'
  | 'document.delete'
  | 'document.archive'
  | 'document.unarchive'
  | 'trash.empty'
  | 'subnet.new'
  | 'document.moveTo'
  | 'document.assignTo'
  | 'document.tags'
  | 'tags.manage'
  | 'explorer.filter'
  | 'structure.undo'
  | 'structure.redo'
  | 'media.import'
  | 'media.importFolder'
  | 'media.gallery'
  | 'mesh.open'
  | 'mesh.layout'
  | 'mesh.layoutAll'
  | 'document.history'
  | 'document.saveVersion'
  | 'document.convertToMarkdown'
  | 'document.convertToRichText'
  | 'document.rename'
  | 'document.copy'
  | 'document.toggleFavorite'
  | 'tab.close'
  | 'tab.closeOthers'
  | 'tab.closeAll'
  | 'tab.next'
  | 'tab.previous'
  | 'tab.moveLeft'
  | 'tab.moveRight'
  | 'palette.show'
  | 'settings.open'
  | 'settings.shortcuts'
  | 'app.quit'
  | 'sidebar.toggle'
  | 'explorer.focus'
  | 'ai.focus'
  | 'ai.newConversation'
  | 'document.print'
  | 'export.txt'
  | 'export.markdown'
  | 'export.pdf'
  | 'export.pack'
  | 'import.pack'
  | 'export.library'
  | 'backup.create'
  | 'backup.check'
  | 'backup.restore'
  | 'search.focus'
  | 'search.rebuild'
  | 'editor.focus'
  | 'editor.toggleSource'
  | 'code.goToLine'
  | 'code.toggleWrap'
  | 'code.foldAll'
  | 'code.unfoldAll'
  | 'statistics.show'
  | 'language.document'
  | 'language.part'
  | 'language.toggle'
  | 'find.show'
  | 'replace.show'
  | 'find.next'
  | 'find.previous'
  | 'edit.undo'
  | 'edit.redo'
  | 'format.bold'
  | 'format.italic'
  | 'format.underline'
  | 'format.strike'
  | 'format.code'
  | 'format.paragraph'
  | 'format.heading1'
  | 'format.heading2'
  | 'format.heading3'
  | 'format.bulletList'
  | 'format.orderedList'
  | 'format.taskList'
  | 'format.blockquote'
  | 'format.codeBlock'
  | 'format.link'
  | 'format.image'
  | 'format.pdfReference'
  | 'format.imageEdit'
  | 'format.imageFloatLeft'
  | 'format.imageFloatRight'
  | 'format.imageInline'
  | 'format.pdfReferenceEdit'
  | 'format.horizontalRule'
  | 'format.table'
  | 'table.rowAbove'
  | 'table.rowBelow'
  | 'table.columnLeft'
  | 'table.columnRight'
  | 'table.rowDelete'
  | 'table.columnDelete'
  | 'table.headerRow'
  | 'table.delete'
  | 'focus.toggle'
  | 'zoom.in'
  | 'zoom.out'
  | 'zoom.reset'
  | 'theme.system'
  | 'theme.light'
  | 'theme.dark'
  | 'lineWidth.toggle'
  | 'lineWidth.wider'
  | 'lineWidth.narrower'
  | 'lineWidth.settings';

/** Every menu item of the native menu is a command (checked by the compiler). */
export type MenuCommandIsCommand = MenuCommand extends CommandId ? true : never;
export const MENU_COMMANDS_ARE_COMMANDS: MenuCommandIsCommand = true;

export type CommandCategory = 'document' | 'edit' | 'table' | 'tab' | 'view' | 'app';

export interface CommandDefinition {
  id: CommandId;
  category: CommandCategory;
  /** Title in the command palette, the menu and the shortcut settings. */
  titleKey: MessageKey;
  /** Whether the command works right now; unavailable commands stay hidden. */
  isAvailable: () => boolean;
  /**
   * `object`: the context menu of the writing surface offers it while it is
   * available, after a right click on an image or another object such as a
   * PDF reference (ADR 0032).
   */
  contextMenu?: 'object';
  run: () => void | Promise<void>;
}
