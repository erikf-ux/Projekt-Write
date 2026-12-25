import { describe, expect, it } from 'vitest';
import { convexHull, draw, labelAlpha, placeLabels } from './draw';
import { emphasis, focusSet, NO_FOCUS } from './highlight';
import { around, buildNetwork, inSubnet } from './network';
import { preventPageZoom } from './pageZoom';
import { ALPHA_MIN, Simulation } from './simulation';
import { createDriver, type FromSimulation } from './simulationProtocol';
import { lineAt, nearest, NodeGrid, segmentDistance } from './spatial';
import { fakeContext, sample } from './testing';
import {
  boundsOf,
  clampZoom,
  fitView,
  MAX_ZOOM,
  MIN_ZOOM,
  pinchView,
  toScreen,
  toWorld,
  wheelFactor,
  zoomAt,
} from './viewport';

describe('network', () => {
  it('draws references, connections and memberships as lines between known nodes', () => {
    const network = buildNetwork(sample());
    expect(network.nodes.map((n) => n.id)).toEqual(['s', 's1', 'a', 'b', 'c', 'm', 'z']);
    const lines = network.lines.map((line) => [
      line.kind,
      network.nodes[line.source]?.id,
      network.nodes[line.target]?.id,
    ]);
    expect(lines).toEqual([
      ['reference', 'c', 'a'],
      ['manual', 'a', 'b'],
      ['membership', 's1', 's'],
      ['membership', 'a', 's'],
      ['membership', 'b', 's'],
      ['membership', 'b', 's1'],
      ['membership', 'm', 's1'],
    ]);
    expect(network.lines[0]?.directed).toBe(true);
    expect(network.lines[1]?.connectionId).toBe('k1');
    // The primary subnet colours an element; a subnet has none.
    expect(network.primary[network.index.get('b') ?? -1]).toBe(network.index.get('s'));
    expect(network.primary[network.index.get('s1') ?? -1]).toBe(-1);
    expect(
      new Set(network.neighbours[network.index.get('a') ?? -1]?.map((i) => network.nodes[i]?.id)),
    ).toEqual(new Set(['c', 'b', 's']));
    // Subnets are larger than elements.
    expect(network.radius[0]).toBeGreaterThan(network.radius[2] ?? 0);
  });

  it('leaves out media and archived elements on request', () => {
    const network = buildNetwork(sample(), { media: false, archived: false });
    expect(network.nodes.map((n) => n.id)).toEqual(['s', 's1', 'a', 'b', 'c']);
    expect(
      network.lines.some((line) => line.kind === 'membership' && network.nodes[line.source]?.id === 'm'),
    ).toBe(false);
  });

  it('finds what is around a node and in a subnet with the subnets below', () => {
    const network = buildNetwork(sample());
    const ids = (set: Set<number>) => new Set([...set].map((i) => network.nodes[i]?.id));
    expect(ids(around(network, network.index.get('c') ?? -1, 1))).toEqual(new Set(['c', 'a']));
    expect(ids(around(network, network.index.get('c') ?? -1, 2))).toEqual(new Set(['c', 'a', 'b', 's']));
    expect(ids(inSubnet(network, network.index.get('s') ?? -1))).toEqual(new Set(['s', 's1', 'a', 'b', 'm']));
    expect(ids(inSubnet(network, network.index.get('s1') ?? -1))).toEqual(new Set(['s1', 'b', 'm']));
  });
});

describe('highlight', () => {
  const network = buildNetwork(sample());
  const at = (id: string) => network.index.get(id) ?? -1;

  it('shows a hovered node with its neighbours and their lines and dims the rest', () => {
    const result = emphasis(network, NO_FOCUS, at('a'), []);
    expect(result?.hoverLines).toBe(true);
    const strong = network.nodes.filter((_, i) => result?.nodes[i] === 1).map((n) => n.id);
    expect(strong.sort()).toEqual(['a', 'b', 'c', 's']);
    const lines = network.lines.filter((_, i) => result?.lines[i] === 1).map((l) => l.id);
    expect(lines.sort()).toEqual(['manual:a:b', 'membership:a:s', 'reference:c:a']);
  });

  it('dims nothing without hover and focus; selected nodes are never dimmed', () => {
    expect(emphasis(network, NO_FOCUS, null, [at('z')])).toBeNull();
    const tagged = emphasis(network, { ...NO_FOCUS, tag: 't' }, null, [at('z')]);
    const strong = network.nodes.filter((_, i) => tagged?.nodes[i] === 1).map((n) => n.id);
    expect(strong.sort()).toEqual(['a', 'c', 'z']);
    // The line between two tagged elements stays; the others are dimmed.
    expect(network.lines.filter((_, i) => tagged?.lines[i] === 1).map((l) => l.id)).toEqual([
      'reference:c:a',
    ]);
  });

  it('shows what node, subnet and tag focus share', () => {
    const set = focusSet(network, { node: 'a', depth: 1, subnet: 's', tag: 't' });
    expect([...(set ?? [])].map((i) => network.nodes[i]?.id)).toEqual(['a']);
    expect(focusSet(network, { ...NO_FOCUS, node: 'gone' })?.size).toBe(0);
  });
});

