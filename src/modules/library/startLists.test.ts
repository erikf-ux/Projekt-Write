import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askStartListsEarly, takeStartLists } from './startLists';

describe('lists of the start asked for early (Phase 22)', () => {
  const asked: string[] = [];

  beforeEach(() => {
    asked.length = 0;
    mockIPC((command) => {
      asked.push(command);
      switch (command) {
        case 'documents_list':
          return { id: ['d'] };
        case 'structure_state':
          return { subnets: [] };
        case 'media_list':
          return { id: ['m'] };
        default:
          throw new Error(command);
      }
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearMocks();
    takeStartLists('');
  });

  it('asks for all three at once and hands them over once, for the same library', async () => {
    askStartListsEarly('/Bibliothek');
    expect(asked.sort()).toEqual(['documents_list', 'media_list', 'structure_state']);
    const lists = takeStartLists('/Bibliothek');
    expect(lists).not.toBeNull();
    expect(await lists?.documents).toEqual({ ok: true, value: { id: ['d'] } });
    expect(await lists?.media).toEqual({ ok: true, value: { id: ['m'] } });
    expect(takeStartLists('/Bibliothek')).toBeNull();
  });

  it('hands nothing over for another library or after 10 s', () => {
    askStartListsEarly('/Bibliothek');
    expect(takeStartLists('/Andere')).toBeNull();
    // Taking cleared them, also for the right library.
    expect(takeStartLists('/Bibliothek')).toBeNull();

    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    askStartListsEarly('/Bibliothek');
    now.mockReturnValue(11_001);
    expect(takeStartLists('/Bibliothek')).toBeNull();
  });
});
