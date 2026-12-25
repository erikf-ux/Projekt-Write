/**
 * The Mesh (section 15, ADR 0029): the network, what is selected and in
 * focus, the filters, and the undo steps of the Mesh's own actions
 * (connections, pinned positions, layouts). Assigning to a subnet goes
 * through the structure and its undo (section 8).
 *
 * There are no views to switch any more: focusing a node, a subnet or a
 * tag only highlights, it never changes the zoom.
 */
import { create } from 'zustand';
import type { MessageKey } from '@/i18n';
import { call } from '@/services/ipc';
import { useUi } from '@/modules/settings/uiStore';
import type { CommandError } from '@/types/generated/CommandError';
import type { MeshConnection } from '@/types/generated/MeshConnection';
import type { MeshGraph } from '@/types/generated/MeshGraph';
import type { MeshPosition } from '@/types/generated/MeshPosition';
import { type Focus, NO_FOCUS } from './highlight';
import { ALL_NODES, type NetworkFilter } from './network';

/** Undo steps the Mesh keeps. */
const UNDO_LIMIT = 50;
/** Positions per call (Rust: `MAX_POSITIONS`). */
export const POSITIONS_PER_CALL = 5000;

interface UndoStep {
  key: MessageKey;
  /** What failed, or null. */
  run: () => Promise<CommandError | null>;
}

interface MeshStore {
  graph: MeshGraph | null;
  loading: boolean;
  error: CommandError | null;
  selected: readonly string[];
  selectedEdge: string | null;
  focus: Focus;
  filter: NetworkFilter;
  /** Lines from elements to their subnets. */
  memberships: boolean;
  undoSteps: readonly UndoStep[];
  /** Bumped when the content changed elsewhere (structure, documents). */
  generation: number;
  /** Bumped to ask the canvas for a new layout (L, Shift + L). */
  layoutRequest: number;
  /** Bumped before an undo reloads: the canvas takes the stored places. */
  restore: number;

  load: () => Promise<void>;
  select: (ids: readonly string[]) => void;
  selectEdge: (id: string | null) => void;
  setFocus: (focus: Partial<Focus>) => void;
  clearFocus: () => void;
  setFilter: (filter: Partial<NetworkFilter>) => void;
  setMemberships: (on: boolean) => void;
  connect: (a: string, b: string) => Promise<boolean>;
  disconnect: (connectionId: string) => Promise<boolean>;
  /** Positions moved by hand (pinned), with undo. */
  savePositions: (positions: readonly MeshPosition[], before: readonly MeshPosition[]) => Promise<void>;
  /** Positions of a settled layout: stored without undo and without reload. */
  saveLayout: (positions: readonly MeshPosition[]) => Promise<void>;
  /** A new layout of what is not pinned; `all` unpins every node first. */
  autoLayout: (all: boolean) => Promise<boolean>;
  undo: () => Promise<boolean>;
  canUndo: () => boolean;
  invalidate: () => void;
  /** Another library: nothing of the last one stays, above all no undo. */
  reset: () => void;
}

async function savePositionsInChunks(positions: readonly MeshPosition[], remove: readonly string[]) {
  for (let start = 0; start < Math.max(positions.length, remove.length); start += POSITIONS_PER_CALL) {
    const part = positions.slice(start, start + POSITIONS_PER_CALL);
    const drop = remove.slice(start, start + POSITIONS_PER_CALL);
    const result = await call('mesh_save_positions', {
      positions: [...part],
      ...(drop.length > 0 ? { remove: [...drop] } : {}),
    });
    if (!result.ok) {
      return result;
    }
  }
  return { ok: true as const, value: null };
}

