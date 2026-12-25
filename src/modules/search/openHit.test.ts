import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { useFind } from '@/modules/editor/find/findStore';
import type { SearchHit } from '@/types/generated/SearchHit';
import { hitPage, openHit } from './openHit';

/** The editor of the opened document: how often the find bar finds its text. */
const editor = vi.hoisted(() => ({
  count: 0,
  searchResults: vi.fn(),
  revealFirstResult: vi.fn(),
  clearSearch: vi.fn(),
  focus: vi.fn(),
}));
vi.mock(import('@/modules/editor/session'), async (original) => ({
  ...(await original()),
  getSession: () => editor as never,
}));

function hit(kind: SearchHit['kind'], marked: string | null): SearchHit {
  return {
    kind,
    id: 'studie',
    title: 'Studie',
    format: null,
    updatedAt: '2026-12-11T10:00:00.000Z',
    archived: false,
    deleted: false,
    favorite: false,
    snippet:
      marked === null
        ? [{ text: 'ohne Markierung', hit: false }]
        : [
            { text: '… im ', hit: false },
            { text: marked, hit: true },
            { text: ' …', hit: false },
          ],
    match: 'words',
  };
}

describe('a PDF hit opens at its page', () => {
  let asked: number;

  beforeEach(() => {
    asked = 0;
    useWorkspace.setState({ tabs: [], views: {}, active: null });
    mockIPC((command) => {
      if (command === 'media_text_pages') {
        asked += 1;
        return [
          { page: 1, text: 'Einleitung' },
          { page: 4, text: 'Die Gipfel der MÜLLER-Hütte' },
          { page: 7, text: 'Müller noch einmal' },
        ];
      }
      throw new Error(command);
    });
  });

  afterEach(() => {
    clearMocks();
  });

  it('finds the first page with the marked word, without case and accents', async () => {
    expect(await hitPage(hit('pdf', 'Muller'))).toBe(4);
    expect(await hitPage(hit('pdf', 'einleitung'))).toBe(1);
    // Only in the description: the PDF opens as it was.
    expect(await hitPage(hit('pdf', 'Zusammenfassung'))).toBeNull();
  });

  it('asks only for PDFs with a marked word', async () => {
    expect(await hitPage(hit('image', 'Muller'))).toBeNull();
    expect(await hitPage(hit('pdf', null))).toBeNull();
    expect(asked).toBe(0);
  });

  it('opens the media tab at that page', async () => {
    await openHit(hit('pdf', 'Müller'));
    const { active, views } = useWorkspace.getState();
    expect(active).not.toBeNull();
    expect(views[active ?? '']).toEqual({ kind: 'media', mediaId: 'studie', page: 4 });
  });
});

describe('a document hit opens at its place', () => {
  const initial = useWorkspace.getState();

  beforeEach(() => {
    editor.searchResults.mockImplementation(() => ({ count: editor.count, index: 0 }));
    editor.revealFirstResult.mockReset();
    editor.clearSearch.mockReset();
    useWorkspace.setState({
      openDocument: () => Promise.resolve(true),
      open: { studie: { loaded: true } as never },
    });
  });

  afterEach(() => {
    useWorkspace.setState(initial, true);
    useFind.setState({ bars: {} });
  });

  it('finds the marked word whatever the find bar was set to before', async () => {
    editor.count = 2;
    useFind.getState().open('studie', false, 'x');
    useFind.getState().change('studie', { regex: true, caseSensitive: true, wholeWord: true });
    await openHit(hit('document', 'C++'));
    expect(useFind.getState().bars['studie']).toMatchObject({
      term: 'C++',
      regex: false,
      caseSensitive: false,
      wholeWord: false,
    });
    expect(editor.revealFirstResult).toHaveBeenCalledTimes(1);
  });

  it('leaves no find bar behind when the word is in the title or a tag only', async () => {
    editor.count = 0;
    await openHit(hit('document', 'Entwurf'));
    expect(useFind.getState().bars['studie']).toBeUndefined();
    expect(editor.clearSearch).toHaveBeenCalledTimes(1);
  });
});
