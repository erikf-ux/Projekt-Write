/**
 * The context menu of the writing surface (ADR 0032). It replaces the menu
 * of the webview there: right mouse button, context menu key or
 * `Shift + F10`. What it offers comes from `editorMenu.ts`; formatting and
 * object entries run the registered commands, so titles, shortcuts and
 * availability match the menu bar and the command palette.
 *
 * A right click outside the selection first moves the cursor there (on an
 * image or another object: selects it), as text editors do; a click inside
 * the selection keeps it, so the formatting applies to it.
 */
import type { Editor } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { create } from 'zustand';
import { ContextMenu, type ContextMenuEntry, type ContextMenuItem } from '@/components/ContextMenu';
import { chordText, shortcutText } from '@/app/bindings';
import { runClipboardCommand, writeClipboardText } from '@/components/clipboard';
import { translate, useLocale, type MessageKey } from '@/i18n';
import { allCommands, findCommand, runCommand } from '@/modules/commands/registry';
import type { CommandId } from '@/modules/commands/types';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { checkMenuItems } from '@/modules/language-check/checkMenu';
import { useUi } from '@/modules/settings/uiStore';
import { buildEditorMenu, type EditorMenuContext, type MenuCommand } from './editorMenuItems';
import { linkKind, openLink } from './links';
import { insertPlainText } from './paste';
import { removeLink } from './schema/linkEditing';
import { selectedRanges } from './selection';
import { getSession, linkAt } from './session';
import { hasHeaderRow } from './tables';

interface MenuState {
  x: number;
  y: number;
  entries: readonly ContextMenuEntry[];
  /** Counts the menus opened, so late suggestions reach only their own. */
  token: number;
}

const useEditorMenu = create<{ menu: MenuState | null }>(() => ({ menu: null }));
let opened = 0;

function t(key: MessageKey, params?: Record<string, string | number>): string {
  return translate(useLocale.getState().locale, key, params);
}

function notice(key: MessageKey): void {
  useUi.getState().showNotice({ tone: 'error', key });
}

/** Whether a formatting command applies at the selection, and whether it is on. */
const FORMAT_STATE: Partial<
  Record<CommandId, { can: (editor: Editor) => boolean; active: (editor: Editor) => boolean }>
> = {
  'format.bold': { can: (e) => e.can().toggleBold(), active: (e) => e.isActive('bold') },
  'format.italic': { can: (e) => e.can().toggleItalic(), active: (e) => e.isActive('italic') },
  'format.underline': { can: (e) => e.can().toggleUnderline(), active: (e) => e.isActive('underline') },
  'format.strike': { can: (e) => e.can().toggleStrike(), active: (e) => e.isActive('strike') },
  'format.code': { can: (e) => e.can().toggleCode(), active: (e) => e.isActive('code') },
  // Shown with its tick in a normal paragraph, where setting it changes nothing.
  'format.paragraph': {
    can: (e) => e.isActive('paragraph') || e.can().setParagraph(),
    active: (e) => e.isActive('paragraph'),
  },
  'format.heading1': {
    can: (e) => e.can().toggleHeading({ level: 1 }),
    active: (e) => e.isActive('heading', { level: 1 }),
  },
  'format.heading2': {
    can: (e) => e.can().toggleHeading({ level: 2 }),
    active: (e) => e.isActive('heading', { level: 2 }),
  },
  'format.heading3': {
    can: (e) => e.can().toggleHeading({ level: 3 }),
    active: (e) => e.isActive('heading', { level: 3 }),
  },
  'format.bulletList': { can: (e) => e.can().toggleBulletList(), active: (e) => e.isActive('bulletList') },
  'format.orderedList': { can: (e) => e.can().toggleOrderedList(), active: (e) => e.isActive('orderedList') },
  'format.taskList': { can: (e) => e.can().toggleTaskList(), active: (e) => e.isActive('taskList') },
  'format.blockquote': { can: (e) => e.can().toggleBlockquote(), active: (e) => e.isActive('blockquote') },
  'format.codeBlock': { can: (e) => e.can().toggleCodeBlock(), active: (e) => e.isActive('codeBlock') },
  'table.headerRow': { can: () => true, active: hasHeaderRow },
};

