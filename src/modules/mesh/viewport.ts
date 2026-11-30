/**
 * Zoom and pan of the Mesh (ADR 0029): a view maps world to screen as
 * `screen = world * k + (x, y)`. The view changes only when the user asks
 * (wheel, pinch, drag, keys, the buttons) or once at the very first
 * drawing; selecting or focusing a node only pans, at the same zoom.
 *
 * Wheel events: a mouse wheel and a two-finger scroll zoom; a touchpad
 * pinch arrives in Chromium (WebView2) and WebKit as a `wheel` event with
 * `ctrlKey` and small steps, and so does Ctrl + wheel. Both zoom around the
 * pointer. Every wheel event on the canvas is consumed, also at the zoom
 * limits, so the webview never zooms the whole page (cause of the partial
 * pinch in Phase 11, ADR 0029).
 */

export interface View {
  x: number;
  y: number;
  k: number;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 6;

export function clampZoom(k: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
}

export function toWorld(view: View, sx: number, sy: number): { x: number; y: number } {
  return { x: (sx - view.x) / view.k, y: (sy - view.y) / view.k };
}

export function toScreen(view: View, wx: number, wy: number): { x: number; y: number } {
  return { x: wx * view.k + view.x, y: wy * view.k + view.y };
}

/** The view zoomed by `factor` so that the screen point (sx, sy) stays put. */
export function zoomAt(view: View, factor: number, sx: number, sy: number): View {
  const k = clampZoom(view.k * factor);
  const ratio = k / view.k;
  return { k, x: sx - (sx - view.x) * ratio, y: sy - (sy - view.y) * ratio };
}

export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey?: boolean;
}

/** Pixels per line and per page of a wheel step in line or page mode. */
const LINE = 16;
const PAGE = 400;

/**
 * The zoom factor of one wheel event. Chromium turns a touchpad pinch
 * into `ctrlKey` wheel events whose scale is exp(-deltaY / 100), so a
 * pinch follows the fingers; React Flow took a tenth of that outside
 * macOS (ADR 0029). One notch of a mouse wheel (about 100 px) zooms by
 * about 20 %.
 */
export function wheelFactor(event: WheelLike): number {
  const unit = event.deltaMode === 1 ? LINE : event.deltaMode === 2 ? PAGE : 1;
  // A sideways two-finger scroll without a vertical part does not zoom.
  const delta = event.deltaY * unit;
  const pinch = event.ctrlKey || event.metaKey === true;
  const rate = pinch ? 0.01 : 0.002;
  // At most a doubling per event, whatever the device sends.
  return Math.exp(Math.max(-0.7, Math.min(0.7, -delta * rate)));
}

export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function boundsOf(x: Float32Array, y: Float32Array, count = x.length): Bounds | null {
  if (count === 0) {
    return null;
  }
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < count; i += 1) {
    const xi = x[i] ?? 0;
    const yi = y[i] ?? 0;
    if (xi < x0) x0 = xi;
    if (xi > x1) x1 = xi;
    if (yi < y0) y0 = yi;
    if (yi > y1) y1 = yi;
  }
  return { x0, y0, x1, y1 };
}

/** The view that shows `bounds` in a screen of `width` × `height`. */
export function fitView(bounds: Bounds | null, width: number, height: number, padding = 40): View {
  if (!bounds || width <= 0 || height <= 0) {
    return { x: width / 2, y: height / 2, k: 1 };
  }
  const w = Math.max(bounds.x1 - bounds.x0, 1);
  const h = Math.max(bounds.y1 - bounds.y0, 1);
  const k = clampZoom(Math.min((width - 2 * padding) / w, (height - 2 * padding) / h, 1.5));
  const cx = (bounds.x0 + bounds.x1) / 2;
  const cy = (bounds.y0 + bounds.y1) / 2;
  return { k, x: width / 2 - cx * k, y: height / 2 - cy * k };
}

/** The view panned so that the world point is in the middle; same zoom. */
export function centerView(view: View, wx: number, wy: number, width: number, height: number): View {
  return { k: view.k, x: width / 2 - wx * view.k, y: height / 2 - wy * view.k };
}

/** Whether a world point lies on screen with `margin` pixels to spare. */
export function inView(
  view: View,
  wx: number,
  wy: number,
  width: number,
  height: number,
  margin: number,
): boolean {
  const s = toScreen(view, wx, wy);
  return s.x >= margin && s.y >= margin && s.x <= width - margin && s.y <= height - margin;
}

export interface Touch {
  x: number;
  y: number;
}

/**
 * Two fingers on a touch screen: the view in which the world points that
 * were under the fingers at the start are under them now (zoom by the
 * change of their distance, pan with their middle).
 */
export function pinchView(start: View, a0: Touch, b0: Touch, a1: Touch, b1: Touch): View {
  const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1;
  const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y) || 1;
  const k = clampZoom(start.k * (d1 / d0));
  const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
  const m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
  const world = toWorld(start, m0.x, m0.y);
  return { k, x: m1.x - world.x * k, y: m1.y - world.y * k };
}

/** Linear interpolation of two views with an ease-out (animated pan). */
export function between(from: View, to: View, t: number): View {
  const e = 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
  return {
    x: from.x + (to.x - from.x) * e,
    y: from.y + (to.y - from.y) * e,
    k: from.k + (to.k - from.k) * e,
  };
}
