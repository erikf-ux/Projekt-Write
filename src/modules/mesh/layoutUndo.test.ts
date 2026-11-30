/**
 * A new layout and its undo through store and scene together, as
 * MeshPanel wires them (E2E "lays the network out anew …"): the stored
 * places must come back and stay, also after the physics settles again.
 */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MeshGraph } from '@/types/generated/MeshGraph';
import type { MeshPosition } from '@/types/generated/MeshPosition';
import { NO_FOCUS } from './highlight';
import { useMesh } from './meshStore';
import { buildNetwork, type Network } from './network';
import type { MeshRendererProps } from './renderer';
import { MeshScene } from './scene';
import { createDriver } from './simulationProtocol';
import { fakeContext, node } from './testing';

const NORD = '10000000-0000-4000-8000-000000000001';
const SUED = '10000000-0000-4000-8000-000000000002';
const OST = '10000000-0000-4000-8000-000000000003';
const KUESTE = '10000000-0000-4000-8000-000000000004';

describe('layout and undo', () => {
  afterEach(() => {
    clearMocks();
  });

  it('undo of a new layout puts the stored places back and keeps them', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fakeContext().context);
    const db = new Map<string, MeshPosition>();
    const graph = (): MeshGraph => ({
      nodes: [
        node(KUESTE, { kind: 'subnet', color: 'blue', count: 3 }),
        node(NORD, { subnetIds: [KUESTE] }),
        node(SUED, { subnetIds: [KUESTE] }),
        node(OST, { subnetIds: [KUESTE] }),
      ].map((n) => {
        const stored = db.get(n.id);
        return stored ? { ...n, x: stored.x, y: stored.y, pinned: stored.pinned } : n;
      }),
      edges: [
        { id: `manual:${NORD}:${SUED}`, source: NORD, target: SUED, kind: 'manual', connectionId: 'k' },
      ],
      hidden: 0,
    });
    mockIPC((command, args) => {
      const request = (args as { request: { positions?: MeshPosition[]; remove?: string[] } }).request;
      if (command === 'mesh_graph') {
        return graph();
      }
      if (command === 'mesh_save_positions') {
        for (const id of request.remove ?? []) {
          db.delete(id);
        }
        for (const position of request.positions ?? []) {
          db.set(position.nodeId, position);
        }
      }
      return null;
    });
    useMesh.setState({
      graph: null,
      undoSteps: [],
      selected: [],
      focus: NO_FOCUS,
      layoutRequest: 0,
      restore: 0,
    });

    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    let network: Network | null = null;
    let seen: MeshGraph | null = null;
    const current: { value: MeshRendererProps | null } = { value: null };
    const props = (): MeshRendererProps => {
      if (!current.value) {
        throw new Error('no props');
      }
      return current.value;
    };
    let scene: MeshScene | null = null;
    let layouts = 0;
    // As MeshPanel and MeshCanvas: new props on every change, then the
    // layout request (child effects before parent effects).
    const sync = () => {
      const state = useMesh.getState();
      if (!state.graph) {
        return;
      }
      if (state.graph !== seen) {
        seen = state.graph;
        network = buildNetwork(state.graph);
      }
      if (!network) {
        return;
      }
      current.value = {
        graph: state.graph,
        network,
        selected: state.selected,
        selectedEdge: state.selectedEdge,
        focus: state.focus,
        memberships: true,
        connectFrom: null,
        restore: state.restore,
        titleOf: (n) => n.title,
        onSelect: () => undefined,
        onSelectEdge: () => undefined,
        onOpen: () => undefined,
        onMoved: () => undefined,
        onSettled: (positions) => void useMesh.getState().saveLayout(positions),
        onConnect: () => undefined,
        onDropOnSubnet: () => undefined,
        onDropElement: () => undefined,
        onReady: () => undefined,
        onNodeMenu: () => undefined,
        onEdgeMenu: () => undefined,
      };
      if (!scene) {
        scene = new MeshScene(canvas, null, null, props, (on) => {
          const driver = createDriver(on);
          return { post: driver.handle, dispose: driver.dispose };
        });
        scene.resize(800, 600, 1);
      }
      scene.update();
      if (state.layoutRequest !== layouts) {
        layouts = state.layoutRequest;
        scene.relayout();
      }
    };
    const unsubscribe = useMesh.subscribe(sync);
    const place = (id: string) => db.get(id);

    // First open: laid out and stored; Nord pinned far away by hand.
    await useMesh.getState().load();
    await vi.waitFor(() => {
      expect(place(SUED)).toBeDefined();
    });
    db.set(NORD, { nodeId: NORD, x: 4321, y: 1234, pinned: true });
    const before = { ...(place(SUED) as MeshPosition) };

    await useMesh.getState().autoLayout(false);
    await vi.waitFor(
      () => {
        expect(place(SUED)?.x).not.toBe(before.x);
        expect(canvas.dataset['settled']).toBe('true');
      },
      { timeout: 5000 },
    );
    expect(place(NORD)).toMatchObject({ x: 4321, y: 1234, pinned: true });

    await useMesh.getState().undo();
    // Back, and still back once the physics has settled again.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await vi.waitFor(() => {
      expect(canvas.dataset['settled']).toBe('true');
    });
    const after = place(SUED);
    expect(Math.hypot((after?.x ?? 0) - before.x, (after?.y ?? 0) - before.y)).toBeLessThan(40);
    unsubscribe();
    (scene as MeshScene | null)?.dispose();
    canvas.remove();
  });
});
