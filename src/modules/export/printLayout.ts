/**
 * Pages made by the app, for engines without `@page` margin boxes
 * (WebKitGTK on Linux; ADR 0030). WebKitGTK repeats neither fixed
 * elements nor table headers on every printed page and knows no page
 * counter, so the app cuts the print copy into sheets itself:
 *
 * 1. The copy is laid out once, off screen, at the width of the text area
 *    of the page (the print CSS applies on screen too).
 * 2. Cuts are chosen between lines, images and table rows, never through
 *    one; a heading moves to the next page with what follows it. Only a
 *    single element taller than a page is cut through.
 * 3. Each page becomes a sheet of the paper size with the header, the
 *    footer (page numbers known now) and a window onto the copy: the
 *    top-level blocks that reach into it, absolutely placed where they were
 *    measured and clipped at the cut.
 *
 * `@page { margin: 0 }` leaves the margins to the sheets. A sheet is a bit
 * shorter than the paper: the GTK print dialog adds the margins of the
 * printer and scales the page down to fit them.
 */
import type { PrintTemplate } from '@/types/generated/PrintTemplate';
import {
  BAND_GAP_MM,
  expandText,
  PAPER_MM,
  PRINT_FONT,
  type PageNumber,
  type PrintValues,
} from './printTemplate';

/** CSS pixels per millimetre. */
export const PX_PER_MM = 96 / 25.4;
/** How much shorter than the paper a sheet is (room for printer margins). */
export const SHEET_SLACK_MM = 12;
/** Rounding of measured positions. */
const EPSILON = 0.5;

/** A vertical stretch that must not be cut (a line, an image, a row). */
export interface Span {
  top: number;
  bottom: number;
  /** Keep with what follows (a line of a heading). */
  keep: boolean;
}

/** Overlapping spans joined, sorted from the top. */
export function mergeSpans(spans: readonly Span[]): Span[] {
  const sorted = spans
    .filter((span) => span.bottom - span.top > 0)
    .sort((a, b) => a.top - b.top || a.bottom - b.bottom);
  const merged: Span[] = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    if (last && span.top < last.bottom - EPSILON) {
      last.bottom = Math.max(last.bottom, span.bottom);
      last.keep = last.keep || span.keep;
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

/** A page: the stretch of the copy from `start` to `end`. */
export interface PageSlice {
  start: number;
  end: number;
}

/**
 * Cuts `total` pixels of copy into pages of at most `pageHeight`, never
 * through a span unless the span alone is taller than a page.
 */
export function paginate(spans: readonly Span[], total: number, pageHeight: number): PageSlice[] {
  const merged = mergeSpans(spans);
  const pages: PageSlice[] = [];
  let start = 0;
  while (start < total - EPSILON) {
    const limit = start + pageHeight;
    if (total <= limit + EPSILON) {
      pages.push({ start, end: total });
      break;
    }
    let index = merged.findIndex((span) => span.bottom > limit + EPSILON);
    let cut = index === -1 ? limit : Math.min(merged[index]?.top ?? limit, limit);
    // A heading goes with the text after it.
    while (index > 0) {
      const previous = merged[index - 1];
      if (!previous?.keep || previous.top <= start + EPSILON || previous.top >= cut) {
        break;
      }
      index -= 1;
      cut = previous.top;
    }
    if (cut <= start + EPSILON) {
      // One span taller than a page: cut through it.
      cut = limit;
    }
    pages.push({ start, end: cut });
    start = cut;
  }
  return pages.length === 0 ? [{ start: 0, end: 0 }] : pages;
}

/** Elements that are measured and placed as a whole: replaced content, rows. */
const ATOMIC = 'img, svg, canvas, video, iframe, hr, tr, input';

/** A floating image of the writing surface (ADR 0034). */
const FLOATING = '.pw-media-image[data-align]';

/** A top-level block as measured: its extent and how far its floats reach. */
export interface MeasuredBlock {
  top: number;
  bottom: number;
  /** The lowest edge of a floating image in it, or null. */
  floatBottom: number | null;
}

/**
 * Runs of blocks that belong together because text flows from one into the
 * next around a floating image (ADR 0034): a block with a float and the
 * blocks below it that begin beside that float. Each run is `[first, last]`
 * by index; only runs of more than one block are returned.
 */
export function floatGroups(blocks: readonly MeasuredBlock[]): [number, number][] {
  const groups: [number, number][] = [];
  let i = 0;
  while (i < blocks.length) {
    let reach = blocks[i]?.floatBottom ?? null;
    let last = i;
    while (reach !== null && last + 1 < blocks.length) {
      const next = blocks[last + 1];
      if (!next || next.top >= reach - EPSILON) {
        break;
      }
      last += 1;
      if (next.floatBottom !== null) {
        reach = Math.max(reach, next.floatBottom);
      }
    }
    if (last > i) {
      groups.push([i, last]);
    }
    i = last + 1;
  }
  return groups;
}

/**
 * Wraps the blocks of `surface` that text flows through around a floating
 * image into one block, so the sheets keep the flow (else each block would
 * be placed on its own and the text beside the image would be lost).
 */
function groupAroundFloats(surface: HTMLElement): void {
  const children = [...surface.children].filter(
    (child): child is HTMLElement => child instanceof HTMLElement,
  );
  if (!children.some((child) => child.querySelector(FLOATING) !== null)) {
    return;
  }
  const measured = children.map((child) => {
    const rect = child.getBoundingClientRect();
    const floats = [...child.querySelectorAll(FLOATING)].map(
      (element) => element.getBoundingClientRect().bottom,
    );
    return {
      top: rect.top,
      bottom: rect.bottom,
      floatBottom: floats.length > 0 ? Math.max(...floats) : null,
    };
  });
  for (const [first, last] of floatGroups(measured)) {
    const group = surface.ownerDocument.createElement('div');
    group.className = 'pw-print-group';
    children[first]?.before(group);
    group.append(...children.slice(first, last + 1));
  }
}
const HEADING = 'h1, h2, h3, h4, h5, h6, .pw-print-title';

/**
 * A clone of a canvas is blank: `cloneNode` copies its size, not what is
 * drawn on it. Shown PDF pages are canvases (ADR 0031), so their drawing is
 * copied into the clones of a sheet.
 */
export function copyCanvases(source: Element, clone: Element): void {
  const from = source instanceof HTMLCanvasElement ? [source] : [...source.querySelectorAll('canvas')];
  const to = clone instanceof HTMLCanvasElement ? [clone] : [...clone.querySelectorAll('canvas')];
  from.forEach((canvas, index) => {
    const target = to[index];
    if (!target || canvas.width === 0 || canvas.height === 0) {
      return;
    }
    target.width = canvas.width;
    target.height = canvas.height;
    target.getContext('2d')?.drawImage(canvas, 0, 0);
  });
}

/** The spans of everything inside `flow`, relative to its top. */
function measureSpans(flow: HTMLElement): Span[] {
  const origin = flow.getBoundingClientRect().top;
  const spans: Span[] = [];
  const walker = flow.ownerDocument.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
  const range = flow.ownerDocument.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim()) {
      continue;
    }
    range.selectNodeContents(node);
    const keep = node.parentElement?.closest(HEADING) !== null;
    for (const rect of range.getClientRects()) {
      spans.push({ top: rect.top - origin, bottom: rect.bottom - origin, keep });
    }
  }
  for (const element of flow.querySelectorAll(ATOMIC)) {
    const rect = element.getBoundingClientRect();
    spans.push({ top: rect.top - origin, bottom: rect.bottom - origin, keep: false });
  }
  return spans;
}

