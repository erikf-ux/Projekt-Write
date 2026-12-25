import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { useStructure } from '@/modules/structure/structureStore';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import type { SearchHit } from '@/types/generated/SearchHit';
import type { SearchRequest } from '@/types/generated/SearchRequest';
import { firstHitText } from './openHit';
import { SearchPanel } from './SearchPanel';
import {
  localMidnight,
  NO_FILTERS,
  SEARCH_DELAY_MS,
  SEARCH_LIMIT,
  SEARCH_SHOWN_MARK,
  searchRequest,
  useSearch,
} from './searchStore';

const openHit = vi.hoisted(() => vi.fn());
vi.mock('./openHit', async (original) => ({
  ...(await original<typeof import('./openHit')>()),
  openHit,
}));

function hit(id: string, title: string, extra: Partial<SearchHit> = {}): SearchHit {
  return {
    kind: 'document',
    id,
    title,
    format: 'md',
    updatedAt: '2026-11-11T10:00:00.000Z',
    archived: false,
    deleted: false,
    favorite: false,
    snippet: [
      { text: 'Sehr geehrter Herr ', hit: false },
      { text: 'Müller', hit: true },
    ],
    match: 'words',
    ...extra,
  };
}

describe('search requests', () => {
  it('sends only the filters that are set', () => {
    expect(searchRequest('Müller', NO_FILTERS)).toEqual({ query: 'Müller', limit: 50 });
    const request = searchRequest('haus', {
      kinds: ['document', 'pdf'],
      tagIds: ['t1'],
      subnetId: 's1',
      from: '2026-11-01',
      to: '2026-11-10',
      favoritesOnly: true,
      includeArchived: true,
      includeTrash: true,
    });
    expect(request).toEqual({
      query: 'haus',
      limit: 50,
      kinds: ['document', 'pdf'],
      tagIds: ['t1'],
      subnetId: 's1',
      updatedFrom: new Date(2026, 10, 1).toISOString(),
      // "bis" includes the whole day.
      updatedBefore: new Date(2026, 10, 11).toISOString(),
      favoritesOnly: true,
      includeArchived: true,
      includeTrash: true,
    });
  });

  it('reads local dates and refuses anything else', () => {
    expect(localMidnight('2026-02-28', 1)).toBe(new Date(2026, 2, 1).toISOString());
    expect(localMidnight('')).toBeNull();
    expect(localMidnight('gestern')).toBeNull();
  });

  it('takes the first marked word of a snippet for the find bar', () => {
    expect(firstHitText(hit('a', 'Brief'))).toBe('Müller');
    expect(firstHitText(hit('a', 'Brief', { snippet: [{ text: 'nur Text', hit: false }] }))).toBeNull();
  });
});