/** A ring of `n` nodes on one spot, each linked to the next. */
function ring(n: number, fixed: number[] = []) {
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    x[i] = Math.cos(i) * 5;
    y[i] = Math.sin(i * 1.3) * 5;
  }
  const links = new Uint32Array(n * 2);
  for (let i = 0; i < n; i += 1) {
    links[2 * i] = i;
    links[2 * i + 1] = (i + 1) % n;
  }
  const pinned = new Uint8Array(n);
  for (const i of fixed) {
    pinned[i] = 1;
    x[i] = 500;
    y[i] = -300;
  }
  return { x, y, fixed: pinned, links, distance: new Float32Array(n).fill(40) };
}

describe('simulation', () => {
  it('spreads the nodes, keeps linked ones near and settles by itself', () => {
    const simulation = new Simulation(ring(60));
    const steps = simulation.run(1000);
    expect(simulation.settled).toBe(true);
    expect(simulation.alpha).toBeLessThan(ALPHA_MIN);
    expect(steps).toBeGreaterThan(200);
    expect(steps).toBeLessThan(400);
    // Linked nodes end near their rest length; no two nodes on one spot.
    let worst = 0;
    for (let i = 0; i < 60; i += 1) {
      const j = (i + 1) % 60;
      worst = Math.max(
        worst,
        Math.hypot(
          (simulation.x[i] ?? 0) - (simulation.x[j] ?? 0),
          (simulation.y[i] ?? 0) - (simulation.y[j] ?? 0),
        ),
      );
    }
    expect(worst).toBeLessThan(120);
    let closest = Infinity;
    for (let i = 0; i < 60; i += 1) {
      for (let j = i + 1; j < 60; j += 1) {
        closest = Math.min(
          closest,
          Math.hypot(
            (simulation.x[i] ?? 0) - (simulation.x[j] ?? 0),
            (simulation.y[i] ?? 0) - (simulation.y[j] ?? 0),
          ),
        );
      }
    }
    expect(closest).toBeGreaterThan(5);
    // Settled: a step changes nothing that matters any more.
    expect(simulation.run(10)).toBe(0);
  });

  it('leaves pinned nodes where they are and is the same for the same input', () => {
    const a = new Simulation(ring(30, [3]));
    const b = new Simulation(ring(30, [3]));
    a.run(500);
    b.run(500);
    expect([a.x[3], a.y[3]]).toEqual([500, -300]);
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
  });

  it('repels with the quadtree like the exact sum for far nodes', () => {
    // Two clusters far apart drift apart, not together.
    const n = 200;
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      x[i] = (i < n / 2 ? -100 : 100) + (i % 10);
      y[i] = Math.floor(i / 10) % 10;
    }
    const simulation = new Simulation({
      x,
      y,
      fixed: new Uint8Array(n),
      links: new Uint32Array(0),
      distance: new Float32Array(0),
    });
    const gap = () => {
      let left = 0;
      let right = 0;
      for (let i = 0; i < n; i += 1) {
        if (i < n / 2) left += simulation.x[i] ?? 0;
        else right += simulation.x[i] ?? 0;
      }
      return (right - left) / (n / 2);
    };
    const before = gap();
    for (let i = 0; i < 20; i += 1) {
      simulation.tick();
    }
    expect(gap()).toBeGreaterThan(before);
    expect(simulation.x.every((value) => Number.isFinite(value))).toBe(true);
  });

  it('a drag stops the physics: only the dragged node moves, and it stays pinned (ADR 0033)', async () => {
    const messages: FromSimulation[] = [];
    const driver = createDriver((message) => messages.push(message));
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    // A layout still settling: positions keep coming.
    driver.handle({ type: 'start', generation: 4, input: { ...ring(3000), alpha: 1 } });
    await wait(20);
    expect(messages.length).toBeGreaterThan(0);
    expect(messages.at(-1)?.settled).toBe(false);
    // The drag begins: everything stops where it is.
    driver.handle({ type: 'hold' });
    await wait(20);
    const held = messages.length;
    driver.handle({ type: 'drag', index: 2, x: 300, y: 300 });
    driver.handle({ type: 'drag', index: 2, x: 320, y: 310 });
    driver.handle({ type: 'release', index: 2, pin: true });
    await wait(60);
    // Nothing ran: no new positions, nothing warmed up by the drag.
    expect(messages).toHaveLength(held);
    // Only a later, explicit reheat runs the physics again; the pinned
    // node stays where it was dropped.
    driver.handle({ type: 'reheat', alpha: 0.05 });
    await new Promise<void>((resolve) => {
      const check = () => {
        if (messages.length > held && messages.at(-1)?.settled) {
          resolve();
        } else {
          setTimeout(check, 10);
        }
      };
      check();
    });
    expect([messages.at(-1)?.x[2], messages.at(-1)?.y[2]]).toEqual([320, 310]);
    expect(messages.every((message) => message.generation === 4)).toBe(true);
    driver.dispose();
  });

  it('lays out 15,000 nodes fast enough for a worker', () => {
    const n = 15_000;
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      const r = 12 * Math.sqrt(0.5 + i);
      const angle = i * Math.PI * (3 - Math.sqrt(5));
      x[i] = r * Math.cos(angle);
      y[i] = r * Math.sin(angle);
    }
    const links = new Uint32Array(2 * n);
    for (let i = 0; i < n; i += 1) {
      links[2 * i] = i;
      links[2 * i + 1] = (i * 7919) % n;
    }
    const simulation = new Simulation({
      x,
      y,
      fixed: new Uint8Array(n),
      links,
      distance: new Float32Array(n).fill(50),
    });
    const started = performance.now();
    for (let i = 0; i < 5; i += 1) {
      simulation.tick();
    }
    const perTick = (performance.now() - started) / 5;
    // A generous bound for CI; the measured value is in ADR 0029.
    expect(perTick).toBeLessThan(400);
  });
});

