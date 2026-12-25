/**
 * Draws the Mesh on a 2D canvas (ADR 0029): soft hulls of highlighted
 * subnets, thin lines, small shapes for the nodes (circle: document,
 * square: medium, ring: subnet) and labels that fade in when zoomed in.
 *
 * Fast with many nodes on a CPU without GPU: only what is in view is
 * drawn; lines and nodes of one colour go into one path and are filled or
 * stroked once; small nodes are squares (cheaper than circles); labels have
 * a budget per frame and never overlap.
 */
import type { Emphasis } from './highlight';
import type { Line, LineKind, Network } from './network';
import { toScreen, type View } from './viewport';

/** Below this radius on screen a node is drawn as a square. */
const ROUND_FROM_PX = 2.5;
/** Smallest radius of a node on screen. */
const MIN_RADIUS_PX = 1.6;
/** Labels of elements fade in between these zooms; subnets earlier. */
export const LABEL_ZOOM_FROM = 0.65;
export const LABEL_ZOOM_TO = 1.05;
const SUBNET_LABEL_ZOOM = 0.18;
/** Labels drawn at most per frame. */
const LABEL_BUDGET = 260;
const LABEL_FONT_PX = 11;
/** Arrows on references from this zoom on, and only when not too many. */
const ARROW_ZOOM = 0.9;
const ARROW_BUDGET = 2500;
const DIM_ALPHA = 0.14;
const DIM_LINE_ALPHA = 0.06;

export interface Palette {
  text: string;
  muted: string;
  accent: string;
  surface: string;
  font: string;
}

export interface Hull {
  /** Node indexes inside the hull. */
  members: readonly number[];
  color: string;
}

export interface DrawInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  view: View;
  network: Network;
  x: Float32Array;
  y: Float32Array;
  /** Fill colour of each node. */
  colors: readonly string[];
  pinned: Uint8Array;
  emphasis: Emphasis | null;
  selected: ReadonlySet<number>;
  hovered: number | null;
  selectedLine: number | null;
  /** Membership lines (element–subnet) are drawn. */
  memberships: boolean;
  /**
   * In the middle of a zoom or pan: nodes only, without lines (except
   * those of a hovered node and the selected one) and without optional
   * labels; the full frame follows when the gesture rests (as Sigma.js
   * does with `hideEdgesOnMove`).
   */
  quick: boolean;
  hulls: readonly Hull[];
  /** A connection being drawn from a node to a screen point. */
  connecting: { from: number; sx: number; sy: number } | null;
  palette: Palette;
  label: (index: number) => string;
  /** Width of a label in pixels (cached by the caller). */
  measure: (index: number, text: string) => number;
}

export interface DrawStats {
  nodes: number;
  lines: number;
  labels: number;
}

/** Colour and alpha of a kind of line. */
function lineStyle(kind: LineKind, palette: Palette): { color: string | null; alpha: number } {
  switch (kind) {
    case 'reference':
      return { color: palette.muted, alpha: 0.7 };
    case 'manual':
      return { color: palette.text, alpha: 0.75 };
    case 'similarity':
      return { color: palette.accent, alpha: 0.75 };
    case 'membership':
      // In the colour of the subnet.
      return { color: null, alpha: 0.32 };
  }
}

