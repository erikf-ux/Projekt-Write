import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  rememberPdfPage,
  restoreSession,
  saveSessionNow,
  SESSION_SAVE_DELAY_MS,
  startSessionTracking,
  stopSessionTracking,
  takePendingSelection,
} from './sessionTabs';
import { GALLERY_TAB, mediaTabId, MESH_TAB, useWorkspace } from './workspaceStore';
import { documentColumns } from '@/modules/documents/documentColumns';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';

const A = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
const B = '2f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';

function summary(id: string): DocumentSummary {
  return {
    id,
    title: id === A ? 'Eins' : 'Zwei',
    format: 'md',
    sizeBytes: 0,
    createdAt: '2026-11-05T09:00:00.000Z',
    updatedAt: '2026-11-05T09:00:00.000Z',
    originalName: null,
    favoritedAt: null,
    lastOpenedAt: null,
    archivedAt: null,
    deletedAt: null,
  };
}

describe('session (stage 1)', () => {
  const saved: unknown[] = [];

  beforeEach(async () => {
    vi.useFakeTimers();
    saved.length = 0;
    mockIPC((command, args) => {
      const request = (args as { request: Record<string, unknown> }).request;
      switch (command) {
        case 'documents_list':
          return documentColumns([summary(A), summary(B)]);
        case 'document_read':
          return { document: summary(String(request['id'])), text: 'Text\n', readOnly: false };
        case 'session_restore':
          return {
            tabs: [
              { target: { kind: 'library', id: A }, anchor: 3, head: 4, view: 'source' },
              { target: { kind: 'library', id: B }, anchor: 2, head: 2, view: 'rich' },
            ],
            active: 0,
          };
        case 'session_save':
          saved.push(request);
          return null;
        default:
          return null;
      }
    });
    await useWorkspace.getState().reset();
    await useWorkspace.getState().refresh();
  });

  afterEach(() => {
    stopSessionTracking();
    vi.useRealTimers();
    clearMocks();
  });

  it('opens the tabs of the last session with their selection and the active tab', async () => {
    await restoreSession();
    const state = useWorkspace.getState();
    expect(state.tabs).toEqual([A, B]);
    expect(state.active).toBe(A);
    // Saving before the editors exist keeps what was restored.
    startSessionTracking();
    await saveSessionNow();
    expect(saved).toEqual([
      {
        tabs: [
          { target: { kind: 'library', id: A }, anchor: 3, head: 4, view: 'source' },
          { target: { kind: 'library', id: B }, anchor: 2, head: 2, view: 'rich' },
        ],
        active: 0,
      },
    ]);
    expect(takePendingSelection(A)).toEqual({ anchor: 3, head: 4, view: 'source' });
    expect(takePendingSelection(A)).toBeUndefined();
  });

  it('activates only the active tab of the session; the others open behind it (ADR 0036)', async () => {
    const activated: (string | null)[] = [];
    const stop = useWorkspace.subscribe((state, previous) => {
      if (state.active !== previous.active) {
        activated.push(state.active);
      }
    });
    await restoreSession();
    stop();
    expect(activated).toEqual([A]);
    expect(useWorkspace.getState().tabs).toEqual([A, B]);
  });

  it('saves as many tabs as Rust takes, the active one among them', async () => {
    const ids = Array.from({ length: 700 }, (_, index) => mediaTabId(`medium-${String(index)}`));
    useWorkspace.setState({
      tabs: ids,
      views: Object.fromEntries(
        ids.map((id, index) => [
          id,
          { kind: 'media' as const, mediaId: `medium-${String(index)}`, page: null },
        ]),
      ),
    });
    startSessionTracking();
    const save = async (active: number) => {
      useWorkspace.setState({ active: ids[active] ?? null });
      saved.length = 0;
      await saveSessionNow();
      const request = saved[0] as { tabs: { target: { id: string } }[]; active: number };
      return { count: request.tabs.length, active: request.tabs[request.active]?.target.id };
    };
    expect(await save(3)).toEqual({ count: 500, active: 'medium-3' });
    expect(await save(699)).toEqual({ count: 500, active: 'medium-699' });
  });

  it('shows the last tab when the session names no active one', async () => {
    mockIPC((command, args) => {
      const request = (args as { request: Record<string, unknown> }).request;
      if (command === 'document_read') {
        return { document: summary(String(request['id'])), text: 'Text\n', readOnly: false };
      }
      if (command === 'session_restore') {
        return {
          tabs: [
            { target: { kind: 'library', id: A }, anchor: 1, head: 1, view: 'rich' },
            { target: { kind: 'library', id: B }, anchor: 1, head: 1, view: 'rich' },
          ],
          active: null,
        };
      }
      return null;
    });
    await restoreSession();
    expect(useWorkspace.getState().active).toBe(B);
  });

  it('saves the gallery, the Mesh and media with the page a PDF shows (Phase 17)', async () => {
    const M = '4f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
    await useWorkspace.getState().openDocument(A);
    useWorkspace.getState().openGallery();
    useWorkspace.getState().openMedia(M, 2);
    useWorkspace.getState().openMesh();
    rememberPdfPage(M, 7);
    startSessionTracking();
    await saveSessionNow();
    const request = saved.at(-1) as { tabs: { target: unknown }[]; active: number };
    expect(request.tabs.map((tab) => tab.target)).toEqual([
      { kind: 'library', id: A },
      { kind: 'gallery' },
      { kind: 'media', id: M, page: 7 },
      { kind: 'mesh' },
    ]);
    expect(request.active).toBe(3);
  });

  it('opens the gallery, the Mesh and media behind the active tab (Phase 17)', async () => {
    const M = '4f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
    mockIPC((command, args) => {
      const request = (args as { request: Record<string, unknown> }).request;
      if (command === 'document_read') {
        return { document: summary(String(request['id'])), text: 'Text\n', readOnly: false };
      }
      if (command === 'session_restore') {
        const placeholder = { anchor: 1, head: 1, view: 'rich' };
        return {
          tabs: [
            { target: { kind: 'gallery' }, ...placeholder },
            { target: { kind: 'library', id: A }, ...placeholder },
            { target: { kind: 'media', id: M, page: 4 }, ...placeholder },
            { target: { kind: 'mesh' }, ...placeholder },
          ],
          active: 1,
        };
      }
      return null;
    });
    const activated: (string | null)[] = [];
    const stop = useWorkspace.subscribe((state, previous) => {
      if (state.active !== previous.active) {
        activated.push(state.active);
      }
    });
    await restoreSession();
    stop();
    const state = useWorkspace.getState();
    expect(state.tabs).toEqual([GALLERY_TAB, A, mediaTabId(M), MESH_TAB]);
    expect(state.views[mediaTabId(M)]).toEqual({ kind: 'media', mediaId: M, page: 4 });
    expect(activated).toEqual([A]);
  });

  it('keeps a tab the user opens while the session comes back as the active one', async () => {
    const C = '3f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
    const restoring = restoreSession();
    // A new document (Ctrl+N) or a restored draft, before the tabs are back.
    await useWorkspace.getState().openDocument(C);
    await restoring;
    const state = useWorkspace.getState();
    expect(state.tabs).toEqual(expect.arrayContaining([A, B, C]));
    expect(state.active).toBe(C);
  });

  it('saves 2 s after the tabs change, and not before it was restored', async () => {
    await useWorkspace.getState().openDocument(A);
    await vi.advanceTimersByTimeAsync(SESSION_SAVE_DELAY_MS * 2);
    expect(saved).toEqual([]);
    startSessionTracking();
    await useWorkspace.getState().openDocument(B);
    await vi.advanceTimersByTimeAsync(SESSION_SAVE_DELAY_MS - 1);
    expect(saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(saved).toHaveLength(1);
    expect((saved[0] as { active: number }).active).toBe(1);
  });
});
