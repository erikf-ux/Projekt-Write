/**
 * Pages of PDFs shown in documents (ADR 0031), drawn with PDF.js (ADR 0019).
 *
 * * One page at a time, after a pause that lets the input of the moment
 *   run first: drawing never stands in the way of a key press (section 6).
 *   PDF.js itself draws in slices of a few milliseconds.
 * * Opened PDFs (at most [`OPEN_DOCUMENTS`]) and drawn pages (up to
 *   [`CACHE_PIXELS`] pixels) are kept, the least recently used go first.
 * * A request that is aborted before its turn costs nothing.
 *
 * For printing, `preparePrintCopy` draws every shown page of the print copy
 * at print resolution and turns references into links that lead to their
 * pages in the printed document.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PdfPageSource } from '@/modules/editor/schema/pdfReferenceView';

/** PDFs kept open. */
const OPEN_DOCUMENTS = 4;
/** Pixels of drawn pages kept (about 160 MB as RGBA). */
const CACHE_PIXELS = 40_000_000;
/** Widest page drawn, in device pixels. */
const MAX_PIXEL_WIDTH = 2400;
/** Width of a page of the whole line in print, in pixels (17 cm at about 190 dpi). */
const PRINT_PIXEL_WIDTH = 1280;

const documents = new Map<string, Promise<PDFDocumentProxy>>();
const ratios = new Map<string, number>();
const drawn = new Map<string, HTMLCanvasElement>();
let drawnPixels = 0;

function openDocument(id: string): Promise<PDFDocumentProxy> {
  const open = documents.get(id);
  if (open) {
    // Most recently used last.
    documents.delete(id);
    documents.set(id, open);
    return open;
  }
  // PDF.js is loaded with the first page (as in the gallery).
  const loading = import('./pdf').then(({ loadPdf }) => loadPdf(id));
  documents.set(id, loading);
  loading.catch(() => {
    documents.delete(id);
  });
  while (documents.size > OPEN_DOCUMENTS) {
    const [oldest] = documents;
    if (!oldest) break;
    documents.delete(oldest[0]);
    void oldest[1].then(
      (pdf) => pdf.loadingTask.destroy(),
      () => undefined,
    );
  }
  return loading;
}

function remember(key: string, canvas: HTMLCanvasElement): void {
  drawn.set(key, canvas);
  drawnPixels += canvas.width * canvas.height;
  for (const [oldKey, old] of drawn) {
    if (drawnPixels <= CACHE_PIXELS || oldKey === key) break;
    drawn.delete(oldKey);
    drawnPixels -= old.width * old.height;
  }
}

function cached(key: string): HTMLCanvasElement | undefined {
  const canvas = drawn.get(key);
  if (canvas) {
    drawn.delete(key);
    drawn.set(key, canvas);
  }
  return canvas;
}

/** A pause that lets pending input and frames go first. */
function pause(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 16);
  });
}

interface Job {
  run: () => Promise<void>;
  signal: AbortSignal;
}

const queue: Job[] = [];
let running = false;

function wanted(job: Job): boolean {
  return !job.signal.aborted;
}

async function work(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (let job = queue.shift(); job; job = queue.shift()) {
      // Aborted while waiting in the queue, or during the pause.
      if (!wanted(job)) continue;
      await pause();
      if (!wanted(job)) continue;
      await job.run().catch(() => undefined);
    }
  } finally {
    running = false;
  }
}

function abortError(): Error {
  return new DOMException('aborted', 'AbortError');
}

/** A page `pixelWidth` pixels wide, drawn or from the cache, with its ratio height / width. */
function pageImage(
  id: string,
  page: number,
  pixelWidth: number,
  signal: AbortSignal,
): Promise<{ image: HTMLCanvasElement; ratio: number }> {
  const width = Math.min(MAX_PIXEL_WIDTH, Math.max(16, Math.ceil(pixelWidth / 64) * 64));
  const key = `${id}:${String(page)}:${String(width)}`;
  const hit = cached(key);
  const ratio = ratios.get(`${id}:${String(page)}`);
  if (hit && ratio !== undefined) {
    return Promise.resolve({ image: hit, ratio });
  }
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => {
      reject(abortError());
    });
    queue.push({
      signal,
      run: () => drawPage(id, page, width, key).then(resolve, reject),
    });
    void work();
  });
}