describe('hit testing', () => {
  const x = new Float32Array([0, 100, 104]);
  const y = new Float32Array([0, 0, 0]);
  const radius = new Float32Array([5, 20, 4]);
  const grid = new NodeGrid();
  grid.rebuild(x, y, radius);

  it('finds the node under a point, the nearest centre first, and can skip one', () => {
    expect(grid.nodeAt(3, 3, 0)).toBe(0);
    expect(grid.nodeAt(8, 0, 0)).toBeNull();
    expect(grid.nodeAt(8, 0, 4)).toBe(0);
    // Over the small node on top of the large one: the small one.
    expect(grid.nodeAt(104, 1, 0)).toBe(2);
    expect(grid.nodeAt(104, 1, 0, (i) => i === 2)).toBe(1);
    expect(grid.nodeAt(-500, 40, 10)).toBeNull();
  });

  it('finds a line near a point', () => {
    expect(segmentDistance(5, 3, 0, 0, 10, 0)).toBeCloseTo(3);
    expect(segmentDistance(-4, 3, 0, 0, 10, 0)).toBeCloseTo(5);
    const lines = [{ source: 0, target: 1 }];
    expect(lineAt(lines, x, y, 50, 2, 3)).toBe(0);
    expect(lineAt(lines, x, y, 50, 6, 3)).toBeNull();
    expect(lineAt(lines, x, y, 50, 2, 3, () => false)).toBeNull();
  });

  it('moves to the nearest node in the direction of the arrow', () => {
    const nodes = [
      { id: 'left', x: 0, y: 100 },
      { id: 'right', x: 300, y: 110 },
      { id: 'far-right-up', x: 280, y: -200 },
      { id: 'down', x: 20, y: 400 },
    ];
    const from = { x: 100, y: 100 };
    expect(nearest(from, 'ArrowRight', nodes)).toBe('right');
    expect(nearest(from, 'ArrowLeft', nodes)).toBe('left');
    expect(nearest(from, 'ArrowDown', nodes)).toBe('down');
    expect(nearest(from, 'ArrowUp', nodes)).toBe('far-right-up');
    expect(nearest({ x: 1000, y: 0 }, 'ArrowRight', nodes)).toBeNull();
  });
});

