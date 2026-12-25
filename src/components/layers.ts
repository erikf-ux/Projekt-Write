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
