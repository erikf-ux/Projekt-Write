/**
 * The webview's own context menu (ADR 0032). It offers browser entries
 * such as "Zurück", "Neu laden", "Link in neuem Tab öffnen" or
 * "Untersuchen" that do nothing useful in the app or break it, so it is
 * suppressed everywhere, with one exception: plain text fields (`input`,
 * `textarea`) keep it, because there it offers what editing a field needs
 * (cut, copy, paste, the system's spelling). The writing surface, the
 * Explorer, the tabs and the Mesh open menus of their own.
 *
 * Text selected anywhere else (a dialog, the text layer of a PDF) gets a
 * small menu of the app with "Kopieren".
 */
import { useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { useUi } from '@/modules/settings/uiStore';
import { ContextMenu } from './ContextMenu';
import { writeClipboardText } from './clipboard';

/** Input types whose native menu offers editing. */
const TEXT_INPUTS = new Set(['', 'text', 'search', 'number', 'email', 'url', 'tel', 'password']);

/** Whether the webview's own menu may appear for this target. */
export function keepsNativeMenu(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target instanceof HTMLTextAreaElement) {
    return true;
  }
  return target instanceof HTMLInputElement && TEXT_INPUTS.has(target.type);
}

interface TextMenu {
  x: number;
  y: number;
  text: string;
}

export function NativeMenuGuard() {
  const t = useT();
  const [menu, setMenu] = useState<TextMenu | null>(null);

  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented || keepsNativeMenu(event.target)) {
        return;
      }
      event.preventDefault();
      const text = window.getSelection()?.toString() ?? '';
      if (text.trim() !== '') {
        setMenu({ x: event.clientX, y: event.clientY, text });
      }
    };
    window.addEventListener('contextmenu', onContextMenu);
    return () => {
      window.removeEventListener('contextmenu', onContextMenu);
    };
  }, []);

  if (!menu) {
    return null;
  }
  return (
    <ContextMenu
      x={menu.x}
      y={menu.y}
      label={t('editor.menu.textLabel')}
      items={[
        {
          id: 'copy',
          label: t('editor.menu.copy'),
          onSelect: () => {
            void writeClipboardText(menu.text).then((written) => {
              if (!written) {
                useUi.getState().showNotice({ tone: 'error', key: 'editor.menu.clipboardBlocked' });
              }
            });
          },
        },
      ]}
      onClose={() => {
        setMenu(null);
      }}
    />
  );
}
