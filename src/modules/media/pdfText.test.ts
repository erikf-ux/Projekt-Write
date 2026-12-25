import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaSummary } from '@/types/generated/MediaSummary';
import { useMedia } from './mediaStore';
import {
  INPUT_QUIET_MS,
  MAX_TEXT_CHARS,
  pageText,
  setPdfLoader,
  startPdfTexts,
  stopPdfTexts,
  usePdfText,
  wakePdfTexts,
  type PdfSource,
} from './pdfText';

function source(pages: readonly string[]): PdfSource {
  return {
    numPages: pages.length,
    getPage: (number) =>
      Promise.resolve({
        getTextContent: () => Promise.resolve({ items: [{ str: pages[number - 1] ?? '', hasEOL: false }] }),
        cleanup: () => true,
      }),
    destroy: () => Promise.resolve(),
  };
}

function pdf(id: string): MediaSummary {
  return { id, kind: 'pdf' } as MediaSummary;
}

interface Stored {
  id: string;
  pages: string[] | null;
}

describe('text of PDFs for the search', () => {
  let pending: string[];
  let stored: Stored[];
  let files: Record<string, PdfSource | Error>;

  beforeEach(() => {
    pending = [];
    stored = [];
    files = {};
    useMedia.setState({ media: [] });
    setPdfLoader((id) => {
      const file = files[id];
      return file instanceof Error || file === undefined
        ? Promise.reject(file ?? new Error('medium not served (404)'))
        : Promise.resolve(file);
    });
    mockIPC((command, args) => {
      const request = (args as { request: Record<string, unknown> }).request;
      switch (command) {
        case 'media_text_pending':
          return { ids: pending.slice(0, request.limit as number), total: pending.length };
        case 'media_text_store': {
          const entry = request as unknown as Stored;
          stored.push(entry);
          pending = pending.filter((id) => id !== entry.id);
          return null;
        }
        default:
          throw new Error(command);
      }
    });
  });

  afterEach(() => {
    stopPdfTexts();
    setPdfLoader(null);
    clearMocks();
  });

  it('joins the pieces of a page and keeps its line breaks', () => {
    expect(
      pageText([
        { str: 'Die ', hasEOL: false },
        { str: 'Zugspitze', hasEOL: true },
        { type: 'beginMarkedContent' },
        { str: 'im Winter', hasEOL: false },
      ]),
    ).toBe('Die Zugspitze\nim Winter');
  });

  it('joins words that were divided at the end of a line', () => {
    const lines = (...parts: string[]) => pageText(parts.map((str) => ({ str, hasEOL: true }))).trimEnd();
    // Typeset PDFs divide words; the search must find "Krankenhaus".
    expect(lines('im Kran-', 'kenhaus am', 'Stadt\u00ad', 'rand')).toBe('im Krankenhaus am\nStadtrand');
    // Real hyphens stay.
    expect(lines('Baden-', 'Württemberg, Nord-', 'und Ostsee, 1990-', '2000')).toBe(
      'Baden-\nWürttemberg, Nord-\nund Ostsee, 1990-\n2000',
    );
  });

  it('reads every pending PDF page by page and reports those it cannot read', async () => {
    pending = ['a', 'b', 'c'];
    files = {
      a: source(['Seite eins', '', 'Seite drei']),
      b: new Error('Invalid PDF structure'),
      // c is not served: asked for again next time, not marked as failed.
    };
    await startPdfTexts();
    expect(stored).toEqual([
      { id: 'a', pages: ['Seite eins', '', 'Seite drei'] },
      { id: 'b', pages: null },
    ]);
    expect(pending).toEqual(['c']);
    expect(usePdfText.getState()).toEqual({ remaining: 0, running: false });
  });

  it('keeps at most the characters the index keeps', async () => {
    pending = ['big'];
    const page = 'x'.repeat(400_000);
    files = { big: source([page, page, page, page]) };
    await startPdfTexts();
    const pages = stored[0]?.pages ?? [];
    expect(pages).toHaveLength(3);
    expect(pages.join('').length).toBe(MAX_TEXT_CHARS);
  });

  it('stops when the library closes', async () => {
    pending = ['a', 'b'];
    files = { a: source(['eins', 'zwei']), b: source(['drei']) };
    const running = startPdfTexts();
    await vi.waitFor(() => {
      expect(usePdfText.getState().running).toBe(true);
    });
    stopPdfTexts();
    await running;
    expect(stored).toEqual([]);
    expect(usePdfText.getState()).toEqual({ remaining: null, running: false });
  });

  it('waits while the user types or scrolls', async () => {
    pending = ['a'];
    files = { a: source(['eins']) };
    const running = startPdfTexts();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }));
    await new Promise((resolve) => setTimeout(resolve, INPUT_QUIET_MS / 2));
    document.dispatchEvent(new Event('scroll'));
    await new Promise((resolve) => setTimeout(resolve, INPUT_QUIET_MS / 2));
    expect(stored).toEqual([]);
    await running;
    expect(stored).toEqual([{ id: 'a', pages: ['eins'] }]);
  });

  it('reads a PDF that comes into the library later', async () => {
    await startPdfTexts();
    expect(stored).toEqual([]);
    pending = ['neu'];
    files = { neu: source(['Neuer Text']) };
    useMedia.setState({ media: [pdf('neu')] });
    await vi.waitFor(() => {
      expect(stored).toEqual([{ id: 'neu', pages: ['Neuer Text'] }]);
    });
    await vi.waitFor(() => {
      expect(usePdfText.getState().running).toBe(false);
    });
    // Without an open library nothing is read.
    stopPdfTexts();
    pending = ['später'];
    files = { später: source(['Text']) };
    wakePdfTexts();
    useMedia.setState({ media: [pdf('neu'), pdf('später')] });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stored).toHaveLength(1);
  });
});
