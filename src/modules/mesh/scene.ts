/**
 * The drawn Mesh (ADR 0029): one canvas with the network, its physics in a
 * worker, zoom and pan, hover, selection, dragging, connecting, dropping
 * and the minimap. No React here: MeshCanvas.tsx creates the scene and
 * hands it the props; the scene reads the latest props for its callbacks.
 *
 * Nothing runs while nothing changes: a frame is drawn on request only
 * (a change, a position update of the physics, a gesture), and the
 * physics stops when the layout is settled.
 */
import { colorValue } from '@/modules/structure/tree';
import type { MeshPosition } from '@/types/generated/MeshPosition';
import { draw, type DrawStats, type Hull, type Palette } from './draw';
import { emphasis, type Emphasis } from './highlight';
import { inSubnet, type Network } from './network';
import type { MeshCanvasControl, MeshRendererProps } from './renderer';
import { lineAt, NodeGrid } from './spatial';
import { simulationClient, type FromSimulation, type SimulationClient } from './simulationProtocol';
import {
  between,
  boundsOf,
  centerView,
  fitView,
  inView,
  pinchView,
  toScreen,
  toWorld,
  type Touch,
  type View,
  wheelFactor,
  zoomAt,
} from './viewport';

/** Movement (px) before a press becomes a drag. */
const DRAG_FROM_PX = 4;
/** After the last step of a zoom or pan, the full frame (with lines) follows this late. */
const GESTURE_REST_MS = 150;
/** Duration of a pan to a node (none with reduced motion). */
const PAN_MS = 280;
/** Rest length of lines by kind (world units). */
const LINK_DISTANCE = { membership: 46, reference: 70, manual: 60, similarity: 60, parent: 110 };

type Press =
  | { mode: 'none' }
  | {
      mode: 'node';
      index: number;
      sx: number;
      sy: number;
      /** Ctrl (Cmd), Alt or "Verbinden": a line to another node instead of a move. */
      connect: boolean;
      shift: boolean;
      moved: boolean;
      /** The nodes that move with it: the selection if it is part of it (ADR 0033). */
      group: number[];
      /** Their world places when the press began, as x0, y0, x1, y1, … */
      starts: number[];
      /** Their places now, the same way. */
      places: number[];
    }
  | { mode: 'pane'; sx: number; sy: number; view: View; moved: boolean }
  | { mode: 'pinch'; view: View; a: Touch; b: Touch; ids: [number, number] };

function cssVar(element: Element, value: string): string {
  const match = /^var\((--[\w-]+)\)$/.exec(value.trim());
  if (!match?.[1]) {
    return value;
  }
  return getComputedStyle(element).getPropertyValue(match[1]).trim() || '#888888';
}

/** A stored place of a node as text, to see whether it changed. */
function storedKey(node: { x: number | null; y: number | null; pinned: boolean }): string {
  return node.x === null || node.y === null
    ? ''
    : `${String(node.x)},${String(node.y)},${String(node.pinned)}`;
}

