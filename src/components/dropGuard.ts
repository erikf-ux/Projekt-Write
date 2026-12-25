/**
 * What is dropped on the window and taken by nobody goes nowhere. A webview
 * answers a dropped link or file by loading it in place of the app, and the
 * text not saved yet is gone with the page. So every drag and drop that
 * reaches the window without being handled is cancelled here; `lib.rs`
 * refuses the navigation as well (security/navigation.rs).
 *
 * Text fields keep the default: there it inserts the dropped text.
 *
 * Every drop target of the app has to listen below the window (React does,
 * `DropZone` on the document), so that this comes last.
 */
import { keepsNativeMenu } from './NativeMenuGuard';

function insertsText(event: DragEvent): boolean {
  const { target } = event;
  return (
    keepsNativeMenu(target) &&
    !(target as HTMLInputElement | HTMLTextAreaElement).matches(':disabled, [readonly]') &&
    // A file is loaded even over a text field.
    event.dataTransfer?.types.includes('Files') !== true
  );
}

export function cancelStrayDrops(target: Window): () => void {
  const onDragOver = (event: DragEvent) => {
    if (event.defaultPrevented || insertsText(event)) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'none';
    }
  };
  const onDrop = (event: DragEvent) => {
    if (!event.defaultPrevented && !insertsText(event)) {
      event.preventDefault();
    }
  };
  target.addEventListener('dragover', onDragOver);
  target.addEventListener('drop', onDrop);
  return () => {
    target.removeEventListener('dragover', onDragOver);
    target.removeEventListener('drop', onDrop);
  };
}
