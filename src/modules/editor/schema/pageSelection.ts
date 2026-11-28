/**
 * Which pages of a PDF a reference shows in the document (ADR 0031): `all`
 * or page numbers and ranges (`1-3,5`), and at what width.
 */

/** Most pages one reference shows in the document. */
export const MAX_SHOWN_PAGES = 500;

/** Highest page number a selection may name (as `media::MAX_PAGES` in Rust). */
const MAX_PAGE = 100_000;

/** Ranges of a page selection, each `[from, to]`; `all` for every page. */
export type PageSelection = 'all' | [number, number][];

/**
 * Reads a page selection: `all` (also `alle`), or page numbers and ranges
 * separated by commas (`1-3, 5`). Null if it is empty or not valid.
 */
export function parsePageSelection(text: string): PageSelection | null {
  const value = text.trim().toLowerCase();
  if (value === 'all' || value === 'alle') {
    return 'all';
  }
  if (value === '' || value.length > 400) {
    return null;
  }
  const ranges: [number, number][] = [];
  for (const part of value.split(',')) {
    const match = /^\s*(\d{1,6})\s*(?:[-–]\s*(\d{1,6})\s*)?$/.exec(part);
    if (!match) {
      return null;
    }
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (from < 1 || to < from || to > MAX_PAGE) {
      return null;
    }
    ranges.push([from, to]);
  }
  return ranges;
}

/** The canonical form of a selection (`all`, `1-3,5`), or null if it is not valid. */
export function normalizePageSelection(text: string): string | null {
  const selection = parsePageSelection(text);
  if (selection === null) {
    return null;
  }
  if (selection === 'all') {
    return 'all';
  }
  return selection
    .map(([from, to]) => (from === to ? String(from) : `${String(from)}-${String(to)}`))
    .join(',');
}

/**
 * The pages a selection shows of a PDF with `pageCount` pages, in the order
 * written, each once, at most [`MAX_SHOWN_PAGES`]. Pages beyond the end are
 * left out.
 */
export function selectedPages(selection: string | null, pageCount: number): number[] {
  const parsed = selection === null ? null : parsePageSelection(selection);
  if (parsed === null || pageCount < 1) {
    return [];
  }
  const ranges: [number, number][] = parsed === 'all' ? [[1, pageCount]] : parsed;
  const pages: number[] = [];
  const seen = new Set<number>();
  for (const [from, to] of ranges) {
    for (let page = from; page <= Math.min(to, pageCount); page += 1) {
      if (!seen.has(page)) {
        seen.add(page);
        pages.push(page);
        if (pages.length === MAX_SHOWN_PAGES) {
          return pages;
        }
      }
    }
  }
  return pages;
}

/** A width of shown pages: a whole percentage from 10 to 100 (`50%`), else null. */
export function normalizeWidth(value: string | null): string | null {
  const match = /^(\d{1,3})%?$/.exec(value?.trim() ?? '');
  const percent = match ? Number(match[1]) : Number.NaN;
  return percent >= 10 && percent < 100 ? `${String(percent)}%` : null;
}
