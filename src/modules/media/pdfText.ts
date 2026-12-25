/**
 * Reads the text of PDFs for the search (Phase 18, ADR 0038).
 *
 * Rust cannot read PDFs without a further dependency; PDF.js is already in
 * the interface (ADR 0019). After the workbench takes input, this queue asks
 * Rust which PDFs still lack their text, reads them one page at a time and
 * hands the pages over (`media_text_store`). A PDF that PDF.js cannot read
 * is reported as such and not asked for again.
 *
 * * One page at a time, after a pause that lets the input of the moment run
 *   first (section 6), as for the pages in documents. While the user types,
 *   scrolls or moves the pointer, the queue waits until [`INPUT_QUIET_MS`]
 *   have passed without input: reading never competes with a gesture.
 * * At most [`MAX_TEXT_CHARS`] characters per PDF; Rust stops there too.
 * * A new PDF in the library wakes the queue; a library that closes stops it.
 */
import type { PDFWorker } from 'pdfjs-dist';
import { create } from 'zustand';
import { useSearch } from '@/modules/search/searchStore';
import { call } from '@/services/ipc';
import { useMedia } from './mediaStore';

/** Characters of text kept per PDF (as in Rust). */
export const MAX_TEXT_CHARS = 1_000_000;
/** PDFs asked for at a time. */
const BATCH = 20;
/** Most PDFs Rust names in one answer. */
const MAX_PENDING = 100;
/** Pause before every page. */
export const PAGE_PAUSE_MS = 16;
/** Time without input before the queue reads on. */
export const INPUT_QUIET_MS = 400;
/** Input that pauses the queue (scroll in the capture phase, from any element). */
const INPUT_EVENTS = ['keydown', 'pointerdown', 'pointermove', 'wheel', 'scroll', 'touchstart'] as const;

interface PdfTextState {
  /** PDFs whose text is still to be read; null before the first answer. */
  remaining: number | null;
  running: boolean;
}

export const usePdfText = create<PdfTextState>(() => ({ remaining: null, running: false }));

/** The part of PDF.js the queue uses (replaced in tests). */
export interface PdfSource {
  numPages: number;
  getPage: (number: number) => Promise<{
    getTextContent: () => Promise<{ items: readonly object[] }>;
    cleanup: () => unknown;
  }>;
  destroy: () => Promise<void>;
}

export type PdfLoader = (id: string) => Promise<PdfSource>;

/** One PDF.js worker for the whole run, instead of one per PDF. */
let worker: PDFWorker | null = null;

async function loadWithPdfJs(id: string): Promise<PdfSource> {
  const { loadPdf, sharedPdfWorker } = await import('./pdf');
  worker ??= sharedPdfWorker();
  const pdf = await loadPdf(id, worker);
  return {
    numPages: pdf.numPages,
    getPage: (number) => pdf.getPage(number),
    destroy: () => pdf.loadingTask.destroy(),
  };
}

let loader: PdfLoader = loadWithPdfJs;
/** Changes when the queue is started or stopped; an older run ends. */
let generation = 0;
/** Set when new PDFs arrive while a run is under way. */
const wake = { again: false };
/** Read through a call: the flag changes while a run waits for Rust. */
const wokenMeanwhile = () => wake.again;
let unsubscribe: (() => void) | null = null;
/** PDFs not served this session (the file is missing or the library is busy). */
const skipped = new Set<string>();

/** For tests: the PDF loader. */
export function setPdfLoader(next: PdfLoader | null): void {
  loader = next ?? loadWithPdfJs;
}

let lastInput = Number.NEGATIVE_INFINITY;

