/**
 * What lies under the pointer in the Mesh (ADR 0029): a uniform grid over
 * the node positions for nodes, a distance test for lines. The grid is
 * rebuilt when the positions change; a lookup touches a few cells only.
 */

export class NodeGrid {
  private readonly cell: number;
  private readonly cells = new Map<number, number[]>();
  private x: Float32Array = new Float32Array(0);
  private y: Float32Array = new Float32Array(0);
  private radius: Float32Array = new Float32Array(0);

  constructor(cell = 40) {
    this.cell = cell;
  }

  private key(cx: number, cy: number): number {
    // Cells in a range of ±2^20 per axis; plenty for the layout.
    return (cx + 1048576) * 2097152 + (cy + 1048576);
  }

  rebuild(x: Float32Array, y: Float32Array, radius: Float32Array): void {
    this.cells.clear();
    this.x = x;
    this.y = y;
    this.radius = radius;
    for (let i = 0; i < x.length; i += 1) {
      const key = this.key(Math.floor((x[i] ?? 0) / this.cell), Math.floor((y[i] ?? 0) / this.cell));
      const list = this.cells.get(key);
      if (list) {
        list.push(i);
      } else {
        this.cells.set(key, [i]);
      }
    }
  }

  /**
   * The node whose disc (radius plus `slack`, world units) holds the
   * point; of overlapping ones the one whose centre is nearest. `skip`
   * leaves nodes out (the one being dragged).
   */
  nodeAt(wx: number, wy: number, slack: number, skip?: (index: number) => boolean): number | null {
    const reach = slack + 30;
    const cx0 = Math.floor((wx - reach) / this.cell);
    const cx1 = Math.floor((wx + reach) / this.cell);
    const cy0 = Math.floor((wy - reach) / this.cell);
    const cy1 = Math.floor((wy + reach) / this.cell);
    let best: number | null = null;
    let bestDistance = Infinity;
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cy = cy0; cy <= cy1; cy += 1) {
        for (const i of this.cells.get(this.key(cx, cy)) ?? []) {
          if (skip?.(i)) {
            continue;
          }
          const dx = (this.x[i] ?? 0) - wx;
          const dy = (this.y[i] ?? 0) - wy;
          const distance = Math.sqrt(dx * dx + dy * dy);
          const r = (this.radius[i] ?? 0) + slack;
          if (distance <= r && distance < bestDistance) {
            bestDistance = distance;
            best = i;
          }
        }
      }
    }
    return best;
  }
}

/** Distance of a point to the segment a–b. */
export function segmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** The line nearest to the point within `tolerance` (world units), or null. */
export function lineAt(
  lines: readonly { source: number; target: number }[],
  x: Float32Array,
  y: Float32Array,
  wx: number,
  wy: number,
  tolerance: number,
  visible?: (line: number) => boolean,
): number | null {
  let best: number | null = null;
  let bestDistance = tolerance;
  lines.forEach((line, i) => {
    if (visible && !visible(i)) {
      return;
    }
    const ax = x[line.source] ?? 0;
    const ay = y[line.source] ?? 0;
    const bx = x[line.target] ?? 0;
    const by = y[line.target] ?? 0;
    if (
      wx < Math.min(ax, bx) - tolerance ||
      wx > Math.max(ax, bx) + tolerance ||
      wy < Math.min(ay, by) - tolerance ||
      wy > Math.max(ay, by) + tolerance
    ) {
      return;
    }
    const distance = segmentDistance(wx, wy, ax, ay, bx, by);
    if (distance <= bestDistance) {
      bestDistance = distance;
      best = i;
    }
  });
  return best;
}

/** The nearest node in a direction (arrow keys), weighting the cross distance double. */
export type Direction = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

export function nearest(
  from: { x: number; y: number },
  direction: Direction,
  candidates: readonly { id: string; x: number; y: number }[],
): string | null {
  // First within 45 degrees of the arrow; only if none is there, anywhere
  // on that side.
  for (const cone of [true, false]) {
    let best: string | null = null;
    let bestScore = Infinity;
    for (const node of candidates) {
      const dx = node.x - from.x;
      const dy = node.y - from.y;
      const along =
        direction === 'ArrowRight'
          ? dx
          : direction === 'ArrowLeft'
            ? -dx
            : direction === 'ArrowDown'
              ? dy
              : -dy;
      const across = direction === 'ArrowRight' || direction === 'ArrowLeft' ? Math.abs(dy) : Math.abs(dx);
      if (along <= 1 || (cone && across > along)) {
        continue;
      }
      const score = along + across * 2;
      if (score < bestScore) {
        bestScore = score;
        best = node.id;
      }
    }
    if (best) {
      return best;
    }
  }
  return null;
}