describe('search store and panel', () => {
  let requests: SearchRequest[];
  let answers: Record<string, SearchHit[]>;

  beforeEach(() => {
    vi.useFakeTimers();
    requests = [];
    answers = {};
    useSearch.getState().reset();
    openHit.mockReset();
    mockIPC((command, args) => {
      if (command === 'search_query') {
        const request = (args as { request: SearchRequest }).request;
        requests.push(request);
        return answers[request.query] ?? [];
      }
      return null;
    });
  });

  afterEach(() => {
    clearMocks();
    vi.useRealTimers();
  });

  async function settle() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 10);
    });
  }

  async function nextFrame() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
  }

  it('searches a moment after the last keystroke', async () => {
    answers['Mül'] = [hit('a', 'Brief')];
    const store = useSearch.getState();
    store.setQuery('M');
    store.setQuery('Mü');
    store.setQuery('Mül');
    await settle();
    expect(requests.map((request) => request.query)).toEqual(['Mül']);
    expect(useSearch.getState().status).toBe('done');
    expect(useSearch.getState().hits).toHaveLength(1);
    expect(useSearch.getState().selected).toBe(0);
  });

  it('drops an answer that a newer search overtook', async () => {
    let release: (() => void) | null = null;
    mockIPC(async (command, args) => {
      if (command !== 'search_query') {
        return null;
      }
      const request = (args as { request: SearchRequest }).request;
      if (request.query === 'alt') {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return [hit('old', 'Alt')];
      }
      return [hit('new', 'Neu')];
    });
    useSearch.getState().setQuery('alt');
    await settle();
    useSearch.getState().setQuery('neu');
    await settle();
    await act(async () => {
      release?.();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(useSearch.getState().hits.map((entry) => entry.id)).toEqual(['new']);
  });

  it('drops the answer of a refresh once the text changed, before the new search starts', async () => {
    let release: (() => void) | null = null;
    mockIPC(async (command, args) => {
      if (command !== 'search_query') {
        return null;
      }
      const request = (args as { request: SearchRequest }).request;
      if (request.query === 'Häuser') {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return [hit('old', 'Altstadt')];
      }
      return [hit('new', 'Studie')];
    });
    useSearch.setState({ query: 'Häuser' });
    // A refresh (the text of a PDF was read) is on its way …
    const refresh = useSearch.getState().refresh();
    // … when the user types; the new search waits for the pause.
    useSearch.getState().setQuery('Gletscher');
    await act(async () => {
      release?.();
      await refresh;
    });
    expect(useSearch.getState().hits).toEqual([]);
    expect(useSearch.getState().status).not.toBe('done');
    await settle();
    expect(useSearch.getState().hits.map((entry) => entry.id)).toEqual(['new']);
  });

  it('keeps the text its hits were found for while a new search is on its way (CI run 146)', async () => {
    answers['Seiten'] = [hit('a', 'Seitenleistung')];
    answers['Muller'] = [hit('b', 'Brief')];
    // jsdom keeps no performance entries: the calls are watched instead.
    const mark = vi.spyOn(performance, 'mark');
    render(<SearchPanel />);
    const store = useSearch.getState();
    store.setQuery('Seiten');
    await settle();
    await nextFrame();
    expect(useSearch.getState().hitsQuery).toBe('Seiten');
    expect(mark).toHaveBeenLastCalledWith(SEARCH_SHOWN_MARK, { detail: { query: 'Seiten' } });

    // Typed, not yet searched: the hits on screen still belong to the old text.
    store.setQuery('Muller');
    expect(useSearch.getState().hitsQuery).toBe('Seiten');
    await settle();
    await nextFrame();
    expect(useSearch.getState().hitsQuery).toBe('Muller');
    expect(mark).toHaveBeenLastCalledWith(SEARCH_SHOWN_MARK, { detail: { query: 'Muller' } });
    mark.mockRestore();
  });

  it('shows nothing and asks nothing for an empty field', async () => {
    useSearch.getState().setQuery('   ');
    await settle();
    expect(requests).toEqual([]);
    expect(useSearch.getState().status).toBe('idle');
  });

  it('shows hits with the marked word and opens them by keyboard and click', async () => {
    answers['Müller'] = [
      hit('a', 'Brief'),
      hit('b', 'Altes Protokoll', { archived: true, match: 'parts' }),
      hit('c', 'Reise', { kind: 'subnet', format: null, snippet: [] }),
    ];
    render(<SearchPanel />);
    const field = screen.getByTestId('search-field');
    fireEvent.change(field, { target: { value: 'Müller' } });
    await settle();

    expect(screen.getByTestId('search-status').textContent).toContain('3');
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options[0]?.querySelector('mark')?.textContent).toBe('Müller');
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');
    expect(options[1]?.getAttribute('data-match')).toBe('parts');
    expect(screen.getByLabelText('Archived')).toBeTruthy();

    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(useSearch.getState().selected).toBe(1);
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    // The end of the list stops the selection.
    expect(useSearch.getState().selected).toBe(2);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(openHit).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c' }));

    fireEvent.click(options[0] as HTMLElement);
    expect(openHit).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'a' }));
    expect(useSearch.getState().selected).toBe(0);

    // Escape empties the field.
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(useSearch.getState().query).toBe('');
  });

  it('opens the first hit of the typed text when Enter is faster than the search', async () => {
    answers['Haus'] = [hit('alt', 'Haus')];
    answers['Hausboot'] = [hit('neu', 'Hausboot')];
    render(<SearchPanel />);
    const field = screen.getByTestId('search-field');
    fireEvent.change(field, { target: { value: 'Haus' } });
    await settle();
    fireEvent.change(field, { target: { value: 'Hausboot' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await settle();
    expect(openHit).toHaveBeenCalledTimes(1);
    expect(openHit).toHaveBeenCalledWith(expect.objectContaining({ id: 'neu' }));
  });

  it('says that only the first hits are shown', async () => {
    answers['a'] = Array.from({ length: SEARCH_LIMIT }, (_, index) => hit(`h${String(index)}`, 'Text'));
    render(<SearchPanel />);
    fireEvent.change(screen.getByTestId('search-field'), { target: { value: 'a' } });
    await settle();
    expect(screen.getByTestId('search-status').textContent).toBe(
      'The first 50 results; more words narrow it down',
    );
  });

  it('follows when a hit is deleted or renamed elsewhere, and keeps the selection', async () => {
    const documents = [
      { id: 'a', title: 'Haus A' },
      { id: 'b', title: 'Haus B' },
      { id: 'c', title: 'Haus C' },
    ] as DocumentSummary[];
    useWorkspace.setState({ documents, listLoaded: true });
    answers['Haus'] = [hit('a', 'Haus A'), hit('b', 'Haus B'), hit('c', 'Haus C')];
    render(<SearchPanel />);
    fireEvent.change(screen.getByTestId('search-field'), { target: { value: 'Haus' } });
    await settle();
    act(() => {
      useSearch.getState().select(1);
    });
    expect(requests).toHaveLength(1);

    // Saving changes the list, but none of the hits.
    act(() => {
      useWorkspace.setState({ documents: [...documents] });
    });
    await settle();
    expect(requests).toHaveLength(1);

    answers['Haus'] = [hit('b', 'Haus B'), hit('c', 'Haus C')];
    act(() => {
      useWorkspace.setState({ documents: documents.slice(1) });
    });
    // No "searching" in between: nobody asked for a search.
    expect(useSearch.getState().status).toBe('done');
    await settle();
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(useSearch.getState().selected).toBe(0);
    useWorkspace.setState({ documents: [], listLoaded: false });
  });

  it('drops a deleted tag and a deleted subnet from the filters', async () => {
    const tag = { id: 't', name: 'Entwurf', createdAt: '', updatedAt: '' };
    useStructure.setState({ loaded: true, tags: [tag], subnets: [] });
    useSearch.getState().setFilters({ tagIds: ['t', 'weg'], subnetId: 'weg' });
    render(<SearchPanel />);
    await settle();
    expect(useSearch.getState().filters).toMatchObject({ tagIds: ['t'], subnetId: null });
    useStructure.getState().reset();
  });

  it('runs again at once when a filter changes, and says when nothing matches', async () => {
    render(<SearchPanel />);
    fireEvent.change(screen.getByTestId('search-field'), { target: { value: 'Garten' } });
    await settle();
    expect(screen.getByTestId('search-status').textContent).toBe('No results');

    fireEvent.click(screen.getByTestId('search-filter-toggle'));
    fireEvent.click(screen.getByTestId('search-filter-archive'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(requests.at(-1)).toEqual({ query: 'Garten', limit: 50, includeArchived: true });
    fireEvent.click(screen.getByTestId('search-filter-clear'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(requests.at(-1)).toEqual({ query: 'Garten', limit: 50 });
  });

  it('shows the error of a failed search', async () => {
    mockIPC((command) => {
      if (command === 'search_query') {
        throw { code: 'LIBRARY_NOT_OPEN', messageKey: 'error.libraryNotOpen' };
      }
      return null;
    });
    render(<SearchPanel />);
    fireEvent.change(screen.getByTestId('search-field'), { target: { value: 'x' } });
    await settle();
    expect(screen.getByTestId('search-status').getAttribute('data-status')).toBe('error');
  });
});