function noteInput(): void {
  lastInput = performance.now();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** A short pause, longer while the user is busy. */
async function pause(): Promise<void> {
  await sleep(PAGE_PAUSE_MS);
  for (;;) {
    const quiet = performance.now() - lastInput;
    if (quiet >= INPUT_QUIET_MS) {
      return;
    }
    await sleep(INPUT_QUIET_MS - quiet);
  }
}

/**
 * A word divided at the end of a line: "Kran-", "kenhaus". A capital, a digit
 * or "und" after the hyphen means a real one ("Baden-Württemberg",
 * "Nord- und Ostsee").
 */
const DIVIDED = /(?<=\p{Ll})(?:[-\u2010]\n(?!(?:und|oder|bzw|bis|sowie|and|or|to)\b)|\u00ad\n)(?=\p{Ll})/gu;

/**
 * The text of a page: the pieces in order, a line break where PDF.js marks
 * one. Divided words are joined, so the search finds them.
 */
export function pageText(items: readonly object[]): string {
  let text = '';
  for (const item of items) {
    if ('str' in item && typeof item.str === 'string') {
      text += item.str;
      if ('hasEOL' in item && item.hasEOL === true) {
        text += '\n';
      }
    }
  }
  return text.replace(DIVIDED, '');
}

/** Whether the medium was not served (as opposed to a PDF PDF.js cannot read). */
function notServed(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('medium not served');
}

type Outcome = { kind: 'text'; pages: string[] } | { kind: 'failed' } | { kind: 'skip' } | { kind: 'stop' };

async function readPdf(id: string, current: number): Promise<Outcome> {
  await pause();
  if (current !== generation) {
    return { kind: 'stop' };
  }
  let pdf: PdfSource;
  try {
    pdf = await loader(id);
  } catch (error) {
    return notServed(error) ? { kind: 'skip' } : { kind: 'failed' };
  }
  try {
    const pages: string[] = [];
    let remaining = MAX_TEXT_CHARS;
    for (let number = 1; number <= pdf.numPages && remaining > 0; number += 1) {
      await pause();
      if (current !== generation) {
        return { kind: 'stop' };
      }
      const page = await pdf.getPage(number);
      const text = pageText((await page.getTextContent()).items);
      page.cleanup();
      const kept = text.length > remaining ? text.slice(0, remaining) : text;
      remaining -= kept.length;
      pages.push(kept);
    }
    return { kind: 'text', pages };
  } catch {
    return { kind: 'failed' };
  } finally {
    void pdf.destroy().catch(() => undefined);
  }
}

async function run(current: number): Promise<void> {
  usePdfText.setState({ running: true });
  let stored = 0;
  try {
    for (;;) {
      wake.again = false;
      const result = await call('media_text_pending', { limit: Math.min(MAX_PENDING, BATCH + skipped.size) });
      if (current !== generation || !result.ok) {
        return;
      }
      const ids = result.value.ids.filter((id) => !skipped.has(id)).slice(0, BATCH);
      usePdfText.setState({ remaining: Math.max(0, result.value.total - skipped.size) });
      if (ids.length === 0) {
        if (wokenMeanwhile()) {
          continue;
        }
        return;
      }
      for (const id of ids) {
        const outcome = await readPdf(id, current);
        if (outcome.kind === 'stop' || current !== generation) {
          return;
        }
        if (outcome.kind === 'skip') {
          skipped.add(id);
          continue;
        }
        const saved = await call('media_text_store', {
          id,
          pages: outcome.kind === 'text' ? outcome.pages : null,
        });
        if (current !== generation) {
          return;
        }
        if (!saved.ok) {
          // Deleted in the meantime, or the library is closing: asked again later.
          skipped.add(id);
          continue;
        }
        stored += 1;
        const { remaining } = usePdfText.getState();
        usePdfText.setState({ remaining: remaining === null ? null : Math.max(0, remaining - 1) });
      }
      if (stored > 0 && useSearch.getState().query.trim() !== '') {
        stored = 0;
        await useSearch.getState().refresh();
      }
    }
  } finally {
    if (current === generation) {
      usePdfText.setState({ running: false });
    }
  }
}

function pdfCount(): number {
  return useMedia.getState().media.filter((medium) => medium.kind === 'pdf').length;
}

/** Starts the queue for the open library (after the workbench takes input). */
export function startPdfTexts(): Promise<void> {
  stopPdfTexts();
  for (const type of INPUT_EVENTS) {
    window.addEventListener(type, noteInput, { capture: true, passive: true });
  }
  let pdfs = pdfCount();
  unsubscribe = useMedia.subscribe(() => {
    const now = pdfCount();
    if (now > pdfs) {
      wakePdfTexts();
    }
    pdfs = now;
  });
  return run(generation);
}

/** New PDFs in the library: read them as well. */
export function wakePdfTexts(): void {
  if (unsubscribe === null) {
    return;
  }
  if (usePdfText.getState().running) {
    wake.again = true;
    return;
  }
  void run(generation);
}

/** The library closes: the current run ends after its page. */
export function stopPdfTexts(): void {
  generation += 1;
  skipped.clear();
  wake.again = false;
  unsubscribe?.();
  unsubscribe = null;
  for (const type of INPUT_EVENTS) {
    window.removeEventListener(type, noteInput, { capture: true });
  }
  lastInput = Number.NEGATIVE_INFINITY;
  worker?.destroy();
  worker = null;
  usePdfText.setState({ remaining: null, running: false });
}