/** Rounded to a tenth: what is stored. */
function tenth(value: number): number {
  return Math.round(value * 10) / 10;
}

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export class MeshScene {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly minimap: HTMLCanvasElement | null;
  private readonly ring: HTMLElement | null;
  private readonly props: () => MeshRendererProps;
  private readonly client: SimulationClient;
  private width = 0;
  private height = 0;
  private dpr = 1;
  view: View = { x: 0, y: 0, k: 1 };
  /** The user zoomed or panned: the view is never fitted on its own again. */
  private userMoved = false;
  private animation: { from: View; to: View; start: number } | null = null;
  network: Network | null = null;
  x = new Float32Array(0);
  y = new Float32Array(0);
  private pinned = new Uint8Array(0);
  /**
   * What the scene knows to be stored for each node (the last answer, plus
   * what it saved since): a stored place that differs from it was changed
   * elsewhere (undo, another window) and wins over the live one.
   */
  private stored = new Map<string, string>();
  private restore = 0;
  private restorePending = false;
  private colors: string[] = [];
  private palette: Palette = {
    text: '#000',
    muted: '#666',
    accent: '#25e',
    surface: '#fff',
    font: '11px sans-serif',
  };
  private readonly grid = new NodeGrid();
  private gridDirty = true;
  private selected = new Set<number>();
  private selectedLine: number | null = null;
  hovered: number | null = null;
  private emphasisCache: Emphasis | null = null;
  private emphasisDirty = true;
  private generation = 0;
  private alpha = 0;
  settled = true;
  private press: Press = { mode: 'none' };
  private readonly pointers = new Map<number, Touch>();
  private connectTo: { sx: number; sy: number } | null = null;
  private readonly labelWidths = new Map<number, number>();
  private frame: number | null = null;
  /**
   * Whether the canvas has a size on the screen. A hidden tab draws
   * nothing: with 10,000 nodes each frame would hold up the typing.
   */
  private shown = false;
  private lastFit = 0;
  /** The last step of a zoom or pan by the user. */
  private lastGesture = -Infinity;
  private restTimer: ReturnType<typeof setTimeout> | null = null;
  /** Time of the last full frame (ms), for the load test. */
  private fullFrameMs = 0;
  /** The last full frame and the view it was drawn in. */
  private snapshot: { image: HTMLCanvasElement; view: View; network: Network | null } | null = null;
  private minimapImage: HTMLCanvasElement | null = null;
  private minimapBounds: { x0: number; y0: number; x1: number; y1: number; scale: number } | null = null;
  private minimapStale = true;
  private lastMinimap = 0;
  stats: DrawStats = { nodes: 0, lines: 0, labels: 0 };
  private readonly cleanup: (() => void)[] = [];

  constructor(
    canvas: HTMLCanvasElement,
    minimap: HTMLCanvasElement | null,
    ring: HTMLElement | null,
    props: () => MeshRendererProps,
    client?: (onPositions: (message: FromSimulation) => void) => SimulationClient,
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.minimap = minimap;
    this.ring = ring;
    this.props = props;
    this.client = (client ?? simulationClient)((message) => {
      this.onPositions(message);
    });
    this.readPalette();
    this.listen();
  }

  dispose(): void {
    this.client.dispose();
    if (this.restTimer !== null) {
      clearTimeout(this.restTimer);
    }
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
    for (const undo of this.cleanup) {
      undo();
    }
  }

  // --- Props -----------------------------------------------------------

  update(): void {
    const props = this.props();
    if (props.restore !== this.restore) {
      // Undo: the next network takes its stored places, wherever the
      // physics has the nodes now.
      this.restore = props.restore;
      this.restorePending = true;
    }
    if (props.network !== this.network) {
      this.setNetwork(props.network);
    }
    const network = this.network;
    if (!network) {
      return;
    }
    const selected = new Set<number>();
    for (const id of props.selected) {
      const index = network.index.get(id);
      if (index !== undefined) {
        selected.add(index);
      }
    }
    this.selected = selected;
    this.selectedLine =
      props.selectedEdge === null ? null : (network.lineIndex.get(props.selectedEdge) ?? null);
    this.emphasisDirty = true;
    this.invalidate();
  }

  /** Colours of the theme; read again when the theme changes. */
  readPalette(): void {
    const root = this.canvas.isConnected ? this.canvas : document.documentElement;
    const style = getComputedStyle(root);
    const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    this.palette = {
      text: read('--pw-color-text', '#1f1f1f'),
      muted: read('--pw-color-text-muted', '#5f6368'),
      accent: read('--pw-color-accent', '#2f5fe0'),
      surface: read('--pw-color-surface', '#ffffff'),
      font: `11px ${style.fontFamily || 'sans-serif'}`,
    };
    this.colors = this.nodeColors();
    this.labelWidths.clear();
    this.minimapStale = true;
    this.invalidate();
  }

  private nodeColors(): string[] {
    const network = this.network;
    if (!network) {
      return [];
    }
    const root = this.canvas.isConnected ? this.canvas : document.documentElement;
    const cache = new Map<string, string>();
    const resolve = (token: string) => {
      let value = cache.get(token);
      if (value === undefined) {
        value = cssVar(root, colorValue(token));
        cache.set(token, value);
      }
      return value;
    };
    const grey = resolve('grey');
    const orange = resolve('orange');
    return network.nodes.map((node, i) => {
      if (node.archived) {
        return grey;
      }
      if (node.kind === 'subnet') {
        return resolve(node.color ?? 'blue');
      }
      const primary = network.primary[i] ?? -1;
      const subnet = primary >= 0 ? network.nodes[primary] : undefined;
      if (subnet) {
        return resolve(subnet.color ?? 'blue');
      }
      return node.kind === 'media' ? orange : this.palette.muted;
    });
  }

  // --- Network and physics ----------------------------------------------

  private setNetwork(network: Network): void {
    const restore = this.restorePending;
    this.restorePending = false;
    this.carryPress(network);
    const first = this.network === null;
    const live = new Map<string, [number, number]>();
    this.network?.nodes.forEach((node, i) => {
      live.set(node.id, [this.x[i] ?? 0, this.y[i] ?? 0]);
    });
    const oldLines = new Set(this.network?.lines.map((line) => line.id) ?? []);
    const count = network.nodes.length;
    const x = new Float32Array(count);
    const y = new Float32Array(count);
    const placed = new Uint8Array(count);
    const pinned = new Uint8Array(count);
    let fresh = 0;
    let moved = false;
    for (const [i, node] of network.nodes.entries()) {
      pinned[i] = node.pinned ? 1 : 0;
      const key = storedKey(node);
      const before = live.get(node.id);
      // A stored place that changed (undo, another window) wins over
      // where the physics has the node now.
      if (node.x !== null && node.y !== null && (!before || restore || this.stored.get(node.id) !== key)) {
        x[i] = node.x;
        y[i] = node.y;
        placed[i] = 1;
        moved ||= before !== undefined;
      } else if (before) {
        x[i] = before[0];
        y[i] = before[1];
        placed[i] = 1;
      } else {
        fresh += 1;
      }
    }
    this.placeFresh(network, x, y, placed);
    const sameNodes =
      !first && network.nodes.length === live.size && network.nodes.every((node) => live.has(node.id));
    const sameLines =
      network.lines.length === oldLines.size && network.lines.every((line) => oldLines.has(line.id));
    const pinsChanged = network.nodes.some(
      (node, i) =>
        (this.network?.index.get(node.id) ?? -1) >= 0 &&
        (this.pinned[this.network?.index.get(node.id) ?? 0] === 1) !== (pinned[i] === 1),
    );
    let alpha: number;
    if (first) {
      alpha = fresh === 0 ? 0 : fresh > count / 2 ? 1 : 0.5;
    } else if (!sameNodes) {
      alpha = fresh > count / 2 ? 1 : 0.4;
    } else if (!sameLines) {
      // A new connection or membership: the line appears between the nodes
      // where they are; nothing moves on its own (ADR 0033).
      alpha = 0;
    } else if (moved || pinsChanged) {
      alpha = 0.08;
    } else {
      alpha = 0;
    }
    if (!this.settled) {
      alpha = Math.max(alpha, this.alpha);
    }
    if (restore) {
      // Undo puts the places back as they were: no physics that would
      // move them again (they need not be at rest with today's pins).
      alpha = 0;
    }
    this.network = network;
    this.x = x;
    this.y = y;
    this.pinned = pinned;
    this.stored = new Map(network.nodes.map((node) => [node.id, storedKey(node)]));
    this.colors = this.nodeColors();
    this.labelWidths.clear();
    this.gridDirty = true;
    this.minimapStale = true;
    this.emphasisDirty = true;
    // The node under the pointer is found again on its next move (the
    // indexes may have changed).
    this.hovered = null;
    this.start(alpha);
    if (this.press.mode === 'node' && this.press.moved && !this.press.connect) {
      this.hold();
      this.keepDragged(this.press);
    }
    if (first && !this.userMoved) {
      this.fitAll(false);
    }
    this.invalidate();
  }

  /**
   * A drag goes on in a network that was read again meanwhile: the same
   * nodes under their new indexes, without those that are gone. The drag
   * ends if the node under the pointer is.
   */
  private carryPress(network: Network): void {
    const press = this.press;
    const old = this.network;
    if (press.mode !== 'node' || !old) {
      return;
    }
    const now = (index: number) => network.index.get(old.nodes[index]?.id ?? '');
    const index = now(press.index);
    if (index === undefined) {
      this.press = { mode: 'none' };
      this.connectTo = null;
      return;
    }
    const group: number[] = [];
    const starts: number[] = [];
    const places: number[] = [];
    press.group.forEach((before, n) => {
      const after = now(before);
      if (after !== undefined) {
        group.push(after);
        starts.push(press.starts[2 * n] ?? 0, press.starts[2 * n + 1] ?? 0);
        places.push(press.places[2 * n] ?? 0, press.places[2 * n + 1] ?? 0);
      }
    });
    this.press = { ...press, index, group, starts, places };
  }

  /** Stops the physics for a drag: only what is dragged moves (ADR 0033). */
  private hold(): void {
    this.client.post({ type: 'hold' });
    this.alpha = 0;
    this.settled = true;
    this.markSettled();
  }

  /** New nodes: beside a placed neighbour, else on a spiral around the middle. */
  private placeFresh(network: Network, x: Float32Array, y: Float32Array, placed: Uint8Array): void {
    let spiral = 0;
    let seed = 7;
    const random = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed / 4294967296;
    };
    for (let pass = 0; pass < 3; pass += 1) {
      network.nodes.forEach((_, i) => {
        if (placed[i]) {
          return;
        }
        const neighbour = (network.neighbours[i] ?? []).find((other) => placed[other] === 1);
        if (neighbour !== undefined) {
          const angle = random() * 2 * Math.PI;
          const distance = 20 + random() * 30;
          x[i] = (x[neighbour] ?? 0) + Math.cos(angle) * distance;
          y[i] = (y[neighbour] ?? 0) + Math.sin(angle) * distance;
          placed[i] = 1;
        } else if (pass === 2) {
          // d3-force's phyllotaxis: even spacing, no two in one spot.
          const radius = 12 * Math.sqrt(0.5 + spiral);
          const angle = spiral * Math.PI * (3 - Math.sqrt(5));
          x[i] = radius * Math.cos(angle);
          y[i] = radius * Math.sin(angle);
          placed[i] = 1;
          spiral += 1;
        }
      });
      // Subnets on the spiral first, so their elements gather around them.
      if (pass === 0) {
        network.nodes.forEach((node, i) => {
          if (!placed[i] && node.kind === 'subnet') {
            const radius = 40 * Math.sqrt(0.5 + spiral);
            const angle = spiral * Math.PI * (3 - Math.sqrt(5));
            x[i] = radius * Math.cos(angle);
            y[i] = radius * Math.sin(angle);
            placed[i] = 1;
            spiral += 1;
          }
        });
      }
    }
  }

  private start(alpha: number): void {
    const network = this.network;
    if (!network) {
      return;
    }
    this.generation += 1;
    const links = new Uint32Array(network.lines.length * 2);
    const distance = new Float32Array(network.lines.length);
    network.lines.forEach((line, i) => {
      links[2 * i] = line.source;
      links[2 * i + 1] = line.target;
      const parent = line.kind === 'membership' && network.nodes[line.source]?.kind === 'subnet';
      distance[i] = parent ? LINK_DISTANCE.parent : LINK_DISTANCE[line.kind];
    });
    const weight = new Float32Array(network.nodes.length);
    network.nodes.forEach((node, i) => {
      weight[i] = node.kind === 'subnet' ? 4 : 1;
    });
    this.alpha = alpha;
    this.settled = alpha === 0;
    this.markSettled();
    this.client.post({
      type: 'start',
      generation: this.generation,
      input: { x: this.x, y: this.y, fixed: this.pinned, links, distance, weight, alpha },
    });
  }

  private onPositions(message: FromSimulation): void {
    if (message.generation !== this.generation || !this.network) {
      return;
    }
    if (message.x.length !== this.network.nodes.length) {
      return;
    }
    this.x = message.x;
    this.y = message.y;
    const press = this.press;
    if (press.mode === 'node' && press.moved && !press.connect) {
      // A slice computed before the drag stopped the physics: the dragged
      // nodes stay at the pointer.
      this.keepDragged(press);
      return;
    }
    this.alpha = message.alpha;
    this.gridDirty = true;
    const now = performance.now();
    if (now - this.lastMinimap > 400 || message.settled) {
      this.minimapStale = true;
    }
    if (!this.userMoved && (message.settled || now - this.lastFit > 400)) {
      this.fitAll(false);
    }
    const wasSettled = this.settled;
    this.settled = message.settled;
    this.markSettled();
    this.invalidate();
    if (message.settled && !wasSettled && this.press.mode !== 'node') {
      this.saveSettled();
    }
  }

  private markSettled(): void {
    const value = this.settled ? 'true' : 'false';
    if (this.canvas.dataset['settled'] !== value) {
      this.canvas.dataset['settled'] = value;
    }
  }

  /** Positions that moved since they were stored, for saving. */
  changedPositions(): MeshPosition[] {
    const network = this.network;
    if (!network) {
      return [];
    }
    const changed: MeshPosition[] = [];
    network.nodes.forEach((node, i) => {
      const x = tenth(this.x[i] ?? 0);
      const y = tenth(this.y[i] ?? 0);
      const pinned = this.pinned[i] === 1;
      const known = (this.stored.get(node.id) ?? '').split(',');
      const kx = Number(known[0]);
      const ky = Number(known[1]);
      if (
        known.length < 3 ||
        Math.abs(kx - x) > 0.5 ||
        Math.abs(ky - y) > 0.5 ||
        (known[2] === 'true') !== pinned
      ) {
        changed.push({ nodeId: node.id, x, y, pinned });
      }
    });
    return changed;
  }

  /** Notes positions as saved (they will come back like this). */
  private remember(positions: readonly MeshPosition[]): void {
    for (const position of positions) {
      this.stored.set(position.nodeId, storedKey(position));
    }
  }

  private saveSettled(): void {
    const changed = this.changedPositions();
    if (changed.length > 0) {
      this.remember(changed);
      this.props().onSettled(changed);
    }
  }

  /** Lays out the nodes that are not pinned anew (L). */
  relayout(): void {
    const network = this.network;
    if (!network) {
      return;
    }
    const placed = Uint8Array.from(this.pinned);
    const x = Float32Array.from(this.x);
    const y = Float32Array.from(this.y);
    this.placeFresh(network, x, y, placed);
    this.x = x;
    this.y = y;
    this.gridDirty = true;
    this.minimapStale = true;
    this.start(1);
    this.invalidate();
  }

  // --- View ------------------------------------------------------------

  resize(width: number, height: number, dpr: number): void {
    const wasShown = this.shown;
    this.shown = width > 0 && height > 0;
    if (!this.shown) {
      // The tab is hidden: it comes back as it was left.
      return;
    }
    if (width === this.width && height === this.height && dpr === this.dpr) {
      if (!wasShown) {
        this.invalidate();
      }
      return;
    }
    const hadSize = this.width > 0 && this.height > 0;
    // Keep the middle of the view in the middle.
    if (hadSize) {
      this.view = {
        ...this.view,
        x: this.view.x + (width - this.width) / 2,
        y: this.view.y + (height - this.height) / 2,
      };
    }
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    if (!hadSize && !this.userMoved) {
      this.fitAll(false);
    }
    this.invalidate();
  }

  private setView(view: View, byUser: boolean, gesture = false): void {
    this.view = view;
    if (byUser) {
      this.userMoved = true;
      this.animation = null;
    }
    if (gesture) {
      this.lastGesture = performance.now();
    }
    this.invalidate();
  }

  private fitAll(byUser: boolean): void {
    if (this.width <= 0 || this.height <= 0) {
      return;
    }
    this.lastFit = performance.now();
    this.setView(fitView(boundsOf(this.x, this.y), this.width, this.height), byUser);
  }

  /** Pans to a view at the same zoom, smoothly unless motion is reduced. */
  private panTo(target: View): void {
    if (reducedMotion()) {
      this.view = target;
      this.animation = null;
    } else {
      this.animation = { from: this.view, to: target, start: performance.now() };
    }
    this.userMoved = true;
    this.invalidate();
  }

  control(): MeshCanvasControl {
    return {
      zoomBy: (factor) => {
        this.setView(zoomAt(this.view, factor, this.width / 2, this.height / 2), true);
      },
      fit: () => {
        this.fitAll(true);
      },
      centerOn: (id) => {
        const index = this.network?.index.get(id);
        if (index === undefined) {
          return;
        }
        const wx = this.x[index] ?? 0;
        const wy = this.y[index] ?? 0;
        if (!inView(this.view, wx, wy, this.width, this.height, 60)) {
          this.panTo(centerView(this.view, wx, wy, this.width, this.height));
        }
      },
      showNodes: (ids) => {
        const network = this.network;
        if (!network) {
          return;
        }
        let sx = 0;
        let sy = 0;
        let count = 0;
        for (const id of ids) {
          const index = network.index.get(id);
          if (index !== undefined) {
            sx += this.x[index] ?? 0;
            sy += this.y[index] ?? 0;
            count += 1;
          }
        }
        if (count > 0) {
          this.panTo(centerView(this.view, sx / count, sy / count, this.width, this.height));
        }
      },
      positions: () =>
        (this.network?.nodes ?? []).map((node, i) => ({ id: node.id, x: this.x[i] ?? 0, y: this.y[i] ?? 0 })),
      relayout: () => {
        this.relayout();
      },
    };
  }

  /** Where a node is on screen (relative to the canvas), if any. */
  screenOf(id: string): { x: number; y: number; r: number } | null {
    const index = this.network?.index.get(id);
    if (index === undefined) {
      return null;
    }
    const s = toScreen(this.view, this.x[index] ?? 0, this.y[index] ?? 0);
    return { ...s, r: Math.max((this.network?.radius[index] ?? 5) * this.view.k, 1.6) };
  }

  /** The colour a node is drawn in (its primary subnet's), if any. */
  colorOf(id: string): string | null {
    const index = this.network?.index.get(id);
    return index === undefined ? null : (this.colors[index] ?? null);
  }

  // --- Drawing ---------------------------------------------------------

  invalidate(): void {
    if (this.frame === null && typeof requestAnimationFrame === 'function') {
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        this.render();
      });
    }
  }

  private currentEmphasis(): Emphasis | null {
    const network = this.network;
    if (!network) {
      return null;
    }
    if (this.emphasisDirty) {
      this.emphasisCache = emphasis(network, this.props().focus, this.hovered, [...this.selected]);
      this.emphasisDirty = false;
    }
    return this.emphasisCache;
  }

  private hulls(): Hull[] {
    const network = this.network;
    if (!network) {
      return [];
    }
    const subnets = new Set<number>();
    const focus = this.props().focus.subnet;
    const focused = focus === null ? undefined : network.index.get(focus);
    if (focused !== undefined) {
      subnets.add(focused);
    }
    for (const i of [this.hovered, ...this.selected]) {
      if (i !== null && network.nodes[i]?.kind === 'subnet') {
        subnets.add(i);
      }
    }
    return [...subnets].map((subnet) => ({
      members: [...inSubnet(network, subnet)],
      color: this.colors[subnet] ?? this.palette.accent,
    }));
  }

  render(): void {
    const network = this.network;
    if (this.animation) {
      const t = (performance.now() - this.animation.start) / PAN_MS;
      this.view = between(this.animation.from, this.animation.to, t);
      if (t >= 1) {
        this.animation = null;
      } else {
        this.invalidate();
      }
    }
    if (!this.ctx || !network || !this.shown) {
      return;
    }
    const props = this.props();
    const sinceGesture = performance.now() - this.lastGesture;
    const quick = sinceGesture < GESTURE_REST_MS;
    if (quick && this.restTimer === null) {
      this.restTimer = setTimeout(
        () => {
          this.restTimer = null;
          this.invalidate();
        },
        GESTURE_REST_MS - sinceGesture + 5,
      );
    }
    const started = performance.now();
    if (quick && this.settled && this.paintSnapshot()) {
      this.renderMinimap();
      this.placeRing();
      this.publishFacts();
      return;
    }
    this.stats = draw({
      ctx: this.ctx,
      width: this.width,
      height: this.height,
      dpr: this.dpr,
      view: this.view,
      network,
      x: this.x,
      y: this.y,
      colors: this.colors,
      pinned: this.pinned,
      emphasis: this.currentEmphasis(),
      selected: this.selected,
      hovered: this.hovered,
      selectedLine: this.selectedLine,
      memberships: props.memberships,
      quick,
      hulls: this.hulls(),
      connecting:
        this.connectTo && this.press.mode === 'node' ? { from: this.press.index, ...this.connectTo } : null,
      palette: this.palette,
      label: (i) => {
        const node = network.nodes[i];
        const title = node ? props.titleOf(node) : '';
        return title.length > 40 ? `${title.slice(0, 39)}…` : title;
      },
      measure: (i, text) => {
        let width = this.labelWidths.get(i);
        if (width === undefined && this.ctx) {
          width = this.ctx.measureText(text).width;
          this.labelWidths.set(i, width);
        }
        return width ?? text.length * 6;
      },
    });
    if (!quick) {
      this.fullFrameMs = performance.now() - started;
      this.takeSnapshot();
    }
    this.renderMinimap();
    this.placeRing();
    this.publishFacts();
  }

  /**
   * What was drawn, for the tests and the load test: nodes and lines in
   * view, the zoom, how many nodes stand out (empty: none dimmed), the
   * hovered node and the time of the last full frame.
   */
  private publishFacts(): void {
    const strong = this.emphasisCache
      ? String(this.emphasisCache.nodes.reduce((sum, value) => sum + value, 0))
      : '';
    const facts: Record<string, string> = {
      nodes: String(this.stats.nodes),
      lines: String(this.stats.lines),
      zoom: this.view.k.toFixed(4),
      // With the zoom: where a world point is on screen (tests).
      viewX: this.view.x.toFixed(1),
      viewY: this.view.y.toFixed(1),
      strong,
      hovered: this.hovered === null ? '' : (this.network?.nodes[this.hovered]?.id ?? ''),
      full: this.fullFrameMs.toFixed(1),
    };
    const data = this.canvas.dataset;
    for (const [key, value] of Object.entries(facts)) {
      if (data[key] !== value) {
        data[key] = value;
      }
    }
  }

  /** Keeps the full frame just drawn, to move it during the next gesture. */
  private takeSnapshot(): void {
    if (typeof document === 'undefined') {
      return;
    }
    const snapshot = this.snapshot?.image ?? document.createElement('canvas');
    if (snapshot.width !== this.canvas.width || snapshot.height !== this.canvas.height) {
      snapshot.width = this.canvas.width;
      snapshot.height = this.canvas.height;
    }
    const paint = snapshot.getContext('2d');
    if (!paint) {
      this.snapshot = null;
      return;
    }
    paint.setTransform(1, 0, 0, 1, 0, 0);
    paint.clearRect(0, 0, snapshot.width, snapshot.height);
    paint.drawImage(this.canvas, 0, 0);
    this.snapshot = { image: snapshot, view: { ...this.view }, network: this.network };
  }

  /**
   * In the middle of a zoom or pan over a settled network: the last full
   * frame, moved and scaled like the view (one image copy instead of
   * 15,000 nodes); sharp again when the gesture rests. False when there
   * is no such frame.
   */
  private paintSnapshot(): boolean {
    const snapshot = this.snapshot;
    const ctx = this.ctx;
    if (
      !snapshot ||
      !ctx ||
      snapshot.network !== this.network ||
      snapshot.image.width !== this.canvas.width
    ) {
      return false;
    }
    const scale = this.view.k / snapshot.view.k;
    const dpr = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(
      snapshot.image,
      (this.view.x - snapshot.view.x * scale) * dpr,
      (this.view.y - snapshot.view.y * scale) * dpr,
      snapshot.image.width * scale,
      snapshot.image.height * scale,
    );
    return true;
  }

  /** The DOM ring over the selected node: the visible keyboard focus. */
  private placeRing(): void {
    const ring = this.ring;
    if (!ring) {
      return;
    }
    const id = this.props().selected[0];
    const spot = id ? this.screenOf(id) : null;
    if (!id || !spot || spot.x < 0 || spot.y < 0 || spot.x > this.width || spot.y > this.height) {
      if (ring.style.display !== 'none') {
        ring.style.display = 'none';
      }
      return;
    }
    const size = 2 * spot.r + 12;
    ring.style.display = 'block';
    ring.style.transform = `translate(${String(spot.x - size / 2)}px, ${String(spot.y - size / 2)}px)`;
    ring.style.width = `${String(size)}px`;
    ring.style.height = `${String(size)}px`;
    if (ring.dataset['node'] !== id) {
      ring.dataset['node'] = id;
    }
  }

  private renderMinimap(): void {
    const minimap = this.minimap;
    const network = this.network;
    if (!minimap || !network || network.nodes.length === 0) {
      return;
    }
    const context = minimap.getContext('2d');
    if (!context) {
      return;
    }
    const width = minimap.clientWidth || 160;
    const height = minimap.clientHeight || 110;
    const dpr = this.dpr;
    if (minimap.width !== Math.round(width * dpr)) {
      minimap.width = Math.round(width * dpr);
      minimap.height = Math.round(height * dpr);
      this.minimapStale = true;
    }
    if (this.minimapStale || !this.minimapImage || !this.minimapBounds) {
      this.minimapStale = false;
      this.lastMinimap = performance.now();
      const bounds = boundsOf(this.x, this.y) ?? { x0: 0, y0: 0, x1: 1, y1: 1 };
      const pad = 20;
      const scale = Math.min(
        width / Math.max(1, bounds.x1 - bounds.x0 + 2 * pad),
        height / Math.max(1, bounds.y1 - bounds.y0 + 2 * pad),
      );
      const ox = (width - (bounds.x1 - bounds.x0) * scale) / 2 - bounds.x0 * scale;
      const oy = (height - (bounds.y1 - bounds.y0) * scale) / 2 - bounds.y0 * scale;
      this.minimapBounds = { x0: ox, y0: oy, x1: 0, y1: 0, scale };
      const image = this.minimapImage ?? document.createElement('canvas');
      image.width = minimap.width;
      image.height = minimap.height;
      const paint = image.getContext('2d');
      if (paint) {
        paint.setTransform(dpr, 0, 0, dpr, 0, 0);
        paint.clearRect(0, 0, width, height);
        const byColor = new Map<string, number[]>();
        network.nodes.forEach((_, i) => {
          const color = this.colors[i] ?? this.palette.muted;
          const list = byColor.get(color);
          if (list) {
            list.push(i);
          } else {
            byColor.set(color, [i]);
          }
        });
        for (const [color, list] of byColor) {
          paint.fillStyle = color;
          paint.beginPath();
          for (const i of list) {
            paint.rect((this.x[i] ?? 0) * scale + ox - 0.75, (this.y[i] ?? 0) * scale + oy - 0.75, 1.5, 1.5);
          }
          paint.fill();
        }
      }
      this.minimapImage = image;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, minimap.width, minimap.height);
    context.drawImage(this.minimapImage, 0, 0);
    const { scale, x0: ox, y0: oy } = this.minimapBounds;
    const a = toWorld(this.view, 0, 0);
    const b = toWorld(this.view, this.width, this.height);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.strokeStyle = this.palette.text;
    context.lineWidth = 1;
    context.strokeRect(a.x * scale + ox, a.y * scale + oy, (b.x - a.x) * scale, (b.y - a.y) * scale);
  }

  // --- Pointer ---------------------------------------------------------

  private point(event: { clientX: number; clientY: number }): Touch {
    const box = this.canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  private ensureGrid(): void {
    if (this.gridDirty && this.network) {
      this.grid.rebuild(this.x, this.y, this.network.radius);
      this.gridDirty = false;
    }
  }

  /** The node under a screen point (with a few pixels to spare). */
  nodeAtScreen(sx: number, sy: number, skip?: number): number | null {
    if (!this.network) {
      return null;
    }
    this.ensureGrid();
    const world = toWorld(this.view, sx, sy);
    const slack = Math.max(3 / this.view.k, 0);
    // Tiny nodes far out: at least their drawn size counts.
    const minimum = 1.6 / this.view.k;
    return this.grid.nodeAt(
      world.x,
      world.y,
      Math.max(slack, minimum),
      skip === undefined ? undefined : (i) => i === skip,
    );
  }

  private lineAtScreen(sx: number, sy: number): number | null {
    const network = this.network;
    if (!network) {
      return null;
    }
    const world = toWorld(this.view, sx, sy);
    const memberships = this.props().memberships;
    return lineAt(network.lines, this.x, this.y, world.x, world.y, 4 / this.view.k, (i) =>
      memberships ? true : network.lines[i]?.kind !== 'membership',
    );
  }

  private setHovered(index: number | null): void {
    if (index !== this.hovered) {
      this.hovered = index;
      this.emphasisDirty = true;
      this.canvas.style.cursor = index === null ? '' : 'pointer';
      this.invalidate();
    }
  }

  private listen(): void {
    const on = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement,
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, handler, options);
      this.cleanup.push(() => {
        target.removeEventListener(type, handler, options);
      });
    };
    const canvas = this.canvas;
    // Never passive: every wheel on the Mesh is ours, also at the zoom
    // limits, so the webview does not zoom the page (ADR 0029). Heard on
    // the whole surface: a pinch over the minimap or the zoom buttons
    // zooms the network too, at the pointer (ADR 0033).
    on(
      canvas.parentElement ?? canvas,
      'wheel',
      (event) => {
        event.preventDefault();
        const p = this.point(event);
        const factor = wheelFactor(event, this.props().zoomSpeed ?? 1);
        this.setView(zoomAt(this.view, factor, p.x, p.y), true, true);
      },
      { passive: false },
    );
    on(canvas, 'pointerdown', (event) => {
      this.onPointerDown(event);
    });
    on(canvas, 'pointermove', (event) => {
      this.onPointerMove(event);
    });
    on(canvas, 'pointerup', (event) => {
      this.onPointerUp(event);
    });
    on(canvas, 'pointercancel', (event) => {
      this.pointers.delete(event.pointerId);
      this.cancelPress();
    });
    on(canvas, 'pointerleave', () => {
      if (this.press.mode === 'none') {
        this.setHovered(null);
      }
    });
    on(canvas, 'dblclick', (event) => {
      const p = this.point(event);
      const index = this.nodeAtScreen(p.x, p.y);
      const node = index === null ? undefined : this.network?.nodes[index];
      if (node) {
        event.preventDefault();
        this.props().onOpen(node);
      }
    });
    on(canvas, 'contextmenu', (event) => {
      event.preventDefault();
      const p = this.point(event);
      const index = this.nodeAtScreen(p.x, p.y);
      const node = index === null ? undefined : this.network?.nodes[index];
      const props = this.props();
      if (node) {
        props.onSelect([node.id]);
        props.onNodeMenu(node, event.clientX, event.clientY);
        return;
      }
      const lineIndex = this.lineAtScreen(p.x, p.y);
      const line = lineIndex === null ? undefined : this.network?.lines[lineIndex];
      if (line) {
        props.onSelectEdge(line.id);
        props.onEdgeMenu(line, event.clientX, event.clientY);
      }
    });
    if (this.minimap) {
      const minimap = this.minimap;
      const jump = (event: PointerEvent) => {
        const bounds = this.minimapBounds;
        if (!bounds || (event.buttons & 1) === 0) {
          return;
        }
        const box = minimap.getBoundingClientRect();
        const wx = (event.clientX - box.left - bounds.x0) / bounds.scale;
        const wy = (event.clientY - box.top - bounds.y0) / bounds.scale;
        this.setView(centerView(this.view, wx, wy, this.width, this.height), true, true);
      };
      on(minimap, 'pointerdown', (event) => {
        minimap.setPointerCapture(event.pointerId);
        jump(event);
      });
      on(minimap, 'pointermove', jump);
      on(
        minimap,
        'wheel',
        (event) => {
          event.preventDefault();
        },
        { passive: false },
      );
    }
    // The theme lives in CSS variables on the root: read them again when
    // it changes.
    if (typeof MutationObserver !== 'undefined') {
      const observer = new MutationObserver(() => {
        this.readPalette();
      });
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style', 'class', 'data-theme'],
      });
      this.cleanup.push(() => {
        observer.disconnect();
      });
    }
  }

  private cancelPress(): void {
    const press = this.press;
    if (press.mode === 'node' && press.moved && !press.connect) {
      for (const index of press.group) {
        this.client.post({ type: 'release', index, pin: this.pinned[index] === 1 });
      }
    }
    this.press = { mode: 'none' };
    this.connectTo = null;
    this.invalidate();
  }

  private onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }
    const p = this.point(event);
    this.pointers.set(event.pointerId, p);
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // A synthetic event has no active pointer to capture.
    }
    this.animation = null;
    if (this.pointers.size === 2) {
      // Two fingers: pinch, whatever the first finger had started.
      const [first, second] = [...this.pointers.entries()];
      if (first && second) {
        this.cancelPress();
        this.press = {
          mode: 'pinch',
          view: this.view,
          a: first[1],
          b: second[1],
          ids: [first[0], second[0]],
        };
      }
      return;
    }
    if (this.pointers.size > 2) {
      return;
    }
    const index = this.nodeAtScreen(p.x, p.y);
    if (index !== null) {
      const group = this.dragGroup(index);
      this.press = {
        mode: 'node',
        index,
        sx: p.x,
        sy: p.y,
        // Ctrl + drag connects (Phase 16); Cmd on macOS, Alt as before.
        connect: event.ctrlKey || event.metaKey || event.altKey || this.props().connectFrom !== null,
        shift: event.shiftKey,
        moved: false,
        group,
        starts: group.flatMap((i) => [this.x[i] ?? 0, this.y[i] ?? 0]),
        places: group.flatMap((i) => [this.x[i] ?? 0, this.y[i] ?? 0]),
      };
    } else {
      this.press = { mode: 'pane', sx: p.x, sy: p.y, view: this.view, moved: false };
    }
  }

  private onPointerMove(event: PointerEvent): void {
    const p = this.point(event);
    if (this.pointers.has(event.pointerId)) {
      this.pointers.set(event.pointerId, p);
    }
    const press = this.press;
    switch (press.mode) {
      case 'pinch': {
        const a = this.pointers.get(press.ids[0]);
        const b = this.pointers.get(press.ids[1]);
        if (a && b) {
          this.setView(pinchView(press.view, press.a, press.b, a, b), true, true);
        }
        return;
      }
      case 'pane': {
        if (!press.moved && Math.hypot(p.x - press.sx, p.y - press.sy) < DRAG_FROM_PX) {
          return;
        }
        press.moved = true;
        this.canvas.style.cursor = 'grabbing';
        this.setView(
          { k: press.view.k, x: press.view.x + p.x - press.sx, y: press.view.y + p.y - press.sy },
          true,
          true,
        );
        return;
      }
      case 'node': {
        if (!press.moved && Math.hypot(p.x - press.sx, p.y - press.sy) < DRAG_FROM_PX) {
          return;
        }
        if (press.connect) {
          press.moved = true;
          // Ctrl + drag (or connecting): a line to the pointer.
          this.connectTo = { sx: p.x, sy: p.y };
          this.setHovered(this.nodeAtScreen(p.x, p.y, press.index));
          this.invalidate();
          return;
        }
        if (!press.moved) {
          press.moved = true;
          this.hold();
        }
        this.placeGroup(press, p.x, p.y);
        this.setHovered(this.dropTarget(press, p.x, p.y));
        this.invalidate();
        return;
      }
      case 'none':
        if (event.buttons === 0) {
          this.setHovered(this.nodeAtScreen(p.x, p.y));
        }
    }
  }

  private onPointerUp(event: PointerEvent): void {
    const p = this.point(event);
    this.pointers.delete(event.pointerId);
    const press = this.press;
    const props = this.props();
    const network = this.network;
    this.press = this.pointers.size > 0 && press.mode === 'pinch' ? { mode: 'none' } : { mode: 'none' };
    this.canvas.style.cursor = this.hovered === null ? '' : 'pointer';
    if (!network) {
      return;
    }
    if (press.mode === 'pane') {
      if (!press.moved) {
        const line = this.lineAtScreen(p.x, p.y);
        const found = line === null ? undefined : network.lines[line];
        if (found) {
          props.onSelectEdge(found.id);
        } else {
          props.onSelect([]);
        }
      }
      return;
    }
    if (press.mode !== 'node') {
      return;
    }
    const node = network.nodes[press.index];
    if (!node) {
      return;
    }
    if (!press.moved) {
      // A click: select (Shift: add or remove); while connecting, the
      // other end.
      if (props.connectFrom !== null && props.connectFrom !== node.id) {
        props.onConnect(props.connectFrom, node.id);
        return;
      }
      if (press.shift) {
        props.onSelect(
          props.selected.includes(node.id)
            ? props.selected.filter((id) => id !== node.id)
            : [...props.selected, node.id],
        );
      } else {
        props.onSelect([node.id]);
      }
      return;
    }
    if (press.connect) {
      this.connectTo = null;
      const target = this.nodeAtScreen(p.x, p.y, press.index);
      const other = target === null ? undefined : network.nodes[target];
      if (other) {
        props.onConnect(node.id, other.id);
      }
      this.invalidate();
      return;
    }
    this.setHovered(this.nodeAtScreen(p.x, p.y));
    // Dropped on a subnet: the elements are assigned to it, it becomes
    // their primary subnet and its colour theirs at once (ADR 0033).
    const target = this.dropTarget(press, p.x, p.y);
    const subnet = target === null ? undefined : network.nodes[target];
    if (subnet?.kind === 'subnet' && target !== null) {
      const elements = press.group.filter((index) => network.nodes[index]?.kind !== 'subnet');
      this.besideSubnet(elements, target);
      for (const index of elements) {
        const element = network.nodes[index];
        if (element) {
          this.colors[index] = this.colors[target] ?? this.colors[index] ?? '';
          props.onDropOnSubnet(element.id, subnet.id);
        }
      }
    }
    // The moved nodes stay where they were put (pinned); nothing else moves.
    const moved: MeshPosition[] = [];
    const before: MeshPosition[] = [];
    for (const index of press.group) {
      const element = network.nodes[index];
      if (!element) {
        continue;
      }
      this.pinned[index] = 1;
      this.client.post({ type: 'release', index, pin: true });
      moved.push({
        nodeId: element.id,
        x: tenth(this.x[index] ?? 0),
        y: tenth(this.y[index] ?? 0),
        pinned: true,
      });
      if (element.x !== null && element.y !== null) {
        before.push({ nodeId: element.id, x: element.x, y: element.y, pinned: element.pinned });
      }
    }
    this.remember(moved);
    // The drag may have stopped a layout on its way: the rest stays where
    // it is, too.
    this.saveSettled();
    props.onMoved(moved, before);
    this.emphasisDirty = true;
    this.invalidate();
  }

  /**
   * The nodes a drag of `index` moves: the selection if `index` is part of
   * it, else `index` alone (ADR 0033).
   */
  private dragGroup(index: number): number[] {
    const network = this.network;
    const node = network?.nodes[index];
    if (!network || !node) {
      return [index];
    }
    const selected = this.props().selected;
    if (selected.length < 2 || !selected.includes(node.id)) {
      return [index];
    }
    const group = selected.map((id) => network.index.get(id)).filter((i): i is number => i !== undefined);
    return group.includes(index) ? group : [index];
  }

  /** The dragged nodes where the pointer has them (see `placeGroup`). */
  private keepDragged(press: Extract<Press, { mode: 'node' }>): void {
    press.group.forEach((index, n) => {
      const x = press.places[2 * n];
      const y = press.places[2 * n + 1];
      if (x !== undefined && y !== undefined) {
        this.x[index] = x;
        this.y[index] = y;
      }
    });
    this.gridDirty = true;
    this.invalidate();
  }

  /** Moves the dragged nodes with the pointer, keeping their distances. */
  private placeGroup(press: Extract<Press, { mode: 'node' }>, sx: number, sy: number): void {
    const from = toWorld(this.view, press.sx, press.sy);
    const to = toWorld(this.view, sx, sy);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    press.group.forEach((index, n) => {
      const x = (press.starts[2 * n] ?? 0) + dx;
      const y = (press.starts[2 * n + 1] ?? 0) + dy;
      this.x[index] = x;
      this.y[index] = y;
      press.places[2 * n] = x;
      press.places[2 * n + 1] = y;
      this.client.post({ type: 'drag', index, x, y });
    });
    this.gridDirty = true;
  }

  /** The subnet under the pointer that the dragged elements would join. */
  private dropTarget(press: Extract<Press, { mode: 'node' }>, sx: number, sy: number): number | null {
    const network = this.network;
    if (!network) {
      return null;
    }
    const target = this.nodeAtScreen(sx, sy, press.index);
    if (target === null || press.group.includes(target) || network.nodes[target]?.kind !== 'subnet') {
      return null;
    }
    const subnetId = network.nodes[target].id;
    // Something to do: an element whose primary subnet is another one.
    const joins = press.group.some((index) => {
      const element = network.nodes[index];
      return element !== undefined && element.kind !== 'subnet' && element.subnetIds[0] !== subnetId;
    });
    return joins ? target : null;
  }

  /** Puts elements dropped on a subnet beside it, not on top of it. */
  private besideSubnet(elements: number[], subnet: number): void {
    const cx = this.x[subnet] ?? 0;
    const cy = this.y[subnet] ?? 0;
    const distance = LINK_DISTANCE.membership;
    elements.forEach((index, n) => {
      let dx = (this.x[index] ?? 0) - cx;
      let dy = (this.y[index] ?? 0) - cy;
      let length = Math.hypot(dx, dy);
      if (length < 1) {
        // Right on top: around the subnet, one after the other.
        const angle = (n * 2 * Math.PI) / Math.max(1, elements.length) + Math.PI / 4;
        dx = Math.cos(angle);
        dy = Math.sin(angle);
        length = 1;
      }
      if (length < distance) {
        this.x[index] = cx + (dx / length) * distance;
        this.y[index] = cy + (dy / length) * distance;
        this.client.post({ type: 'drag', index, x: this.x[index], y: this.y[index] });
      }
    });
    this.gridDirty = true;
  }

  /** An element from the Explorer dropped at a client point. */
  drop(elementId: string, clientX: number, clientY: number): void {
    const p = this.point({ clientX, clientY });
    const index = this.nodeAtScreen(p.x, p.y);
    const node = index === null ? undefined : this.network?.nodes[index];
    if (node?.kind === 'subnet') {
      this.props().onDropOnSubnet(elementId, node.id);
    } else {
      this.props().onDropElement(elementId);
    }
  }
}
