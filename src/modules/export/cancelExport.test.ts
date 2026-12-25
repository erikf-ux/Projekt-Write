/** Second review: "Abbrechen" while the library export writes its index. */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { useUi } from '@/modules/settings/uiStore';
import { exportLibrary } from './exportActions';

describe('cancelling after the last document', () => {
  const initial = useWorkspace.getState();

  beforeEach(() => {
    useWorkspace.setState({ flushAll: vi.fn(async () => Promise.resolve(true)) });
    useUi.setState({ notice: null });
  });

  afterEach(() => {
    clearMocks();
    useWorkspace.setState(initial, true);
  });

  it('does not offer a cancel that nobody listens to', async () => {
    let offered: string | undefined;
    mockIPC((command) => {
      switch (command) {
        case 'export_library_begin':
          return { exportId: 'e', toConvert: [{ id: 'a', title: 'A' }], written: 0 };
        case 'document_read':
          return {
            document: { id: 'a' },
            text: JSON.stringify({
              type: 'doc',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }],
            }),
            readOnly: false,
          };
        case 'export_library_finish': {
          const { notice } = useUi.getState();
          offered = notice?.action ? notice.key : undefined;
          notice?.action?.run();
          return { location: '/x', documents: 1, media: 0, missing: [], missingMedia: [] };
        }
        default:
          return null;
      }
    });
    const finished = await exportLibrary();
    // Either no button any more, or one that works.
    expect({ offered, finished, notice: useUi.getState().notice?.key }).not.toEqual({
      offered: 'export.libraryProgress',
      finished: true,
      notice: 'export.libraryDone',
    });
  });
});