/** Draws a page `width` pixels wide with PDF.js and keeps it under `key`. */
async function drawPage(
  id: string,
  page: number,
  width: number,
  key: string,
): Promise<{ image: HTMLCanvasElement; ratio: number }> {
  const pdf = await openDocument(id);
  const proxy = await pdf.getPage(page);
  const unscaled = proxy.getViewport({ scale: 1 });
  const pageRatio = unscaled.height / unscaled.width;
  ratios.set(`${id}:${String(page)}`, pageRatio);
  const viewport = proxy.getViewport({ scale: width / unscaled.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  try {
    await proxy.render({ canvas, viewport, background: '#ffffff' }).promise;
  } finally {
    proxy.cleanup();
  }
  remember(key, canvas);
  return { image: canvas, ratio: pageRatio };
}

/** Copies a drawn page into `canvas`. */
function copyInto(canvas: HTMLCanvasElement, image: HTMLCanvasElement): void {
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')?.drawImage(image, 0, 0);
}

export const pdfPageSource: PdfPageSource = {
  pageCount: async (id) => (await openDocument(id)).numPages,
  paint: async (id, page, canvas, cssWidth, signal) => {
    const { image, ratio } = await pageImage(id, page, cssWidth * (window.devicePixelRatio || 1), signal);
    if (signal.aborted) {
      throw abortError();
    }
    copyInto(canvas, image);
    return ratio;
  },
};

/**
 * Makes the shown PDF pages of a print copy printable: each page drawn at
 * print resolution into its canvas, with an anchor. A reference that shows
 * pages links to the first of them (or the page it names); one that shows
 * none has no address in print: `pwmedia://` means nothing outside the app,
 * and a `file:` address would give away where the library lies (ADR 0031).
 */
export async function preparePrintCopy(copy: HTMLElement): Promise<void> {
  const references = [...copy.querySelectorAll<HTMLElement>('.pw-pdf-ref')];
  const jobs: Promise<void>[] = [];
  references.forEach((reference, index) => {
    const chip = reference.querySelector<HTMLAnchorElement>('.pw-pdf-chip');
    const figures = [...reference.querySelectorAll<HTMLElement>('.pw-pdf-page[data-media][data-page]')];
    const target = /#page=(\d+)/.exec(chip?.getAttribute('href') ?? '')?.[1];
    for (const figure of figures) {
      figure.id = `pw-print-pdf-${String(index + 1)}-${figure.getAttribute('data-page') ?? ''}`;
    }
    const linked = figures.find((figure) => figure.getAttribute('data-page') === target) ?? figures[0];
    if (chip) {
      if (linked) {
        chip.setAttribute('href', `#${linked.id}`);
      } else {
        chip.removeAttribute('href');
      }
    }
    for (const figure of figures) {
      const id = figure.getAttribute('data-media') ?? '';
      const page = Number(figure.getAttribute('data-page'));
      const share = Number.parseFloat(figure.style.width) || 100;
      const sheet = figure.querySelector<HTMLElement>('.pw-pdf-sheet');
      if (!sheet) continue;
      const canvas = document.createElement('canvas');
      canvas.className = 'pw-pdf-canvas';
      sheet.replaceChildren(canvas);
      jobs.push(
        pageImage(id, page, (PRINT_PIXEL_WIDTH * share) / 100, new AbortController().signal).then(
          ({ image, ratio }) => {
            sheet.style.aspectRatio = `1 / ${String(ratio)}`;
            copyInto(canvas, image);
          },
          () => {
            figure.setAttribute('data-failed', '');
          },
        ),
      );
    }
  });
  await Promise.all(jobs);
}
