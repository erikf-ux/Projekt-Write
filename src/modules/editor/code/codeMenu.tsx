/**
 * The context menu of a code file (ADR 0032, ADR 0044): the clipboard,
 * "Alles auswählen" and the code commands. It replaces the webview's menu
 * like the menu of text documents; formatting has no place in code.
 */
import { create } from 'zustand';
import { ContextMenu, type ContextMenuEntry } from '@/components/ContextMenu';
import { runClipboardCommand, writeClipboardText } from '@/components/clipboard';
import { translate, useLocale, type MessageKey } from '@/i18n';
import { chordText, shortcutText } from '@/app/bindings';
import { runCommand } from '@/modules/commands/registry';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { useUi } from '@/modules/settings/uiStore';
import { getCodeSession, type CodeSurface } from './codeSurface';

interface MenuState {
  x: number;
  y: number;
  entries: readonly ContextMenuEntry[];
  token: number;
}

const useCodeMenu = create<{ menu: MenuState | null }>(() => ({ menu: null }));
let opened = 0;

function t(key: MessageKey): string {
  return translate(useLocale.getState().locale, key);
}

function notice(key: MessageKey): void {
  useUi.getState().showNotice({ tone: 'error', key });
}

function copy(session: CodeSurface, cut: boolean): void {
  session.focus();
  if (runClipboardCommand(cut ? 'cut' : 'copy')) {
    return;
  }
  void writeClipboardText(session.selectedText()).then((written) => {
    if (!written) {
      notice('editor.menu.clipboardBlocked');
    } else if (cut) {
      session.deleteSelection();
    }
  });
}

async function paste(session: CodeSurface): Promise<void> {
  let text: string;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    notice('editor.menu.pasteBlocked');
    return;
  }
  session.insertText(text.replace(/\r\n?/g, '\n'));
}

function entries(session: CodeSurface): ContextMenuEntry[] {
  const selection = session.selectedText() !== '';
  const editable = session.isEditable();
  const result: ContextMenuEntry[] = [];
  if (selection && editable) {
    result.push({
      id: 'cut',
      label: t('editor.menu.cut'),
      shortcut: chordText('Ctrl+X'),
      onSelect: () => {
        copy(session, true);
      },
    });
  }
  if (selection) {
    result.push({
      id: 'copy',
      label: t('editor.menu.copy'),
      shortcut: chordText('Ctrl+C'),
      onSelect: () => {
        copy(session, false);
      },
    });
  }
  if (editable) {
    result.push({
      id: 'paste',
      label: t('editor.menu.paste'),
      shortcut: chordText('Ctrl+V'),
      onSelect: () => void paste(session),
    });
  }
  result.push(
    { id: 'separator-clipboard', separator: true },
    {
      id: 'selectAll',
      label: t('editor.menu.selectAll'),
      shortcut: chordText('Ctrl+A'),
      onSelect: () => {
        session.selectAll();
      },
    },
    { id: 'separator-code', separator: true },
  );
  if (editable) {
    result.push({
      id: 'code.toggleComment',
      label: t('code.toggleComment'),
      shortcut: chordText('Ctrl+/'),
      onSelect: () => {
        session.focus();
        session.toggleComment();
      },
    });
  }
  result.push(
    {
      id: 'code.goToLine',
      label: t('command.code.goToLine'),
      shortcut: shortcutText('code.goToLine'),
      onSelect: () => void runCommand('code.goToLine'),
    },
    {
      id: 'code.toggleWrap',
      label: t('command.code.toggleWrap'),
      shortcut: shortcutText('code.toggleWrap'),
      checked: session.wraps(),
      onSelect: () => void runCommand('code.toggleWrap'),
    },
  );
  return result;
}

function show(session: CodeSurface, x: number, y: number): void {
  useCodeMenu.setState({ menu: { x, y, entries: entries(session), token: ++opened } });
}

/** Opens the menu at a right click into the code of `tab`. */
export function openCodeMenuAt(tab: string, x: number, y: number): boolean {
  const session = getCodeSession(tab);
  if (!session?.placeCursorAt(x, y)) {
    return false;
  }
  show(session, x, y);
  return true;
}

/** Opens the menu from the keyboard, at the cursor. */
export function openCodeMenuAtCursor(tab: string): boolean {
  const session = getCodeSession(tab);
  const coords = session?.cursorCoords();
  if (!session || !coords) {
    return false;
  }
  show(session, coords.x, coords.y);
  return true;
}

export function closeCodeMenu(): void {
  useCodeMenu.setState({ menu: null });
}

// A tab switch takes the menu with it.
useWorkspace.subscribe((state, previous) => {
  if (state.active !== previous.active && useCodeMenu.getState().menu) {
    closeCodeMenu();
  }
});

export function CodeMenu() {
  const menu = useCodeMenu((state) => state.menu);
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
      onClose={closeCodeMenu}
    />
  );
}
