/**
 * The webview must never zoom the whole page by a gesture (ADR 0029).
 * WebView2 (Chromium) turns a touchpad pinch into `wheel` events with
 * `ctrlKey`; not cancelled, it zooms the page (its pinch zoom is on by
 * default, unlike Ctrl + wheel). That happened in Phase 11 whenever the
 * pinch began outside the Mesh canvas or React Flow let the event pass at
 * its zoom limit. A touch-screen pinch is held off by `touch-action` in
 * index.css. The interface has its own zoom (Ctrl + Plus/Minus, section 11).
 */
export function preventPageZoom(target: Window): () => void {
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey) {
      event.preventDefault();
    }
  };
  // Not passive: only then can the event be cancelled.
  target.addEventListener('wheel', onWheel, { passive: false });
  return () => {
    target.removeEventListener('wheel', onWheel);
  };
}