/** A registered command for the menu, if it is available and applies here. */
function menuCommand(editor: Editor, id: CommandId): MenuCommand | null {
  const command = findCommand(id);
  if (!command?.isAvailable()) {
    return null;
  }
  const state = FORMAT_STATE[id];
  let checked: boolean | undefined;
  if (state) {
    try {
      if (!state.can(editor)) {
        return null;
      }
      checked = state.active(editor);
    } catch {
      // A command the schema does not have (plain text) does not apply.
      return null;
    }
  }
  return { id, label: t(command.titleKey), shortcut: shortcutText(id), checked };
}

function objectCommands(): MenuCommand[] {
  return allCommands()
    .filter((command) => command.contextMenu === 'object' && command.isAvailable())
    .map((command) => ({ id: command.id, label: t(command.titleKey), shortcut: shortcutText(command.id) }));
}

/** Copy and cut through the editor's own clipboard handling (as `Ctrl+C`). */
function copySelection(view: EditorView, cut: boolean): void {
  view.focus();
  if (runClipboardCommand(cut ? 'cut' : 'copy')) {
    return;
  }
  const { text } = view.serializeForClipboard(view.state.selection.content());
  void writeClipboardText(text).then((written) => {
    if (!written) {
      notice('editor.menu.clipboardBlocked');
    } else if (cut && view.editable) {
      view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
    }
  });
}

interface ClipboardContent {
  text: string;
  html: string;
  files: File[];
}

/** What the clipboard holds, or null if the webview does not let the page read it. */
async function readClipboard(): Promise<ClipboardContent | null> {
  const clipboard = navigator.clipboard as Clipboard | undefined;
  if (!clipboard) {
    return null;
  }
  try {
    const content: ClipboardContent = { text: '', html: '', files: [] };
    for (const item of await clipboard.read()) {
      for (const type of item.types) {
        const blob = await item.getType(type);
        if (type === 'text/plain') {
          content.text = await blob.text();
        } else if (type === 'text/html') {
          content.html = await blob.text();
        } else if (type.startsWith('image/')) {
          content.files.push(new File([blob], `clipboard.${type.slice(6)}`, { type }));
        }
      }
    }
    return content;
  } catch {
    try {
      return { text: await clipboard.readText(), html: '', files: [] };
    } catch {
      return null;
    }
  }
}

/**
 * "Einfügen": the clipboard goes through the same paste handling as
 * `Ctrl+V` (schema, Markdown, media import). "Als reinen Text einfügen":
 * its text only.
 */
async function pasteClipboard(view: EditorView, plain: boolean): Promise<void> {
  const content = await readClipboard();
  if (!content) {
    notice('editor.menu.pasteBlocked');
    return;
  }
  if (content.text === '' && content.html === '' && content.files.length === 0) {
    return;
  }
  view.focus();
  const text = content.text.replace(/\r\n?/g, '\n');
  if (plain) {
    insertPlainText(view, text);
    return;
  }
  if (typeof DataTransfer === 'function') {
    const data = new DataTransfer();
    if (content.text !== '') {
      data.setData('text/plain', content.text);
    }
    if (content.html !== '') {
      data.setData('text/html', content.html);
    }
    for (const file of content.files) {
      data.items.add(file);
    }
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
    if (event.clipboardData) {
      view.dom.dispatchEvent(event);
      return;
    }
  }
  if (content.html !== '') {
    view.pasteHTML(content.html);
  } else {
    view.pasteText(text);
  }
}

/**
 * Moves the cursor to a right click outside the selection; an object
 * (image, PDF reference) there is selected. Returns the position.
 */
function placeSelection(view: EditorView, x: number, y: number): number | null {
  const found = view.posAtCoords({ left: x, top: y });
  if (!found) {
    return null;
  }
  const { state } = view;
  const { selection } = state;
  const inside = selectedRanges(selection).some(({ from, to }) => found.pos >= from && found.pos <= to);
  if (!selection.empty && inside) {
    return found.pos;
  }
  const object = found.inside >= 0 ? state.doc.nodeAt(found.inside) : null;
  if (object && object.isAtom && NodeSelection.isSelectable(object)) {
    view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, found.inside)));
    return found.inside;
  }
  view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, found.pos)));
  return found.pos;
}

