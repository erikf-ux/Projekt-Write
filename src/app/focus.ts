/** Moving the keyboard focus between the main regions. */
import { EXPLORER_LIST_ID } from '@/modules/documents/Explorer';
import { tabElementId } from '@/components/tabs/TabBar';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { panelElementId } from '@/modules/editor/DocumentEditor';
import { focusTextSession } from '@/modules/editor/session';

/** After the next render (the region may just become visible). */
function later(action: () => void): void {
  window.setTimeout(action, 0);
}

export function focusExplorer(): void {
  later(() => {
    document.getElementById(EXPLORER_LIST_ID)?.focus();
  });
}

/** The view of a tab without a writing surface: gallery, Mesh, a medium. */
function focusPanel(id: string): void {
  const panel = document.getElementById(panelElementId(id));
  if (panel) {
    panel.tabIndex = -1;
    panel.focus();
  }
}

/**
 * Puts the focus into the active tab. Without one it goes to the Explorer
 * or, where that is hidden, to the button for a new document: never to the
 * page itself, where the keyboard would start from the very beginning.
 */
export function focusEditor(): void {
  later(() => {
    const { active, views } = useWorkspace.getState();
    if (active === null) {
      const list = document.getElementById(EXPLORER_LIST_ID);
      const shown = list?.offsetParent ? list : null;
      (shown ?? document.querySelector<HTMLElement>('[data-testid="editor-empty"] button'))?.focus();
    } else if (views[active]) {
      focusPanel(active);
    } else {
      focusTextSession(active);
    }
  });
}

/**
 * After a tab was closed: the tab that had the focus, or its button, is
 * gone. From the keyboard the focus goes on to the tab that is active now.
 */
export function focusAfterClose(fromTabBar: boolean): void {
  later(() => {
    if (document.activeElement !== null && document.activeElement !== document.body) {
      return;
    }
    const { active } = useWorkspace.getState();
    const tab = fromTabBar && active ? document.getElementById(tabElementId(active)) : null;
    if (tab) {
      tab.focus();
    } else {
      focusEditor();
    }
  });
}