/** Waits until the images of `root` are loaded (or failed), at most `timeout` ms. */
export async function imagesReady(root: HTMLElement, timeout = 3000): Promise<void> {
  const pending = [...root.querySelectorAll('img')].map((image) =>
    image.complete ? Promise.resolve() : image.decode().catch(() => undefined),
  );
  await Promise.race([
    Promise.all(pending),
    new Promise((resolve) => {
      setTimeout(resolve, timeout);
    }),
  ]);
}

/** A unit placed on a sheet: a top-level block and where it was measured. */
interface Unit {
  element: HTMLElement;
  /** Inside the copy (`.pw-surface`), not the title. */
  inCopy: boolean;
  top: number;
  bottom: number;
  left: number;
  width: number;
}

function band(
  edge: 'header' | 'footer',
  texts: { left: string; center: string; right: string },
  line: boolean,
  template: PrintTemplate,
  height: number,
): HTMLElement {
  const element = document.createElement('div');
  element.className = `pw-print-band pw-print-${edge}`;
  element.setAttribute('data-testid', `print-${edge}`);
  const { left, right } = template.margins;
  Object.assign(element.style, {
    position: 'absolute',
    left: `${String(left)}mm`,
    right: `${String(right)}mm`,
    height: `${String(Math.max(0, height))}mm`,
    [edge === 'header' ? 'top' : 'bottom']: '0',
    display: 'grid',
    gridTemplateColumns: '1fr auto 1fr',
    columnGap: '4mm',
    alignItems: edge === 'header' ? 'end' : 'start',
    fontFamily: PRINT_FONT,
    fontSize: `${String(template.fontSize)}pt`,
    lineHeight: '1.3',
    color: '#000',
    whiteSpace: 'nowrap',
    boxSizing: 'border-box',
  });
  if (line) {
    element.style[edge === 'header' ? 'borderBottom' : 'borderTop'] = '0.5pt solid #000';
    element.style[edge === 'header' ? 'paddingBottom' : 'paddingTop'] = '1mm';
  }
  for (const side of ['left', 'center', 'right'] as const) {
    const cell = document.createElement('span');
    cell.className = `pw-print-band-${side}`;
    cell.textContent = texts[side];
    cell.style.textAlign = side;
    cell.style.overflow = 'hidden';
    element.append(cell);
  }
  return element;
}

