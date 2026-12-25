import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocale } from '@/i18n';
import type { MediaSummary } from '@/types/generated/MediaSummary';
import { MediaView } from './MediaView';
import { useMedia } from './mediaStore';

const PAGES = 8;

vi.mock('pdfjs-dist', () => ({
  TextLayer: class {
    private readonly options: { container: HTMLElement; textContentSource: string };
    constructor(options: { container: HTMLElement; textContentSource: string }) {
      this.options = options;
    }
    render() {
      this.options.container.append(this.options.textContentSource);
      return Promise.resolve();
    }
    cancel() {
      return undefined;
    }
  },
}));

/** Pages that wait before they are drawn, by number. */
let waiting = new Map<number, Promise<void>>();

vi.mock('./pdf', () => ({
  loadPdf: () =>
    Promise.resolve({
      numPages: PAGES,
      loadingTask: { destroy: () => Promise.resolve() },
      getPage: async (page: number) => {
        await waiting.get(page);
        return {
          getViewport: ({ scale }: { scale: number }) => ({
            width: 600 * scale,
            height: 800 * scale,
            convertToViewportPoint: (x: number, y: number) => [x * scale, y * scale],
          }),
          render: () => ({ promise: Promise.resolve(), cancel: () => undefined }),
          streamTextContent: () => `Seite ${String(page)}`,
          getAnnotations: () =>
            Promise.resolve([
              {
                subtype: 'Link',
                id: `l${String(page)}`,
                rect: [0, 0, 9, 9],
                url: `https://example.org/${String(page)}`,
              },
            ]),
        };
      },
    }),
  renderPdfThumbnail: () => Promise.reject(new Error('not here')),
}));

function medium(change: Partial<MediaSummary> = {}): MediaSummary {
  return {
    id: 'm1',
    title: 'Foto',
    kind: 'image',
    mimeType: 'image/png',
    originalName: 'foto.png',
    importFolder: '',
    description: '',
    sizeBytes: 10,
    width: 4,
    height: 4,
    pageCount: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    favoritedAt: null,
    archivedAt: null,
    deletedAt: null,
    lastOpenedAt: null,
    ...change,
  };
}

let updates: Record<string, unknown>[];

beforeEach(() => {
  useLocale.getState().setLocale('de');
  updates = [];
  waiting = new Map();
  mockIPC((command, args) => {
    const request = (args as { request: Record<string, unknown> }).request;
    if (command === 'media_update') {
      updates.push(request);
      return { ...useMedia.getState().media[0], ...request };
    }
    if (command === 'media_uses') {
      return [];
    }
    return useMedia.getState().media[0];
  });
});
afterEach(() => {
  vi.useRealTimers();
  clearMocks();
  useMedia.getState().reset();
});

const view = (page: number | null = null) => ({ kind: 'media' as const, mediaId: 'm1', page });
const description = () => screen.getByLabelText<HTMLTextAreaElement>('Beschreibung');

describe('title and description of a medium', () => {
  it('are saved when the tab closes while they have the focus', () => {
    useMedia.setState({ loaded: true, media: [medium()] });
    const { unmount } = render(<MediaView view={view()} hidden={false} />);
    fireEvent.change(description(), { target: { value: 'Am Hafen' } });
    fireEvent.change(screen.getByTestId('media-title'), { target: { value: 'Hafen' } });
    unmount();
    expect(updates).toEqual(
      expect.arrayContaining([
        { id: 'm1', description: 'Am Hafen' },
        { id: 'm1', title: 'Hafen' },
      ]),
    );
  });

  it('saves the description after a pause and keeps what is typed meanwhile', async () => {
    vi.useFakeTimers();
    useMedia.setState({ loaded: true, media: [medium()] });
    render(<MediaView view={view()} hidden={false} />);
    fireEvent.change(description(), { target: { value: 'Am ' } });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(updates).toEqual([{ id: 'm1', description: 'Am' }]);
    expect(description().value).toBe('Am ');
    fireEvent.change(description(), { target: { value: 'Am Hafen' } });
    act(() => {
      useMedia.getState().upsert(medium({ description: 'Am', favoritedAt: '2026-12-02T10:00:00.000Z' }));
    });
    expect(description().value).toBe('Am Hafen');
  });

  it('never saves half a title, nor an empty one', async () => {
    vi.useFakeTimers();
    useMedia.setState({ loaded: true, media: [medium()] });
    render(<MediaView view={view()} hidden={false} />);
    const title = screen.getByTestId<HTMLInputElement>('media-title');
    fireEvent.change(title, { target: { value: 'Ha' } });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    fireEvent.change(title, { target: { value: ' ' } });
    fireEvent.blur(title);
    expect(updates).toEqual([]);
    expect(title.value).toBe('Foto');
  });
});

describe('a PDF', () => {
  const pdf = () => screen.getByTestId('pdf-view').dataset['page'];
  const open = async (page: number | null) => {
    useMedia.setState({
      loaded: true,
      media: [medium({ kind: 'pdf', mimeType: 'application/pdf', pageCount: PAGES })],
    });
    const result = render(<MediaView view={view(page)} hidden={false} />);
    await waitFor(() => {
      expect(screen.getByTestId('pdf-text').textContent).not.toBe('');
    });
    return result;
  };

  it('goes to the page of a reference again after leafing on', async () => {
    const { rerender } = await open(3);
    expect(pdf()).toBe('3');
    fireEvent.click(screen.getByTestId('pdf-next'));
    expect(pdf()).toBe('4');
    rerender(<MediaView view={view(3)} hidden={false} />);
    expect(pdf()).toBe('3');
    // Opened without a page (Explorer): it stays where it is.
    fireEvent.click(screen.getByTestId('pdf-next'));
    rerender(<MediaView view={view()} hidden={false} />);
    expect(pdf()).toBe('4');
  });

  it('shows its last page for a reference beyond it', async () => {
    await open(99);
    expect(pdf()).toBe(String(PAGES));
    expect(screen.getByTestId<HTMLInputElement>('pdf-page').value).toBe(String(PAGES));
  });

  it('takes text and links of a page away with it', async () => {
    await open(1);
    await waitFor(() => {
      expect(document.querySelector('[data-pdf-link="https://example.org/1"]')).not.toBeNull();
    });
    waiting.set(2, new Promise(() => undefined));
    fireEvent.click(screen.getByTestId('pdf-next'));
    expect(screen.getByTestId('pdf-text').textContent).toBe('');
    expect(document.querySelector('[data-pdf-link]')).toBeNull();
  });

  it('leafs with Page Down only from the end of a page', async () => {
    await open(1);
    const scroller = screen.getByLabelText(`Seite 1 von ${String(PAGES)}`);
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 1500 },
      clientHeight: { configurable: true, value: 500 },
    });
    fireEvent.keyDown(scroller, { key: 'PageDown' });
    expect(pdf()).toBe('1');
    scroller.scrollTop = 1000;
    fireEvent.keyDown(scroller, { key: 'PageDown' });
    expect(pdf()).toBe('2');
  });

  it('draws a very large page with fewer pixels instead of not at all', async () => {
    const { pixelRatio } = await import('./PdfView');
    expect(pixelRatio(800, 1100, 2)).toBe(2);
    // A0 at 400 % on a screen with two pixels per point.
    const [width, height] = [2384 * 4, 3370 * 4];
    const ratio = pixelRatio(width, height, 2);
    expect(width * ratio * height * ratio).toBeLessThanOrEqual(40_000_001);
    expect(pixelRatio(100, 40_000, 2) * 40_000).toBeLessThanOrEqual(16_000);
  });
});