describe('zoom and pan', () => {
  const wheel = (deltaY: number, ctrlKey = false, deltaMode = 0) => ({
    deltaX: 0,
    deltaY,
    deltaMode,
    ctrlKey,
  });

  it('zooms around the pointer and keeps the world point under it', () => {
    const view = { x: 10, y: 20, k: 1.5 };
    const before = toWorld(view, 300, 200);
    const zoomed = zoomAt(view, 1.7, 300, 200);
    const after = toWorld(zoomed, 300, 200);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    const screen = toScreen(zoomed, after.x, after.y);
    expect(screen.x).toBeCloseTo(300);
  });

  it('stays within the zoom limits (and so stays put there)', () => {
    expect(clampZoom(100)).toBe(MAX_ZOOM);
    expect(clampZoom(0)).toBe(MIN_ZOOM);
    const top = { x: 0, y: 0, k: MAX_ZOOM };
    expect(zoomAt(top, 2, 50, 50)).toEqual(top);
  });

  it('a touchpad pinch (ctrlKey, small steps) zooms three times the fingers (ADR 0033)', () => {
    // Chromium sends a pinch as wheel events with ctrlKey and deltaY of a
    // few pixels, the scale of the gesture being exp(-deltaY / 100). Phase
    // 15 followed that exactly, which was far too little on Windows.
    expect(wheelFactor(wheel(-10, true))).toBeCloseTo(Math.exp(0.3), 5);
    expect(Math.log(wheelFactor(wheel(-10, true)))).toBeCloseTo(3 * 0.1, 5);
    // A two-finger scroll zooms too, at a fifth of a pinch (three times Phase 15).
    expect(Math.log(wheelFactor(wheel(-10)))).toBeCloseTo(0.06, 5);
    // A notch of a mouse wheel (100 px), with Ctrl too, zooms by about 22 %.
    expect(wheelFactor(wheel(-100))).toBeCloseTo(1.2214, 3);
    expect(wheelFactor(wheel(-100, true))).toBeCloseTo(1.2214, 3);
    expect(wheelFactor(wheel(10, true))).toBeLessThan(1);
    // Line mode (Firefox, some mice) counts as notches; a huge step is tamed.
    expect(wheelFactor(wheel(-3, false, 1))).toBeCloseTo(Math.exp(0.096));
    expect(wheelFactor(wheel(-100000, true))).toBeCloseTo(2);
    expect(wheelFactor(wheel(100000, true))).toBeCloseTo(0.5);
    // A sideways scroll does not zoom.
    expect(wheelFactor({ deltaX: 40, deltaY: 0, deltaMode: 0, ctrlKey: false })).toBe(1);
  });

  it('the zoom strength of the settings scales every step', () => {
    const once = Math.log(wheelFactor(wheel(-10, true)));
    expect(Math.log(wheelFactor(wheel(-10, true), 2))).toBeCloseTo(2 * once, 5);
    expect(Math.log(wheelFactor(wheel(-10, true), 0.25))).toBeCloseTo(0.25 * once, 5);
    expect(Math.log(wheelFactor(wheel(-100), 2))).toBeCloseTo(0.4, 5);
  });

  it('a two-finger pinch keeps the points under the fingers', () => {
    const start = { x: 0, y: 0, k: 1 };
    const a0 = { x: 100, y: 100 };
    const b0 = { x: 200, y: 100 };
    const a1 = { x: 50, y: 120 };
    const b1 = { x: 250, y: 120 };
    const view = pinchView(start, a0, b0, a1, b1);
    expect(view.k).toBeCloseTo(2);
    const world = toWorld(start, 150, 100);
    const now = toScreen(view, world.x, world.y);
    expect(now.x).toBeCloseTo(150);
    expect(now.y).toBeCloseTo(120);
  });

  it('fits bounds into the screen with a margin', () => {
    const bounds = boundsOf(new Float32Array([-100, 300]), new Float32Array([0, 200]));
    expect(bounds).toEqual({ x0: -100, y0: 0, x1: 300, y1: 200 });
    const view = fitView(bounds, 500, 300, 50);
    const corner = toScreen(view, 300, 200);
    expect(corner.x).toBeLessThanOrEqual(450.01);
    expect(corner.y).toBeLessThanOrEqual(250.01);
    expect(toScreen(view, 100, 100)).toEqual({ x: 250, y: 150 });
  });
});

