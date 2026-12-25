import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUi } from '@/modules/settings/uiStore';
import type { MeshGraph } from '@/types/generated/MeshGraph';
import { NO_FOCUS } from './highlight';
import { POSITIONS_PER_CALL, useMesh } from './meshStore';
import { node } from './testing';

const A = '0b0e5a3e-0c5f-4a43-9f39-3a3b9a9d2c11';
const B = '5d2c1e0a-8a1b-4c2d-9e3f-4a5b6c7d8e9f';

function graph(nodes = [node(A, { x: 1, y: 2, pinned: true }), node(B)]): MeshGraph {
  return { nodes, edges: [], hidden: 0 };
}

describe('mesh store', () => {
  let calls: { command: string; request: Record<string, unknown> }[] = [];
  let answer: MeshGraph = graph();

  beforeEach(() => {
    calls = [];
    answer = graph();
    useMesh.setState({ graph: null, undoSteps: [], selected: [], focus: NO_FOCUS, layoutRequest: 0 });
    mockIPC((command, args) => {
      calls.push({ command, request: (args as { request: Record<string, unknown> }).request });
      switch (command) {
        case 'mesh_graph':
          return answer;
        case 'mesh_disconnect':
        case 'mesh_restore_connection':
          return {
            id: '1f2e3d4c-5b6a-4978-8f9e-0d1c2b3a4f5e',
            nodeA: A,
            nodeB: B,
            kind: 'manual',
            note: null,
            createdAt: '2026-11-12T10:00:00.000Z',
          };
        default:
          return null;
      }
    });
  });

  afterEach(() => {
    clearMocks();
  });

  it('asks for the one network and keeps selection and focus on nodes that are still there', async () => {
    useMesh.setState({ selected: [A, 'gone'], focus: { ...NO_FOCUS, node: 'gone', tag: 't' } });
    await useMesh.getState().load();
    expect(calls[0]).toEqual({ command: 'mesh_graph', request: {} });
    expect(useMesh.getState().selected).toEqual([A]);
    expect(useMesh.getState().focus).toEqual({ ...NO_FOCUS, tag: 't' });
  });

  it('removes a connection and puts it back on undo, with its id', async () => {
    await useMesh.getState().load();
    expect(await useMesh.getState().disconnect('1f2e3d4c-5b6a-4978-8f9e-0d1c2b3a4f5e')).toBe(true);
    expect(await useMesh.getState().undo()).toBe(true);
    const restore = calls.find((call) => call.command === 'mesh_restore_connection');
    expect(restore?.request).toEqual({
      id: '1f2e3d4c-5b6a-4978-8f9e-0d1c2b3a4f5e',
      nodeA: A,
      nodeB: B,
      kind: 'manual',
    });
    expect(useMesh.getState().canUndo()).toBe(false);
  });

  it('pins a moved node and undoes it: the old place back, a new one dropped', async () => {
    await useMesh.getState().savePositions(
      [
        { nodeId: A, x: 50, y: 60, pinned: true },
        { nodeId: B, x: 7, y: 8, pinned: true },
      ],
      [{ nodeId: A, x: 1, y: 2, pinned: false }],
    );
    await useMesh.getState().undo();
    const saves = calls.filter((call) => call.command === 'mesh_save_positions').map((call) => call.request);
    expect(saves).toEqual([
      {
        positions: [
          { nodeId: A, x: 50, y: 60, pinned: true },
          { nodeId: B, x: 7, y: 8, pinned: true },
        ],
      },
      { positions: [{ nodeId: A, x: 1, y: 2, pinned: false }], remove: [B] },
    ]);
  });

  it('stores a settled layout in parts, without undo and without reloading', async () => {
    const many = Array.from({ length: POSITIONS_PER_CALL + 3 }, (_, i) => ({
      nodeId: A,
      x: i,
      y: 0,
      pinned: false,
    }));
    await useMesh.getState().saveLayout(many);
    const saves = calls.filter((call) => call.command === 'mesh_save_positions');
    expect(saves.map((call) => (call.request['positions'] as unknown[]).length)).toEqual([
      POSITIONS_PER_CALL,
      3,
    ]);
    expect(calls.some((call) => call.command === 'mesh_graph')).toBe(false);
    expect(useMesh.getState().canUndo()).toBe(false);
  });

  it('a new layout asks the canvas; with all, pinned nodes are released first; undo puts back what was stored', async () => {
    await useMesh.getState().load();
    expect(await useMesh.getState().autoLayout(false)).toBe(true);
    expect(useMesh.getState().layoutRequest).toBe(1);
    expect(calls.filter((call) => call.command === 'mesh_save_positions')).toHaveLength(0);

    expect(await useMesh.getState().autoLayout(true)).toBe(true);
    expect(useMesh.getState().layoutRequest).toBe(2);
    const release = calls.find((call) => call.command === 'mesh_save_positions');
    expect(release?.request).toEqual({ positions: [{ nodeId: A, x: 1, y: 2, pinned: false }] });

    calls = [];
    await useMesh.getState().undo();
    expect(calls.find((call) => call.command === 'mesh_save_positions')?.request).toEqual({
      positions: [{ nodeId: A, x: 1, y: 2, pinned: true }],
      remove: [B],
    });
  });

  it('shows the network with what is being stored, not from before', async () => {
    let stored = 1;
    let finish: () => void = () => undefined;
    mockIPC(async (command) => {
      calls.push({ command, request: {} });
      if (command === 'mesh_graph') {
        return graph([node(A, { x: stored, y: 2 })]);
      }
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      stored = 50;
      return null;
    });
    // Asked for before the layout settled, answered after.
    const early = useMesh.getState().load();
    const save = useMesh.getState().saveLayout([{ nodeId: A, x: 50, y: 2, pinned: false }]);
    const late = useMesh.getState().load();
    await vi.waitFor(() => {
      expect(calls.some((call) => call.command === 'mesh_save_positions')).toBe(true);
    });
    expect(useMesh.getState().graph).toBeNull();
    finish();
    await Promise.all([early, save, late]);
    expect(useMesh.getState().graph?.nodes[0]?.x).toBe(50);
  });

  it('says when a step cannot be undone', async () => {
    await useMesh.getState().load();
    await useMesh.getState().disconnect('1f2e3d4c-5b6a-4978-8f9e-0d1c2b3a4f5e');
    mockIPC((command) => {
      if (command === 'mesh_graph') {
        return answer;
      }

      throw { code: 'NODE_NOT_FOUND', messageKey: 'error.nodeNotFound', details: {} };
    });
    expect(await useMesh.getState().undo()).toBe(false);
    expect(useUi.getState().notice?.tone).toBe('error');
  });

  it('keeps nothing of a library that was closed', async () => {
    useMesh.setState({ selected: [A], filter: { media: false, archived: true } });
    await useMesh.getState().load();
    await useMesh.getState().savePositions([{ nodeId: A, x: 5, y: 6, pinned: true }], []);
    useMesh.getState().setFocus({ node: A });
    useMesh.getState().reset();
    const state = useMesh.getState();
    expect(state.graph).toBeNull();
    expect(state.canUndo()).toBe(false);
    expect(state.selected).toEqual([]);
    expect(state.focus).toEqual(NO_FOCUS);
    // How the Mesh is shown is a wish of the user, not of the library.
    expect(state.filter.media).toBe(false);
  });

  it('focus changes only what stands out', () => {
    useMesh.getState().setFocus({ subnet: A });
    useMesh.getState().setFocus({ depth: 2 });
    expect(useMesh.getState().focus).toEqual({ node: null, depth: 2, subnet: A, tag: null });
    useMesh.getState().clearFocus();
    expect(useMesh.getState().focus).toEqual(NO_FOCUS);
  });
});