/**
 * Replaces the flowing content of `root` (`flow`, holding the title and
 * the copy `surface`) with sheets of the template's paper, with header and
 * footer on each. `root` must be in the document and laid out (shown off
 * screen) while this runs.
 */
export async function layOutSheets(
  root: HTMLElement,
  flow: HTMLElement,
  surface: HTMLElement,
  template: PrintTemplate,
  values: PrintValues,
): Promise<number> {
  const paper = PAPER_MM[template.paper];
  const margins = template.margins;
  const sheetHeight = paper.height - SHEET_SLACK_MM;
  const bodyHeightMm = sheetHeight - margins.top - margins.bottom;
  const textWidth = paper.width - margins.left - margins.right;
  flow.style.width = `${String(textWidth)}mm`;
  await imagesReady(flow);
  // Text flowing around an image stays one block (ADR 0034).
  groupAroundFloats(surface);
  // Placed blocks are block formatting contexts: so are the measured ones,
  // margins of their children stay inside the same way.
  const blocks: { element: HTMLElement; inCopy: boolean }[] = [
    ...[...flow.children].filter((child) => child !== surface).map((element) => ({ element, inCopy: false })),
    ...[...surface.children].map((element) => ({ element, inCopy: true })),
  ].filter(
    (entry): entry is { element: HTMLElement; inCopy: boolean } => entry.element instanceof HTMLElement,
  );
  for (const { element } of blocks) {
    if (getComputedStyle(element).display === 'block') {
      element.style.display = 'flow-root';
    }
  }
  const origin = flow.getBoundingClientRect();
  const units: Unit[] = blocks.map(({ element, inCopy }) => {
    const rect = element.getBoundingClientRect();
    return {
      element,
      inCopy,
      top: rect.top - origin.top,
      bottom: rect.bottom - origin.top,
      left: rect.left - origin.left,
      width: rect.width,
    };
  });
  const total = Math.max(origin.height, ...units.map((unit) => unit.bottom));
  const pages = paginate(measureSpans(flow), total, bodyHeightMm * PX_PER_MM);

  const sheets = pages.map((slice, index) => {
    const number: PageNumber = { page: index + 1, pages: pages.length };
    const sheet = document.createElement('div');
    sheet.className = 'pw-print-sheet';
    sheet.setAttribute('data-page', String(number.page));
    Object.assign(sheet.style, {
      position: 'relative',
      width: `${String(paper.width)}mm`,
      height: `${String(sheetHeight)}mm`,
      overflow: 'hidden',
      boxSizing: 'border-box',
    });
    const body = document.createElement('div');
    body.className = 'pw-print-body';
    Object.assign(body.style, {
      position: 'absolute',
      top: `${String(margins.top)}mm`,
      left: `${String(margins.left)}mm`,
      width: `${String(textWidth)}mm`,
      height: `${String(slice.end - slice.start)}px`,
      overflow: 'hidden',
    });
    // The copy's own element keeps the styles of the writing surface.
    const shell = surface.cloneNode(false) as HTMLElement;
    Object.assign(shell.style, {
      position: 'absolute',
      inset: '0',
      padding: '0',
      margin: '0',
      minHeight: '0',
    });
    for (const unit of units) {
      if (unit.bottom <= slice.start + EPSILON || unit.top >= slice.end - EPSILON) {
        continue;
      }
      const clone = unit.element.cloneNode(true) as HTMLElement;
      copyCanvases(unit.element, clone);
      Object.assign(clone.style, {
        position: 'absolute',
        top: `${String(unit.top - slice.start)}px`,
        left: `${String(unit.left)}px`,
        width: `${String(unit.width)}px`,
        margin: '0',
        boxSizing: 'border-box',
      });
      (unit.inCopy ? shell : body).append(clone);
    }
    body.append(shell);
    sheet.append(body);
    if (template.firstPage || number.page > 1) {
      const texts = (part: PrintTemplate['header']) => ({
        left: expandText(part.left, values, number),
        center: expandText(part.center, values, number),
        right: expandText(part.right, values, number),
      });
      sheet.append(
        band('header', texts(template.header), template.header.line, template, margins.top - BAND_GAP_MM),
        band('footer', texts(template.footer), template.footer.line, template, margins.bottom - BAND_GAP_MM),
      );
    }
    return sheet;
  });
  root.setAttribute('data-layout', 'sheets');
  flow.replaceWith(...sheets);
  return sheets.length;
}
