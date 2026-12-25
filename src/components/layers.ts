/**
 * What lies on top of the app right now. A dialog covers everything else,
 * as a modal window of the system would: neither a shortcut nor the native
 * menu reaches the document behind it. Asked of the page itself, so every
 * dialog counts, whoever draws it.
 */
export function dialogOpen(): boolean {
  return document.querySelector('[aria-modal="true"]') !== null;
}

/** An open context menu has the keyboard to itself. */
export function menuOpen(): boolean {
  return document.querySelector('[role="menu"]') !== null;
}

const CLOSE_MENUS = 'pw:close-menus';

/** Closes an open context menu: a command from elsewhere takes over. */
export function closeMenus(): void {
  window.dispatchEvent(new Event(CLOSE_MENUS));
}

export function onCloseMenus(listener: () => void): () => void {
  window.addEventListener(CLOSE_MENUS, listener);
  return () => {
    window.removeEventListener(CLOSE_MENUS, listener);
  };
}
