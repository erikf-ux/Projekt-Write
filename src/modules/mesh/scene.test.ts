import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeshGraph } from '@/types/generated/MeshGraph';
import { fakeContext, node } from './testing';
import { NO_FOCUS } from './highlight';
import { buildNetwork } from './network';
import type { MeshRendererProps } from './renderer';
import { MeshScene } from './scene';
import {
  createDriver,
  type FromSimulation,
  type SimulationClient,
  type ToSimulation,
} from './simulationProtocol';
import { MAX_ZOOM } from './viewport';

function graph(): MeshGraph {
  return {
    nodes: [
      node('s', { kind: 'subnet', color: 'blue', count: 1, x: -200, y: 0 }),
      node('a', { subnetIds: ['s'], x: 0, y: 0 }),
      node('b', { x: 200, y: 0, pinned: true }),
    ],
    edges: [{ id: 'manual:a:b', source: 'a', target: 'b', kind: 'manual', connectionId: 'k' }],
    hidden: 0,
  };
}

function props(over: Partial<MeshRendererProps> = {}): MeshRendererProps {
  const g = over.graph ?? graph();
  return {
    graph: g,
    network: buildNetwork(g),
    selected: [],
    selectedEdge: null,
    focus: NO_FOCUS,
    memberships: true,
    connectFrom: null,
    restore: 0,
    titleOf: (n) => n.title,
    onSelect: vi.fn(),
    onSelectEdge: vi.fn(),
    onOpen: vi.fn(),
    onMoved: vi.fn(),
    onSettled: vi.fn(),
    onConnect: vi.fn(),
    onDropOnSubnet: vi.fn(),
    onDropElement: vi.fn(),
    onReady: vi.fn(),
    onNodeMenu: vi.fn(),
    onEdgeMenu: vi.fn(),
    ...over,
  };
}

function pointer(
  type: string,
  x: number,
  y: number,
  extra: {
    id?: number;
    buttons?: number;
    pointerType?: string;
    shiftKey?: boolean;
    altKey?: boolean;
    ctrlKey?: boolean;
  } = {},
): Event {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    buttons: extra.buttons ?? (type === 'pointerup' ? 0 : 1),
    shiftKey: extra.shiftKey ?? false,
    altKey: extra.altKey ?? false,
    ctrlKey: extra.ctrlKey ?? false,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, 'pointerId', { value: extra.id ?? 1 });
  Object.defineProperty(event, 'pointerType', { value: extra.pointerType ?? 'mouse' });
  return event;
}

/** A client that only records what the scene asks of the physics. */
function recording(): {
  posted: ToSimulation[];
  make: (on: (m: FromSimulation) => void) => SimulationClient;
} {
  const posted: ToSimulation[] = [];
  return {
    posted,
    make: () => ({
      post: (message) => {
        posted.push(message);
      },
      dispose: () => undefined,
    }),
  };
}

