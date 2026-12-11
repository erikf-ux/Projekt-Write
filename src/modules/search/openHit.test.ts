import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import type { SearchHit } from '@/types/generated/SearchHit';
import { hitPage, openHit } from './openHit';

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