export const useMesh = create<MeshStore>((set, get) => {
  const notifyError = (error: CommandError) => {
    useUi.getState().showNotice({ tone: 'error', key: 'mesh.failed', error });
  };

  const pushUndo = (step: UndoStep) => {
    set((state) => ({ undoSteps: [...state.undoSteps, step].slice(-UNDO_LIMIT) }));
  };

  /** What is stored now, to put back on undo. */
  const storedNow = () => {
    const before: MeshPosition[] = [];
    const unplaced: string[] = [];
    for (const node of get().graph?.nodes ?? []) {
      if (node.x !== null && node.y !== null) {
        before.push({ nodeId: node.id, x: node.x, y: node.y, pinned: node.pinned });
      } else {
        unplaced.push(node.id);
      }
    }
    return { before, unplaced };
  };

  let request = 0;
  // Saves run one after the other, and a load never answers with places
  // from before a save: the canvas would take them for places that were
  // changed elsewhere, and the nodes would jump back.
  let saves = 0;
  let saving: Promise<unknown> = Promise.resolve();
  const save = (positions: readonly MeshPosition[], remove: readonly string[]) => {
    saves += 1;
    const run = saving.then(() => savePositionsInChunks(positions, remove));
    saving = run.catch(() => undefined);
    return run;
  };
  const failure = (result: { ok: true } | { ok: false; error: CommandError }) =>
    result.ok ? null : result.error;

  return {
    graph: null,
    loading: false,
    error: null,
    selected: [],
    selectedEdge: null,
    focus: NO_FOCUS,
    filter: ALL_NODES,
    memberships: true,
    undoSteps: [],
    generation: 0,
    layoutRequest: 0,
    restore: 0,

    load: async () => {
      const mine = ++request;
      set({ loading: true });
      const read = async () => {
        await saving;
        const seen = saves;
        const answer = await call('mesh_graph', {});
        return { answer, current: seen === saves };
      };
      let { answer: result, current } = await read();
      while (!current && mine === request) {
        ({ answer: result, current } = await read());
      }
      if (mine !== request) {
        return;
      }
      if (result.ok) {
        const ids = new Set(result.value.nodes.map((node) => node.id));
        set((state) => ({
          graph: result.value,
          loading: false,
          error: null,
          selected: state.selected.filter((id) => ids.has(id)),
          selectedEdge: result.value.edges.some((edge) => edge.id === state.selectedEdge)
            ? state.selectedEdge
            : state.selectedEdge?.startsWith('membership:')
              ? state.selectedEdge
              : null,
          focus: {
            ...state.focus,
            node: state.focus.node !== null && ids.has(state.focus.node) ? state.focus.node : null,
            subnet: state.focus.subnet !== null && ids.has(state.focus.subnet) ? state.focus.subnet : null,
          },
        }));
      } else {
        set({ loading: false, error: result.error });
      }
    },

    select: (ids) => {
      set({ selected: ids, selectedEdge: null });
    },

    selectEdge: (id) => {
      set({ selectedEdge: id });
    },

    setFocus: (focus) => {
      set((state) => ({ focus: { ...state.focus, ...focus } }));
    },

    clearFocus: () => {
      set({ focus: NO_FOCUS });
    },

    setFilter: (filter) => {
      set((state) => ({ filter: { ...state.filter, ...filter } }));
    },

    setMemberships: (on) => {
      set({ memberships: on });
    },

    connect: async (a, b) => {
      const result = await call('mesh_connect', { nodeA: a, nodeB: b });
      if (!result.ok) {
        notifyError(result.error);
        return false;
      }
      const made = result.value;
      pushUndo({
        key: 'mesh.undo.connect',
        run: async () => failure(await call('mesh_disconnect', { id: made.id })),
      });
      useUi.getState().showNotice({ tone: 'info', key: 'mesh.connected' });
      await get().load();
      return true;
    },

    disconnect: async (connectionId) => {
      const result = await call('mesh_disconnect', { id: connectionId });
      if (!result.ok) {
        notifyError(result.error);
        return false;
      }
      const removed: MeshConnection = result.value;
      pushUndo({
        key: 'mesh.undo.disconnect',
        run: async () =>
          failure(
            await call('mesh_restore_connection', {
              id: removed.id,
              nodeA: removed.nodeA,
              nodeB: removed.nodeB,
              kind: removed.kind,
              ...(removed.note === null ? {} : { note: removed.note }),
            }),
          ),
      });
      set({ selectedEdge: null });
      useUi.getState().showNotice({ tone: 'info', key: 'mesh.disconnected' });
      await get().load();
      return true;
    },

    savePositions: async (positions, before) => {
      const result = await save(positions, []);
      if (!result.ok) {
        notifyError(result.error);
        return;
      }
      // Nodes without a stored position before: dropped again on undo.
      const had = new Set(before.map((position) => position.nodeId));
      const dropped = positions.map((position) => position.nodeId).filter((id) => !had.has(id));
      pushUndo({
        key: 'mesh.undo.move',
        run: async () => failure(await save(before, dropped)),
      });
      // The canvas learns what is pinned now.
      await get().load();
    },

    saveLayout: async (positions) => {
      const result = await save(positions, []);
      if (!result.ok) {
        notifyError(result.error);
      }
    },

    autoLayout: async (all) => {
      // What is pinned now, not what was drawn last.
      await get().load();
      const graph = get().graph;
      if (!graph) {
        return false;
      }
      const { before, unplaced } = storedNow();
      if (all) {
        const pinned = before.filter((position) => position.pinned);
        if (pinned.length > 0) {
          const result = await save(
            pinned.map((position) => ({ ...position, pinned: false })),
            [],
          );
          if (!result.ok) {
            notifyError(result.error);
            return false;
          }
          await get().load();
        }
      }
      pushUndo({
        key: 'mesh.undo.layout',
        run: async () => failure(await save(before, unplaced)),
      });
      set((state) => ({ layoutRequest: state.layoutRequest + 1 }));
      useUi.getState().showNotice({ tone: 'info', key: all ? 'mesh.layoutAllDone' : 'mesh.layoutDone' });
      return true;
    },

    undo: async () => {
      const step = get().undoSteps.at(-1);
      if (!step) {
        return false;
      }
      set((state) => ({ undoSteps: state.undoSteps.slice(0, -1), restore: state.restore + 1 }));
      const error = await step.run();
      if (error) {
        notifyError(error);
      } else {
        useUi.getState().showNotice({ tone: 'info', key: step.key });
      }
      await get().load();
      return error === null;
    },

    canUndo: () => get().undoSteps.length > 0,

    invalidate: () => {
      set((state) => ({ generation: state.generation + 1 }));
    },

    reset: () => {
      request += 1;
      set({
        graph: null,
        loading: false,
        error: null,
        selected: [],
        selectedEdge: null,
        focus: NO_FOCUS,
        undoSteps: [],
      });
    },
  };
});
