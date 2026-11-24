/** Writing to the clipboard from a menu (ADR 0032). */

/**
 * Runs the webview's own copy or cut on the focused selection, as `Ctrl+C`
 * and `Ctrl+X` do: the editor's clipboard handling then writes rich text
 * and plain text. `execCommand` is deprecated, but it is the only way to
 * start them from a menu, and WebView2 and WebKitGTK support it.
 */
export function runClipboardCommand(name: 'copy' | 'cut'): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- see above
    return document.execCommand(name);
  } catch {
    return false;
  }
}

/** Puts text on the clipboard; false if the webview refuses. */
export async function writeClipboardText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older webviews: through a hidden field.
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    const done = runClipboardCommand('copy');
    field.remove();
    return done;
  }
}