describe('drawing', () => {
  it('places labels without overlap, forced ones always', () => {
    const rect = (x: number, force = false) => ({ x, y: 0, width: 50, height: 10, force });
    expect(placeLabels([rect(0), rect(20), rect(60), rect(30, true)], 10)).toEqual([0, 2, 3]);
    expect(placeLabels([rect(0), rect(100), rect(200)], 2)).toEqual([0, 1]);
  });

  it('fades labels in with the zoom', () => {
    expect(labelAlpha(0.3)).toBe(0);
    expect(labelAlpha(2)).toBe(1);
    expect(labelAlpha(0.85)).toBeGreaterThan(0);
  });

  it('builds the convex hull of points', () => {
    const hull = convexHull([
      [0, 0],
      [10, 0],
      [5, 5],
      [10, 10],
      [0, 10],
    ]);
    expect(hull).toHaveLength(4);
    expect(hull).not.toContainEqual([5, 5]);
  });

  it('draws only what is in view, in few paths, and labels up close', () => {
    const network = buildNetwork(sample());
    const n = network.nodes.length;
    const x = new Float32Array(n).map((_, i) => i * 30);
    const y = new Float32Array(n);
    // One node far outside the view.
    x[n - 1] = 100000;
    const { context, calls, texts } = fakeContext();
    const input = {
      ctx: context,
      width: 400,
      height: 300,
      dpr: 1,
      view: { x: 20, y: 150, k: 1.2 },
      network,
      x,
      y,
      colors: network.nodes.map(() => '#123456'),
      pinned: new Uint8Array(n),
      emphasis: null,
      selected: new Set<number>(),
      hovered: null,
      selectedLine: null,
      memberships: true,
      quick: false,
      hulls: [],
      connecting: null,
      palette: { text: '#000', muted: '#666', accent: '#00f', surface: '#fff', font: '11px sans-serif' },
      label: (i: number) => network.nodes[i]?.title ?? '',
      measure: (_: number, text: string) => text.length * 6,
    };
    const stats = draw(input);
    expect(stats.nodes).toBe(n - 1);
    expect(stats.labels).toBe(n - 1);
    expect(texts).not.toContain('z');
    // Every label has a rim in the colour of the surface: no line strikes it through.
    expect(calls.get('strokeText')).toBe(calls.get('fillText'));
    // One colour: one fill for the circles and squares (plus the subnet discs, the pin dots).
    expect(calls.get('fill') ?? 0).toBeLessThanOrEqual(4);
    // In the middle of a gesture: nodes, no lines, no optional labels.
    calls.clear();
    texts.length = 0;
    const quick = draw({ ...input, quick: true });
    expect(quick.lines).toBe(0);
    expect(quick.nodes).toBe(n - 1);
    expect(texts).toEqual([]);
    // One stroke: the rings of the subnets, no line.
    expect(calls.get('stroke') ?? 0).toBe(1);
    // Far out, no element labels; subnets keep theirs.
    texts.length = 0;
    draw({ ...input, x: x.map((value) => value * 20), view: { x: 20, y: 150, k: 0.2 } });
    expect(texts.sort()).toEqual(['s', 's1']);
  });
});

describe('page zoom', () => {
  it('cancels a pinch (Ctrl + wheel) anywhere, so the webview never zooms the page', () => {
    const stop = preventPageZoom(window);
    const pinch = new WheelEvent('wheel', { deltaY: -4, ctrlKey: true, cancelable: true, bubbles: true });
    document.body.dispatchEvent(pinch);
    expect(pinch.defaultPrevented).toBe(true);
    const scroll = new WheelEvent('wheel', { deltaY: 40, cancelable: true, bubbles: true });
    document.body.dispatchEvent(scroll);
    expect(scroll.defaultPrevented).toBe(false);
    stop();
    const later = new WheelEvent('wheel', { deltaY: -4, ctrlKey: true, cancelable: true, bubbles: true });
    document.body.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);
  });
});