/** Convex hull of points (monotone chain), as a list of [x, y]. */
export function convexHull(points: readonly [number, number][]): [number, number][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) {
    return sorted;
  }
  const turnsLeft = (chain: [number, number][], p: [number, number]) => {
    const o = chain[chain.length - 2];
    const a = chain[chain.length - 1];
    return (
      o !== undefined && a !== undefined && (a[0] - o[0]) * (p[1] - o[1]) - (a[1] - o[1]) * (p[0] - o[0]) > 0
    );
  };
  const half = (list: readonly [number, number][]) => {
    const chain: [number, number][] = [];
    for (const p of list) {
      while (chain.length >= 2 && !turnsLeft(chain, p)) {
        chain.pop();
      }
      chain.push(p);
    }
    chain.pop();
    return chain;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

/** The world rectangle on screen, with a margin in pixels. */
export function visibleRect(view: View, width: number, height: number, margin: number) {
  return {
    x0: (-margin - view.x) / view.k,
    y0: (-margin - view.y) / view.k,
    x1: (width + margin - view.x) / view.k,
    y1: (height + margin - view.y) / view.k,
  };
}

function lineVisible(
  line: Line,
  x: Float32Array,
  y: Float32Array,
  rect: { x0: number; y0: number; x1: number; y1: number },
): boolean {
  const ax = x[line.source] ?? 0;
  const ay = y[line.source] ?? 0;
  const bx = x[line.target] ?? 0;
  const by = y[line.target] ?? 0;
  return !(
    (ax < rect.x0 && bx < rect.x0) ||
    (ax > rect.x1 && bx > rect.x1) ||
    (ay < rect.y0 && by < rect.y0) ||
    (ay > rect.y1 && by > rect.y1)
  );
}

/** Label fade: 0 (none) to 1 (all) by zoom. */
export function labelAlpha(k: number): number {
  return Math.min(1, Math.max(0, (k - LABEL_ZOOM_FROM) / (LABEL_ZOOM_TO - LABEL_ZOOM_FROM)));
}

/**
 * Places labels without overlap: `want` in order of importance, each a
 * rectangle; returns the indexes (into `want`) that fit, within `budget`.
 */
export function placeLabels(
  want: readonly { x: number; y: number; width: number; height: number; force: boolean }[],
  budget: number,
): number[] {
  const cell = 24;
  const taken = new Map<number, { x: number; y: number; width: number; height: number }[]>();
  const keys = (r: { x: number; y: number; width: number; height: number }) => {
    const out: number[] = [];
    for (let cx = Math.floor(r.x / cell); cx <= Math.floor((r.x + r.width) / cell); cx += 1) {
      for (let cy = Math.floor(r.y / cell); cy <= Math.floor((r.y + r.height) / cell); cy += 1) {
        out.push(cx * 100003 + cy);
      }
    }
    return out;
  };
  const placed: number[] = [];
  want.forEach((rect, i) => {
    if (placed.length >= budget && !rect.force) {
      return;
    }
    const cells = keys(rect);
    const overlaps = cells.some((key) =>
      (taken.get(key) ?? []).some(
        (other) =>
          rect.x < other.x + other.width &&
          other.x < rect.x + rect.width &&
          rect.y < other.y + other.height &&
          other.y < rect.y + rect.height,
      ),
    );
    if (overlaps && !rect.force) {
      return;
    }
    for (const key of cells) {
      const list = taken.get(key);
      if (list) {
        list.push(rect);
      } else {
        taken.set(key, [rect]);
      }
    }
    placed.push(i);
  });
  return placed;
}

export function draw(input: DrawInput): DrawStats {
  const { ctx, width, height, dpr, view, network, x, y, colors, emphasis, palette } = input;
  const { k } = view;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const rect = visibleRect(view, width, height, 40);
  const world = () => {
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * view.x, dpr * view.y);
  };
  world();
  const px = 1 / k;

  // Hulls of highlighted subnets: soft, with a rounded margin.
  for (const hull of input.hulls) {
    const points = hull.members.map((i): [number, number] => [x[i] ?? 0, y[i] ?? 0]);
    const shape = convexHull(points);
    if (shape.length === 0) {
      continue;
    }
    ctx.beginPath();
    shape.forEach(([hx, hy], i) => {
      if (i === 0) {
        ctx.moveTo(hx, hy);
      } else {
        ctx.lineTo(hx, hy);
      }
    });
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 36 * px + 24;
    ctx.globalAlpha = 0.1;
    ctx.strokeStyle = hull.color;
    ctx.fillStyle = hull.color;
    ctx.stroke();
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Lines, one path per colour: first the dimmed ones, then the rest.
  let lineCount = 0;
  const groups = new Map<string, { alpha: number; dashed: boolean; lines: number[] }>();
  const dimmed: number[] = [];
  network.lines.forEach((line, i) => {
    const hoverLine = emphasis?.hoverLines === true && emphasis.lines[i] === 1;
    if (input.quick && !hoverLine) {
      return;
    }
    if (line.kind === 'membership' && !input.memberships && !hoverLine) {
      return;
    }
    if (!lineVisible(line, x, y, rect)) {
      return;
    }
    lineCount += 1;
    if (emphasis && !emphasis.lines[i]) {
      dimmed.push(i);
      return;
    }
    const style = lineStyle(line.kind, palette);
    const color = style.color ?? colors[line.target] ?? palette.muted;
    const key = `${color}|${line.kind === 'similarity' ? 'd' : ''}|${String(style.alpha)}`;
    const group = groups.get(key);
    if (group) {
      group.lines.push(i);
    } else {
      groups.set(key, { alpha: style.alpha, dashed: line.kind === 'similarity', lines: [i] });
    }
  });
  const strokeLines = (lines: readonly number[]) => {
    ctx.beginPath();
    for (const i of lines) {
      const line = network.lines[i];
      if (line) {
        ctx.moveTo(x[line.source] ?? 0, y[line.source] ?? 0);
        ctx.lineTo(x[line.target] ?? 0, y[line.target] ?? 0);
      }
    }
    ctx.stroke();
  };
  ctx.lineCap = 'butt';
  if (dimmed.length > 0) {
    ctx.globalAlpha = DIM_LINE_ALPHA;
    ctx.strokeStyle = palette.muted;
    ctx.lineWidth = px;
    strokeLines(dimmed);
  }
  const zoomedOut = k < 0.3 ? 0.7 : 1;
  for (const [key, group] of groups) {
    ctx.strokeStyle = key.slice(0, key.indexOf('|'));
    ctx.globalAlpha = emphasis ? Math.min(1, group.alpha + 0.35) : group.alpha * zoomedOut;
    ctx.lineWidth = (emphasis?.hoverLines ? 1.6 : 1) * px;
    ctx.setLineDash(group.dashed ? [5 * px, 3 * px] : []);
    strokeLines(group.lines);
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  // Arrows on references, near the node they point to.
  if (!input.quick && k >= ARROW_ZOOM && lineCount <= ARROW_BUDGET) {
    ctx.beginPath();
    network.lines.forEach((line, i) => {
      if (!line.directed || (emphasis && !emphasis.lines[i]) || !lineVisible(line, x, y, rect)) {
        return;
      }
      const ax = x[line.source] ?? 0;
      const ay = y[line.source] ?? 0;
      const bx = x[line.target] ?? 0;
      const by = y[line.target] ?? 0;
      const length = Math.hypot(bx - ax, by - ay);
      if (length < 1) {
        return;
      }
      const ux = (bx - ax) / length;
      const uy = (by - ay) / length;
      const tip = (network.radius[line.target] ?? 5) + 1.5 * px;
      const tx = bx - ux * tip;
      const ty = by - uy * tip;
      const size = 6 * px;
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx - ux * size - uy * size * 0.5, ty - uy * size + ux * size * 0.5);
      ctx.lineTo(tx - ux * size + uy * size * 0.5, ty - uy * size - ux * size * 0.5);
      ctx.closePath();
    });
    ctx.fillStyle = palette.muted;
    ctx.fill();
  }

  // The selected line, on top and wider.
  const chosen = input.selectedLine === null ? undefined : network.lines[input.selectedLine];
  if (chosen) {
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3 * px;
    ctx.beginPath();
    ctx.moveTo(x[chosen.source] ?? 0, y[chosen.source] ?? 0);
    ctx.lineTo(x[chosen.target] ?? 0, y[chosen.target] ?? 0);
    ctx.stroke();
  }

  // Nodes: one path per colour and shape; dimmed ones first, faint.
  let nodeCount = 0;
  const shapes = new Map<string, { round: number[]; square: number[]; ring: number[] }>();
  const faint = new Map<string, { round: number[]; square: number[]; ring: number[] }>();
  const visibleNodes: number[] = [];
  for (let i = 0; i < network.nodes.length; i += 1) {
    const xi = x[i] ?? 0;
    const yi = y[i] ?? 0;
    if (xi < rect.x0 || xi > rect.x1 || yi < rect.y0 || yi > rect.y1) {
      continue;
    }
    nodeCount += 1;
    visibleNodes.push(i);
    const kind = network.nodes[i]?.kind;
    const color = colors[i] ?? palette.accent;
    const target = emphasis && !emphasis.nodes[i] ? faint : shapes;
    let group = target.get(color);
    if (!group) {
      group = { round: [], square: [], ring: [] };
      target.set(color, group);
    }
    (kind === 'subnet' ? group.ring : kind === 'media' ? group.square : group.round).push(i);
  }
  const radiusOf = (i: number) => Math.max(network.radius[i] ?? 5, MIN_RADIUS_PX * px);
  const fillShapes = (groups: typeof shapes, alpha: number) => {
    for (const [color, group] of groups) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const i of group.round) {
        const r = radiusOf(i);
        if (r * k < ROUND_FROM_PX) {
          ctx.rect((x[i] ?? 0) - r, (y[i] ?? 0) - r, 2 * r, 2 * r);
        } else {
          ctx.moveTo((x[i] ?? 0) + r, y[i] ?? 0);
          ctx.arc(x[i] ?? 0, y[i] ?? 0, r, 0, 2 * Math.PI);
        }
      }
      for (const i of group.square) {
        const r = radiusOf(i) * 0.9;
        ctx.rect((x[i] ?? 0) - r, (y[i] ?? 0) - r, 2 * r, 2 * r);
      }
      ctx.fill();
      if (group.ring.length > 0) {
        // A subnet: a tinted disc with a ring in its colour.
        ctx.beginPath();
        for (const i of group.ring) {
          const r = radiusOf(i);
          ctx.moveTo((x[i] ?? 0) + r, y[i] ?? 0);
          ctx.arc(x[i] ?? 0, y[i] ?? 0, r, 0, 2 * Math.PI);
        }
        ctx.globalAlpha = alpha * 0.3;
        ctx.fill();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(2 * px, 2.5);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  };
  fillShapes(faint, DIM_ALPHA);
  fillShapes(shapes, 1);

  // Pinned nodes carry a dot in the middle when they are large enough.
  ctx.beginPath();
  for (const i of visibleNodes) {
    if (input.pinned[i] && (network.radius[i] ?? 0) * k >= 4 && !(emphasis && !emphasis.nodes[i])) {
      const r = Math.min(2.2 * px, (network.radius[i] ?? 0) * 0.4);
      ctx.moveTo((x[i] ?? 0) + r, y[i] ?? 0);
      ctx.arc(x[i] ?? 0, y[i] ?? 0, r, 0, 2 * Math.PI);
    }
  }
  ctx.fillStyle = palette.surface;
  ctx.fill();

  // Rings: selected (text colour), hovered (accent), start of a connection.
  const ring = (i: number, color: string, gap: number, widthPx: number, dashed = false) => {
    const r = radiusOf(i) + gap * px;
    ctx.beginPath();
    ctx.arc(x[i] ?? 0, y[i] ?? 0, r, 0, 2 * Math.PI);
    ctx.strokeStyle = color;
    ctx.lineWidth = widthPx * px;
    ctx.setLineDash(dashed ? [3 * px, 3 * px] : []);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  for (const i of input.selected) {
    ring(i, palette.text, 3, 2);
  }
  if (input.hovered !== null && !input.selected.has(input.hovered)) {
    ring(input.hovered, palette.accent, 2.5, 1.5);
  }
  if (input.connecting) {
    ring(input.connecting.from, palette.accent, 4, 1.5, true);
  }

  // Labels, in screen space.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const fade = labelAlpha(k);
  const forced = new Set<number>();
  if (input.hovered !== null) {
    forced.add(input.hovered);
    for (const other of network.neighbours[input.hovered] ?? []) {
      forced.add(other);
    }
  }
  for (const i of input.selected) {
    forced.add(i);
  }
  const candidates: number[] = [...forced];
  const optional: number[] = [];
  for (const i of visibleNodes) {
    if (forced.has(i) || (emphasis && !emphasis.nodes[i])) {
      continue;
    }
    const subnet = network.nodes[i]?.kind === 'subnet';
    if (!input.quick && ((subnet && k >= SUBNET_LABEL_ZOOM) || fade > 0)) {
      optional.push(i);
    }
  }
  // Subnets first (landmarks), then bigger nodes.
  optional.sort(
    (a, b) =>
      Number(network.nodes[b]?.kind === 'subnet') - Number(network.nodes[a]?.kind === 'subnet') ||
      (network.radius[b] ?? 0) - (network.radius[a] ?? 0),
  );
  candidates.push(...optional.slice(0, LABEL_BUDGET * 3));
  ctx.font = palette.font;
  ctx.textBaseline = 'middle';
  const want = candidates.map((i) => {
    const text = input.label(i);
    const s = toScreen(view, x[i] ?? 0, y[i] ?? 0);
    const r = Math.max((network.radius[i] ?? 5) * k, MIN_RADIUS_PX);
    const w = input.measure(i, text);
    return {
      i,
      text,
      x: s.x + r + 4,
      y: s.y - LABEL_FONT_PX / 2 - 2,
      width: w + 6,
      height: LABEL_FONT_PX + 4,
      force: forced.has(i),
    };
  });
  const placed = placeLabels(want, LABEL_BUDGET);
  for (const index of placed) {
    const label = want[index];
    if (!label) {
      continue;
    }
    const subnet = network.nodes[label.i]?.kind === 'subnet';
    const alpha = label.force ? 1 : subnet ? Math.max(fade, 0.85) : fade;
    if (alpha <= 0) {
      continue;
    }
    ctx.globalAlpha = alpha;
    if (label.force) {
      ctx.fillStyle = palette.surface;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(label.x - 3, label.y, label.width, label.height);
      ctx.globalAlpha = 1;
    } else {
      // Lines behind the letters would strike them through.
      ctx.strokeStyle = palette.surface;
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeText(label.text, label.x, label.y + label.height / 2);
    }
    ctx.fillStyle = palette.text;
    ctx.fillText(label.text, label.x, label.y + label.height / 2);
  }
  ctx.globalAlpha = 1;

  if (input.connecting) {
    const s = toScreen(view, x[input.connecting.from] ?? 0, y[input.connecting.from] ?? 0);
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(input.connecting.sx, input.connecting.sy);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  return { nodes: nodeCount, lines: lineCount, labels: placed.length };
}