describe('scene', () => {
  let canvas: HTMLCanvasElement;
  let drawn: ReturnType<typeof fakeContext>;
  beforeEach(() => {
    canvas = document.createElement('canvas');
    document.body.append(canvas);
    drawn = fakeContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(drawn.context);
  });
  afterEach(() => {
    canvas.remove();
  });

  function make(current: { value: MeshRendererProps }, client = recording()) {
    const scene = new MeshScene(canvas, null, null, () => current.value, client.make);
    scene.resize(800, 600, 1);
    scene.update();
    return { scene, client };
  }

  it('starts settled when every node has a stored place, and fits once', () => {
    const current = { value: props() };
    const { scene, client } = make(current);
    const start = client.posted.find((message) => message.type === 'start');
    expect(start?.type === 'start' && start.input.alpha).toBe(0);
    expect(start?.type === 'start' && Array.from(start.input.fixed)).toEqual([0, 0, 1]);
    expect(scene.settled).toBe(true);
    const a = scene.screenOf('a');
    expect(a?.x).toBeCloseTo(400);
    expect(a?.y).toBeCloseTo(300);
    scene.dispose();
  });

  it('consumes every wheel event, also at the zoom limit; a pinch zooms three times the fingers around the pointer', () => {
    const current = { value: props() };
    const { scene } = make(current);
    const before = scene.view.k;
    const pinch = new WheelEvent('wheel', {
      deltaY: -20,
      ctrlKey: true,
      clientX: 400,
      clientY: 300,
      cancelable: true,
      bubbles: true,
    });
    canvas.dispatchEvent(pinch);
    expect(pinch.defaultPrevented).toBe(true);
    expect(scene.view.k).toBeCloseTo(before * Math.exp(0.6));
    // The point under the pointer stays.
    expect(scene.screenOf('a')?.x).toBeCloseTo(400);
    for (let i = 0; i < 100; i += 1) {
      canvas.dispatchEvent(
        new WheelEvent('wheel', { deltaY: -500, ctrlKey: true, cancelable: true, bubbles: true }),
      );
    }
    expect(scene.view.k).toBe(MAX_ZOOM);
    const atLimit = new WheelEvent('wheel', { deltaY: -50, ctrlKey: true, cancelable: true, bubbles: true });
    canvas.dispatchEvent(atLimit);
    expect(atLimit.defaultPrevented).toBe(true);
    scene.dispose();
  });

  it('two fingers zoom and pan the view', () => {
    const current = { value: props() };
    const { scene } = make(current);
    const k = scene.view.k;
    canvas.dispatchEvent(pointer('pointerdown', 300, 300, { id: 1, pointerType: 'touch' }));
    canvas.dispatchEvent(pointer('pointerdown', 500, 300, { id: 2, pointerType: 'touch' }));
    canvas.dispatchEvent(pointer('pointermove', 200, 300, { id: 1, pointerType: 'touch' }));
    canvas.dispatchEvent(pointer('pointermove', 600, 300, { id: 2, pointerType: 'touch' }));
    expect(scene.view.k).toBeCloseTo(k * 2);
    expect(scene.screenOf('a')?.x).toBeCloseTo(400);
    scene.dispose();
  });

  it('a click selects, Shift adds; dragging the background pans and keeps the zoom', () => {
    const current = { value: props() };
    const { scene } = make(current);
    const a = scene.screenOf('a') ?? { x: 0, y: 0 };
    canvas.dispatchEvent(pointer('pointerdown', a.x, a.y));
    canvas.dispatchEvent(pointer('pointerup', a.x, a.y));
    expect(current.value.onSelect).toHaveBeenLastCalledWith(['a']);
    current.value = { ...current.value, selected: ['b'] };
    canvas.dispatchEvent(pointer('pointerdown', a.x, a.y, { shiftKey: true }));
    canvas.dispatchEvent(pointer('pointerup', a.x, a.y, { shiftKey: true }));
    expect(current.value.onSelect).toHaveBeenLastCalledWith(['b', 'a']);
    const k = scene.view.k;
    canvas.dispatchEvent(pointer('pointerdown', 400, 100));
    canvas.dispatchEvent(pointer('pointermove', 450, 130));
    canvas.dispatchEvent(pointer('pointerup', 450, 130));
    expect(scene.view.k).toBe(k);
    expect(scene.screenOf('a')?.x).toBeCloseTo(a.x + 50);
    scene.dispose();
  });

  it('dragging a node moves and pins it, with its stored place for undo', () => {
    const current = { value: props() };
    const { scene, client } = make(current);
    const a = scene.screenOf('a') ?? { x: 0, y: 0 };
    canvas.dispatchEvent(pointer('pointerdown', a.x, a.y));
    canvas.dispatchEvent(pointer('pointermove', a.x + 30, a.y + 40));
    canvas.dispatchEvent(pointer('pointerup', a.x + 30, a.y + 40));
    // The physics stops first: only the dragged node moves (ADR 0033).
    const types = client.posted.map((message) => message.type);
    expect(types.indexOf('hold')).toBeGreaterThanOrEqual(0);
    expect(types.indexOf('hold')).toBeLessThan(types.indexOf('drag'));
    expect(types).not.toContain('reheat');
    expect(client.posted.at(-1)).toEqual({ type: 'release', index: 1, pin: true });
    // The other nodes stay where they were.
    expect(scene.x[0]).toBe(-200);
    expect(scene.x[2]).toBe(200);
    const [moved, before] = vi.mocked(current.value.onMoved).mock.calls[0] ?? [[], []];
    expect(moved[0]?.pinned).toBe(true);
    expect(moved[0]?.x).toBeGreaterThan(0);
    expect(before).toEqual([{ nodeId: 'a', x: 0, y: 0, pinned: false }]);
    expect(current.value.onSelect).not.toHaveBeenCalled();
    scene.dispose();
  });

  it('dropping an element on a subnet assigns it, takes its colour at once and puts it beside it', () => {
    const g = graph();
    g.nodes[1] = node('a', { x: 0, y: 0 });
    const current = { value: props({ graph: g }) };
    const { scene } = make(current);
    const a = scene.screenOf('a') ?? { x: 0, y: 0 };
    const s = scene.screenOf('s') ?? { x: 0, y: 0 };
    canvas.dispatchEvent(pointer('pointerdown', a.x, a.y));
    canvas.dispatchEvent(pointer('pointermove', (a.x + s.x) / 2, a.y));
    canvas.dispatchEvent(pointer('pointermove', s.x, s.y));
    canvas.dispatchEvent(pointer('pointerup', s.x, s.y));
    expect(current.value.onDropOnSubnet).toHaveBeenCalledWith('a', 's');
    // Not on top of the subnet, but beside it, and pinned there.
    const distance = Math.hypot((scene.x[1] ?? 0) - (scene.x[0] ?? 0), (scene.y[1] ?? 0) - (scene.y[0] ?? 0));
    expect(distance).toBeGreaterThanOrEqual(45);
    const [moved] = vi.mocked(current.value.onMoved).mock.calls[0] ?? [[]];
    expect(moved[0]).toMatchObject({ nodeId: 'a', pinned: true });
    // The colour of the subnet before any reload.
    expect(scene.colorOf('a')).toBe(scene.colorOf('s'));
    scene.dispose();
  });

  it('an element of another subnet dropped on a subnet moves there as its primary subnet', () => {
    const g = graph();
    g.nodes.push(node('t', { kind: 'subnet', color: 'green', count: 1, x: 0, y: 200 }));
    const current = { value: props({ graph: g }) };
    const { scene } = make(current);
    const a = scene.screenOf('a') ?? { x: 0, y: 0 };
    const t = scene.screenOf('t') ?? { x: 0, y: 0 };
    expect(scene.colorOf('a')).toBe(scene.colorOf('s'));
    canvas.dispatchEvent(pointer('pointerdown', a.x, a.y));
    canvas.dispatchEvent(pointer('pointermove', a.x, (a.y + t.y) / 2));
    canvas.dispatchEvent(pointer('pointermove', t.x, t.y));
    canvas.dispatchEvent(pointer('pointerup', t.x, t.y));
    expect(current.value.onDropOnSubnet).toHaveBeenCalledWith('a', 't');
    expect(scene.colorOf('a')).toBe(scene.colorOf('t'));
    scene.dispose();
  });

  it('dragging one of several selected nodes moves all of them alike, and nothing else', () => {
    const g = graph();
    g.nodes.push(node('c', { x: 0, y: 300 }));
    const current = { value: props({ graph: g, selected: ['a', 'c'] }) };
    const { scene } = make(current);
    const a = scene.screenOf('a') ?? { x: 0, y: 0 };
    const before = { ax: scene.x[1] ?? 0, cx: scene.x[3] ?? 0, cy: scene.y[3] ?? 0 };
    canvas.dispatchEvent(pointer('pointerdown', a.x, a.y));
    canvas.dispatchEvent(pointer('pointermove', a.x + 40, a.y + 20));
    canvas.dispatchEvent(pointer('pointerup', a.x + 40, a.y + 20));
    const dx = (scene.x[1] ?? 0) - before.ax;
    expect(dx).toBeGreaterThan(0);
    expect((scene.x[3] ?? 0) - before.cx).toBeCloseTo(dx, 5);
    expect(scene.y[3]).not.toBe(before.cy);
    expect(scene.x[0]).toBe(-200);
    expect(scene.x[2]).toBe(200);
    const [moved, undo] = vi.mocked(current.value.onMoved).mock.calls[0] ?? [[], []];
    expect(moved.map((position) => position.nodeId).sort()).toEqual(['a', 'c']);
    expect(moved.every((position) => position.pinned)).toBe(true);
    expect(undo.map((position) => position.nodeId).sort()).toEqual(['a', 'c']);
    scene.dispose();
  });

  it('a new connection appears between the nodes where they are; nothing moves', () => {
    const current = { value: props() };
    const { scene, client } = make(current);
    const g = graph();
    g.edges.push({ id: 'manual:s:b', source: 's', target: 'b', kind: 'manual', connectionId: 'm' });
    current.value = { ...current.value, graph: g, network: buildNetwork(g) };
    scene.update();
    const start = client.posted.filter((message) => message.type === 'start').at(-1);
    expect(start?.type === 'start' && start.input.alpha).toBe(0);
    scene.dispose();
  });

  it('a pinch over the minimap or the buttons zooms the network at the pointer', () => {
    const wrapper = document.createElement('div');
    document.body.append(wrapper);
    wrapper.append(canvas);
    const button = document.createElement('button');
    wrapper.append(button);
    const current = { value: props() };
    const { scene } = make(current);
    const k = scene.view.k;
    const pinch = new WheelEvent('wheel', {
      deltaY: -20,
      ctrlKey: true,
      clientX: 400,
      clientY: 300,
      cancelable: true,
      bubbles: true,
    });
    button.dispatchEvent(pinch);
    expect(pinch.defaultPrevented).toBe(true);
    expect(scene.view.k).toBeCloseTo(k * Math.exp(0.6));
    expect(scene.screenOf('a')?.x).toBeCloseTo(400);
    scene.dispose();
    wrapper.remove();
  });

  it('the zoom strength of the settings applies to the wheel', () => {
    const current = { value: props({ zoomSpeed: 2 }) };
    const { scene } = make(current);
    const k = scene.view.k;
    canvas.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -10, ctrlKey: true, cancelable: true, bubbles: true }),
    );
    expect(scene.view.k).toBeCloseTo(k * Math.exp(0.6));
    scene.dispose();
  });

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Alt', { altKey: true }],
  ] as const)('%s + drag from a node to another connects them; neither moves', (_, keys) => {
    const current = { value: props() };
    const { scene, client } = make(current);
    const a = scene.screenOf('a') ?? { x: 0, y: 0 };
    const b = scene.screenOf('b') ?? { x: 0, y: 0 };
    canvas.dispatchEvent(pointer('pointerdown', a.x, a.y, keys));
    canvas.dispatchEvent(pointer('pointermove', (a.x + b.x) / 2, a.y + 30, keys));
    canvas.dispatchEvent(pointer('pointermove', b.x, b.y, keys));
    canvas.dispatchEvent(pointer('pointerup', b.x, b.y, keys));
    expect(current.value.onConnect).toHaveBeenCalledWith('a', 'b');
    expect(current.value.onMoved).not.toHaveBeenCalled();
    expect(client.posted.map((message) => message.type)).not.toContain('drag');
    expect([scene.x[1], scene.x[2]]).toEqual([0, 200]);
    scene.dispose();
  });

  it('moves the last full frame during a gesture and draws in full when it rests', async () => {
    const current = { value: props() };
    const { scene } = make(current);
    scene.render();
    const full = drawn.calls.get('fill') ?? 0;
    expect(full).toBeGreaterThan(0);
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -50, cancelable: true, bubbles: true }));
    drawn.calls.clear();
    scene.render();
    // One image instead of the nodes.
    expect(drawn.calls.get('drawImage')).toBe(1);
    expect(drawn.calls.get('fill') ?? 0).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 200));
    drawn.calls.clear();
    scene.render();
    expect(drawn.calls.get('fill') ?? 0).toBeGreaterThan(0);
    expect(Number(canvas.dataset['full'])).toBeGreaterThanOrEqual(0);
    scene.dispose();
  });

  it('hovering a node marks it; leaving clears it', () => {
    const current = { value: props() };
    const { scene } = make(current);
    const a = scene.screenOf('a') ?? { x: 0, y: 0 };
    canvas.dispatchEvent(pointer('pointermove', a.x + 1, a.y, { buttons: 0 }));
    expect(scene.hovered).toBe(1);
    canvas.dispatchEvent(pointer('pointermove', 5, 5, { buttons: 0 }));
    expect(scene.hovered).toBeNull();
    scene.dispose();
  });

  it('keeps live places on a reload but takes a stored place that changed (undo)', () => {
    const current = { value: props() };
    const { scene } = make(current);
    // The physics moved a.
    scene.x[1] = 55;
    const again = graph();
    current.value = { ...current.value, graph: again, network: buildNetwork(again) };
    scene.update();
    expect(scene.x[1]).toBe(55);
    // b's stored place changed elsewhere.
    const undone = graph();
    undone.nodes[2] = node('b', { x: 900, y: 10, pinned: true });
    current.value = { ...current.value, graph: undone, network: buildNetwork(undone) };
    scene.update();
    expect([scene.x[1], scene.x[2]]).toEqual([55, 900]);
    // Undo: every stored place wins, even one that did not change.
    scene.x[1] = 77;
    current.value = { ...current.value, restore: 1 };
    scene.update();
    const restored = graph();
    current.value = { ...current.value, graph: restored, network: buildNetwork(restored) };
    scene.update();
    expect(scene.x[1]).toBe(0);
    scene.dispose();
  });

  it('shows the same part again after its tab was hidden (no size)', () => {
    const current = { value: props() };
    const { scene } = make(current);
    canvas.dispatchEvent(pointer('pointerdown', 10, 10));
    canvas.dispatchEvent(pointer('pointermove', 60, 40));
    canvas.dispatchEvent(pointer('pointerup', 60, 40));
    const before = scene.screenOf('a');
    scene.resize(0, 0, 1);
    scene.resize(800, 600, 1);
    expect(scene.screenOf('a')).toEqual(before);
    // A window that got wider meanwhile keeps the middle in the middle.
    scene.resize(0, 0, 1);
    scene.resize(1000, 600, 1);
    expect(scene.screenOf('a')?.x).toBeCloseTo((before?.x ?? 0) + 100);
    scene.dispose();
  });

  it('draws nothing while its tab is hidden, and once when it comes back', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    const current = { value: props() };
    const { scene } = make(current);
    vi.runAllTimers();
    drawn.calls.clear();
    scene.resize(0, 0, 1);
    // Another text is written: the physics and the lists go on.
    scene.update();
    scene.invalidate();
    vi.runAllTimers();
    expect([...drawn.calls.keys()]).toEqual([]);
    // The same size as before: what changed meanwhile has to be drawn.
    scene.resize(800, 600, 1);
    vi.runAllTimers();
    expect(drawn.calls.get('clearRect')).toBeGreaterThan(0);
    scene.dispose();
    vi.useRealTimers();
  });

  it('goes on dragging the same node when the network is read again meanwhile', () => {
    const current = { value: props() };
    const { scene } = make(current);
    const a = scene.screenOf('a') ?? { x: 0, y: 0 };
    canvas.dispatchEvent(pointer('pointerdown', a.x, a.y));
    canvas.dispatchEvent(pointer('pointermove', a.x + 30, a.y));
    // A document was deleted elsewhere: every index after it is another one.
    const less = graph();
    less.nodes.splice(0, 1);
    current.value = { ...current.value, graph: less, network: buildNetwork(less) };
    scene.update();
    const b = scene.screenOf('b');
    canvas.dispatchEvent(pointer('pointermove', a.x + 40, a.y));
    canvas.dispatchEvent(pointer('pointerup', a.x + 40, a.y));
    const [moved] = vi.mocked(current.value.onMoved).mock.calls[0] ?? [[]];
    expect(moved.map((position) => position.nodeId)).toEqual(['a']);
    expect(scene.screenOf('a')?.x).toBeCloseTo(a.x + 40);
    expect(scene.screenOf('b')).toEqual(b);
    // The dragged node itself is gone: the drag ends without a trace.
    canvas.dispatchEvent(pointer('pointerdown', a.x + 40, a.y));
    canvas.dispatchEvent(pointer('pointermove', a.x + 60, a.y));
    const gone = graph();
    gone.nodes.splice(1, 1);
    current.value = { ...current.value, graph: gone, network: buildNetwork(gone) };
    scene.update();
    canvas.dispatchEvent(pointer('pointermove', a.x + 90, a.y));
    canvas.dispatchEvent(pointer('pointerup', a.x + 90, a.y));
    expect(current.value.onMoved).toHaveBeenCalledTimes(1);
    scene.dispose();
  });

  it('stores the rest of a layout that a drag interrupted', () => {
    const g = graph();
    g.nodes.push(node('new'));
    const current = { value: props({ graph: g }) };
    const { scene } = make(current);
    expect(scene.settled).toBe(false);
    const a = scene.screenOf('a') ?? { x: 0, y: 0 };
    canvas.dispatchEvent(pointer('pointerdown', a.x, a.y));
    canvas.dispatchEvent(pointer('pointermove', a.x + 30, a.y));
    canvas.dispatchEvent(pointer('pointerup', a.x + 30, a.y));
    const settled = vi.mocked(current.value.onSettled).mock.calls.flatMap(([positions]) => positions);
    expect(settled.map((position) => position.nodeId)).toEqual(['new']);
    expect(scene.changedPositions()).toEqual([]);
    scene.dispose();
  });

  it('reports the settled layout once, then only what moved again', async () => {
    const g: MeshGraph = {
      nodes: [node('a'), node('b'), node('c', { x: 5, y: 5, pinned: true })],
      edges: [],
      hidden: 0,
    };
    const current = { value: props({ graph: g }) };
    const scene = new MeshScene(
      canvas,
      null,
      null,
      () => current.value,
      (on) => {
        const driver = createDriver(on);
        return { post: driver.handle, dispose: driver.dispose };
      },
    );
    scene.resize(800, 600, 1);
    scene.update();
    await vi.waitFor(
      () => {
        expect(current.value.onSettled).toHaveBeenCalledTimes(1);
      },
      { timeout: 5000 },
    );
    const saved = vi.mocked(current.value.onSettled).mock.calls[0]?.[0] ?? [];
    // The pinned node stays where it is stored and is not sent again.
    expect(saved.map((position) => position.nodeId).sort()).toEqual(['a', 'b']);
    expect(scene.changedPositions()).toEqual([]);
    expect(canvas.dataset['settled']).toBe('true');
    scene.dispose();
  });
});