function show(
  tab: string,
  editor: Editor,
  position: number,
  x: number,
  y: number,
  documentId: string | null,
) {
  const session = getSession(tab);
  if (!session) {
    return;
  }
  const view = editor.view;
  const token = ++opened;
  const href = linkAt(view.state.doc, position);
  // Formatting exists in rich text only (not in plain text or the Markdown source).
  const rich = session.view === 'rich';
  const build = (check: readonly ContextMenuItem[] | null): ContextMenuEntry[] => {
    const context: EditorMenuContext = {
      editable: editor.isEditable,
      rich,
      selection: !view.state.selection.empty,
      link: href === null ? null : { href, kind: linkKind(href) },
      check,
    };
    return buildEditorMenu(
      context,
      {
        command: (id) => (rich ? menuCommand(editor, id) : null),
        objectCommands: rich ? objectCommands() : [],
        chord: chordText,
      },
      {
        cut: () => {
          copySelection(view, true);
        },
        copy: () => {
          copySelection(view, false);
        },
        paste: () => void pasteClipboard(view, false),
        pastePlain: () => void pasteClipboard(view, true),
        selectAll: () => {
          editor.chain().focus().selectAll().run();
        },
        run: (id) => {
          editor.commands.focus();
          void runCommand(id);
        },
        openLink: (newTab) => {
          if (href !== null) {
            void openLink(href, newTab ? 'newTab' : 'currentTab', tab);
          }
        },
        copyLink: () => {
          if (href !== null) {
            void writeClipboardText(href).then((written) => {
              if (!written) {
                notice('editor.menu.clipboardBlocked');
              }
            });
          }
        },
        removeLink: () => {
          view.dispatch(removeLink(view.state));
          editor.commands.focus();
        },
      },
      t,
    );
  };
  const check = checkMenuItems(view, position, documentId, (items) => {
    const menu = useEditorMenu.getState().menu;
    if (menu?.token === token) {
      useEditorMenu.setState({ menu: { ...menu, entries: build(items) } });
    }
  });
  useEditorMenu.setState({ menu: { x, y, entries: build(check), token } });
}

/** Opens the menu at a right click into the writing surface of `tab`. */
export function openEditorMenuAt(tab: string, x: number, y: number, documentId: string | null): boolean {
  const editor = getSession(tab)?.editor;
  if (!editor) {
    return false;
  }
  const position = placeSelection(editor.view, x, y);
  if (position === null) {
    return false;
  }
  show(tab, editor, position, x, y, documentId);
  return true;
}

/** Opens the menu from the keyboard, at the cursor. */
export function openEditorMenuAtCursor(tab: string, documentId: string | null): boolean {
  const editor = getSession(tab)?.editor;
  if (!editor) {
    return false;
  }
  const view = editor.view;
  const position = view.state.selection.head;
  const coords = view.coordsAtPos(position);
  show(tab, editor, position, coords.left, coords.bottom, documentId);
  return true;
}

export function closeEditorMenu(): void {
  useEditorMenu.setState({ menu: null });
}

/** Whether the menu is open (tests and the active tab). */
export function editorMenuOpen(): boolean {
  return useEditorMenu.getState().menu !== null;
}

// A tab switch or a closed tab takes the menu with it.
useWorkspace.subscribe((state, previous) => {
  if (state.active !== previous.active && useEditorMenu.getState().menu) {
    closeEditorMenu();
  }
});

export function EditorMenu() {
  const menu = useEditorMenu((state) => state.menu);
  if (!menu) {
    return null;
  }
  return (
    <ContextMenu
      key={menu.token}
      x={menu.x}
      y={menu.y}
      items={menu.entries}
      label={t('editor.menu.label')}
      onClose={closeEditorMenu}
    />
  );
}
