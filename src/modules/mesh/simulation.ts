/**
 * The physics of the Mesh (ADR 0029): a force-directed layout after the
 * model of d3-force, written for typed arrays so that it runs in a web
 * worker on 15,000 nodes. Nodes repel each other (Barnes–Hut quadtree,
 * θ = 0.9), lines pull their ends together like springs, and a weak pull
 * to the centre keeps unconnected nodes near. `alpha` cools down with
 * every step; below `ALPHA_MIN` the layout is settled and nothing runs any
 * more. Pinned nodes stay where they are.
 *
 * No DOM, no timers: the worker (simulationWorker.ts) drives it, tests call
 * `tick` directly.
 */

export const ALPHA_MIN = 0.001;
/** About 300 steps from alpha 1 to ALPHA_MIN (as d3-force). */
export const ALPHA_DECAY = 1 - Math.pow(ALPHA_MIN, 1 / 300);
/** Share of the velocity kept per step. */
const VELOCITY_KEEP = 0.6;
const THETA2 = 0.81;
/** Repulsion of a node (negative: apart). */
const CHARGE = -45;
/** Repulsion reaches this far (world units); beyond it nodes ignore each other (and the quadtree is not walked). */
const DISTANCE_MAX2 = 600 * 600;
const DISTANCE_MIN2 = 1;
const GRAVITY = 0.012;
/** Points a leaf of the quadtree holds at most (summed exactly). */
const LEAF_SIZE = 6;

export interface SimulationInput {
  x: Float32Array;
  y: Float32Array;
  /** 1 for a pinned node. */
  fixed: Uint8Array;
  /** Pairs of node indexes. */
  links: Uint32Array;
  /** Rest length of each link. */
  distance: Float32Array;
  /** Repulsion scale of each node (1 for an element; more for a subnet). */
  weight?: Float32Array;
  alpha?: number;
}

/** A small deterministic random source (layouts repeat for the same input). */
function lcg(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export class Simulation {
  readonly n: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly fixed: Uint8Array;
  alpha: number;
  alphaTarget = 0;
  private readonly links: Uint32Array;
  private readonly distance: Float32Array;
  private readonly strength: Float32Array;
  private readonly bias: Float32Array;
  private readonly charge: Float32Array;
  private readonly random = lcg(0x5eed);
  // Quadtree in flat arrays: per cell its square, four children (-1:
  // none), the summed charge with its centre, and the range of its points
  // in `order` for a leaf.
  private order: Uint32Array;
  private cellX = new Float32Array(0);
  private cellY = new Float32Array(0);
  private cellSize = new Float32Array(0);
  private cellChild = new Int32Array(0);
  private cellCharge = new Float32Array(0);
  private cellCx = new Float32Array(0);
  private cellCy = new Float32Array(0);
  private cellStart = new Uint32Array(0);
  private cellEnd = new Uint32Array(0);
  private cellLeaf = new Uint32Array(0);
  private cells = 0;
  private stack = new Int32Array(256);

  constructor(input: SimulationInput) {
    this.n = input.x.length;
    this.x = Float32Array.from(input.x);
    this.y = Float32Array.from(input.y);
    this.vx = new Float32Array(this.n);
    this.vy = new Float32Array(this.n);
    this.fixed = Uint8Array.from(input.fixed);
    this.alpha = input.alpha ?? 1;
    this.links = input.links;
    this.distance = input.distance;
    this.order = new Uint32Array(this.n);
    this.charge = new Float32Array(this.n);
    for (let i = 0; i < this.n; i += 1) {
      this.charge[i] = CHARGE * (input.weight?.[i] ?? 1);
    }
    // d3-force: a link is weaker the more links its ends have, and moves
    // the end with fewer links more.
    const count = new Uint32Array(this.n);
    const linkCount = this.links.length / 2;
    for (let l = 0; l < linkCount; l += 1) {
      count[this.links[2 * l] ?? 0] = (count[this.links[2 * l] ?? 0] ?? 0) + 1;
      count[this.links[2 * l + 1] ?? 0] = (count[this.links[2 * l + 1] ?? 0] ?? 0) + 1;
    }
    this.strength = new Float32Array(linkCount);
    this.bias = new Float32Array(linkCount);
    for (let l = 0; l < linkCount; l += 1) {
      const a = count[this.links[2 * l] ?? 0] ?? 1;
      const b = count[this.links[2 * l + 1] ?? 0] ?? 1;
      this.strength[l] = 1 / Math.max(1, Math.min(a, b));
      this.bias[l] = a / (a + b);
    }
  }

  /** Settled: cold and not held warm by a drag. */
  get settled(): boolean {
    return this.alpha < ALPHA_MIN && this.alphaTarget === 0;
  }

  /** Puts a node somewhere (a drag); `pin` keeps it there. */
  place(index: number, x: number, y: number, pin: boolean): void {
    if (index < 0 || index >= this.n) {
      return;
    }
    this.x[index] = x;
    this.y[index] = y;
    this.vx[index] = 0;
    this.vy[index] = 0;
    this.fixed[index] = pin ? 1 : 0;
  }

  setFixed(index: number, fixed: boolean): void {
    if (index >= 0 && index < this.n) {
      this.fixed[index] = fixed ? 1 : 0;
    }
  }

  reheat(alpha: number): void {
    this.alpha = Math.max(this.alpha, alpha);
  }

  /** One step. */
  tick(): void {
    this.alpha += (this.alphaTarget - this.alpha) * ALPHA_DECAY;
    const alpha = this.alpha;
    this.applyLinks(alpha);
    this.applyCharge(alpha);
    const { x, y, vx, vy, fixed } = this;
    for (let i = 0; i < this.n; i += 1) {
      if (fixed[i]) {
        vx[i] = 0;
        vy[i] = 0;
        continue;
      }
      const xi = x[i] ?? 0;
      const yi = y[i] ?? 0;
      let vxi = ((vx[i] ?? 0) - xi * GRAVITY * alpha) * VELOCITY_KEEP;
      let vyi = ((vy[i] ?? 0) - yi * GRAVITY * alpha) * VELOCITY_KEEP;
      // A runaway step (coincident points) is capped.
      if (!Number.isFinite(vxi) || !Number.isFinite(vyi)) {
        vxi = 0;
        vyi = 0;
      }
      vx[i] = vxi;
      vy[i] = vyi;
      x[i] = xi + vxi;
      y[i] = yi + vyi;
    }
  }

  /** Steps until settled or `max` steps are done; returns the steps run. */
  run(max: number): number {
    let steps = 0;
    while (!this.settled && steps < max) {
      this.tick();
      steps += 1;
    }
    return steps;
  }

  private jiggle(): number {
    return (this.random() - 0.5) * 1e-3;
  }

  private applyLinks(alpha: number): void {
    const { links, distance, strength, bias, x, y, vx, vy } = this;
    const count = strength.length;
    for (let l = 0; l < count; l += 1) {
      const s = links[2 * l] ?? 0;
      const t = links[2 * l + 1] ?? 0;
      let dx = (x[t] ?? 0) + (vx[t] ?? 0) - (x[s] ?? 0) - (vx[s] ?? 0);
      let dy = (y[t] ?? 0) + (vy[t] ?? 0) - (y[s] ?? 0) - (vy[s] ?? 0);
      if (dx === 0) {
        dx = this.jiggle();
      }
      if (dy === 0) {
        dy = this.jiggle();
      }
      let length = Math.sqrt(dx * dx + dy * dy);
      length = ((length - (distance[l] ?? 30)) / length) * alpha * (strength[l] ?? 1);
      dx *= length;
      dy *= length;
      const b = bias[l] ?? 0.5;
      vx[t] = (vx[t] ?? 0) - dx * b;
      vy[t] = (vy[t] ?? 0) - dy * b;
      vx[s] = (vx[s] ?? 0) + dx * (1 - b);
      vy[s] = (vy[s] ?? 0) + dy * (1 - b);
    }
  }

  private ensureCells(capacity: number): void {
    if (this.cellX.length >= capacity) {
      return;
    }
    const size = Math.max(capacity, this.cellX.length * 2, 64);
    const grow = <T extends Float32Array | Int32Array | Uint32Array>(old: T, make: (n: number) => T) => {
      const next = make(size);
      next.set(old);
      return next;
    };
    this.cellX = grow(this.cellX, (n) => new Float32Array(n));
    this.cellY = grow(this.cellY, (n) => new Float32Array(n));
    this.cellSize = grow(this.cellSize, (n) => new Float32Array(n));
    this.cellCharge = grow(this.cellCharge, (n) => new Float32Array(n));
    this.cellCx = grow(this.cellCx, (n) => new Float32Array(n));
    this.cellCy = grow(this.cellCy, (n) => new Float32Array(n));
    this.cellStart = grow(this.cellStart, (n) => new Uint32Array(n));
    this.cellEnd = grow(this.cellEnd, (n) => new Uint32Array(n));
    this.cellLeaf = grow(this.cellLeaf, (n) => new Uint32Array(n));
    const child = new Int32Array(size * 4);
    child.set(this.cellChild);
    this.cellChild = child;
  }

  /** Builds the quadtree over all nodes (positions of this step). */
  private buildTree(): void {
    const { n, x, y, order } = this;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < n; i += 1) {
      order[i] = i;
      const xi = x[i] ?? 0;
      const yi = y[i] ?? 0;
      if (xi < x0) x0 = xi;
      if (yi < y0) y0 = yi;
      if (xi > x1) x1 = xi;
      if (yi > y1) y1 = yi;
    }
    const size = Math.max(x1 - x0, y1 - y0, 1) * 1.0001;
    this.cells = 0;
    this.ensureCells(Math.max(64, n));
    this.subdivide(0, n, x0, y0, size, 0);
  }

  /** Moves the points with `values[i] < split` to the front of the range; returns the split. */
  private partition(start: number, end: number, values: Float32Array, split: number): number {
    const order = this.order;
    let i = start;
    let j = end - 1;
    while (i <= j) {
      const a = order[i] ?? 0;
      if ((values[a] ?? 0) < split) {
        i += 1;
      } else {
        order[i] = order[j] ?? 0;
        order[j] = a;
        j -= 1;
      }
    }
    return i;
  }

  /** A cell over `order[start..end]`; returns its index. */
  private subdivide(start: number, end: number, cx: number, cy: number, size: number, depth: number): number {
    this.ensureCells(this.cells + 1);
    const cell = this.cells;
    this.cells += 1;
    this.cellX[cell] = cx;
    this.cellY[cell] = cy;
    this.cellSize[cell] = size;
    this.cellStart[cell] = start;
    this.cellEnd[cell] = end;
    const children = cell * 4;
    this.cellChild.fill(-1, children, children + 4);
    const { order, x, y, charge } = this;
    // A leaf: a few points, summed exactly; or points too close to split.
    if (end - start <= LEAF_SIZE || depth >= 32 || size < 1e-3) {
      this.cellLeaf[cell] = 1;
      let total = 0;
      let sx = 0;
      let sy = 0;
      for (let k = start; k < end; k += 1) {
        const i = order[k] ?? 0;
        const c = charge[i] ?? 0;
        total += c;
        sx += c * (x[i] ?? 0);
        sy += c * (y[i] ?? 0);
      }
      this.cellCharge[cell] = total;
      this.cellCx[cell] = total === 0 ? cx : sx / total;
      this.cellCy[cell] = total === 0 ? cy : sy / total;
      return cell;
    }
    this.cellLeaf[cell] = 0;
    const half = size / 2;
    const mx = cx + half;
    const my = cy + half;
    // The four quadrants: top-left, top-right, bottom-left, bottom-right.
    const splitY = this.partition(start, end, y, my);
    const splitXTop = this.partition(start, splitY, x, mx);
    const splitXBottom = this.partition(splitY, end, x, mx);
    let total = 0;
    let sx = 0;
    let sy = 0;
    const add = (quadrant: number, a: number, b: number, qx: number, qy: number) => {
      if (b > a) {
        const child = this.subdivide(a, b, qx, qy, half, depth + 1);
        this.cellChild[children + quadrant] = child;
        const c = this.cellCharge[child] ?? 0;
        total += c;
        sx += c * (this.cellCx[child] ?? 0);
        sy += c * (this.cellCy[child] ?? 0);
      }
    };
    add(0, start, splitXTop, cx, cy);
    add(1, splitXTop, splitY, mx, cy);
    add(2, splitY, splitXBottom, cx, my);
    add(3, splitXBottom, end, mx, my);
    this.cellCharge[cell] = total;
    this.cellCx[cell] = total === 0 ? mx : sx / total;
    this.cellCy[cell] = total === 0 ? my : sy / total;
    return cell;
  }

  private applyCharge(alpha: number): void {
    if (this.n < 2) {
      return;
    }
    this.buildTree();
    const { n, x, y, vx, vy, order, charge } = this;
    const cellCharge = this.cellCharge;
    const cellCx = this.cellCx;
    const cellCy = this.cellCy;
    const cellSize = this.cellSize;
    const cellX = this.cellX;
    const cellY = this.cellY;
    const cellChild = this.cellChild;
    const cellLeaf = this.cellLeaf;
    const cellStart = this.cellStart;
    const cellEnd = this.cellEnd;
    let stack = this.stack;
    for (let i = 0; i < n; i += 1) {
      const xi = x[i] ?? 0;
      const yi = y[i] ?? 0;
      let fx = 0;
      let fy = 0;
      let top = 0;
      stack[top++] = 0;
      while (top > 0) {
        const cell = stack[--top] ?? 0;
        const value = cellCharge[cell] ?? 0;
        if (value === 0) {
          continue;
        }
        // Wholly beyond the reach of repulsion: nothing in it counts.
        const left = cellX[cell] ?? 0;
        const topEdge = cellY[cell] ?? 0;
        const side = cellSize[cell] ?? 0;
        const outX = left - xi > 0 ? left - xi : xi - left - side > 0 ? xi - left - side : 0;
        const outY = topEdge - yi > 0 ? topEdge - yi : yi - topEdge - side > 0 ? yi - topEdge - side : 0;
        if (outX * outX + outY * outY >= DISTANCE_MAX2) {
          continue;
        }
        if (cellLeaf[cell]) {
          const end = cellEnd[cell] ?? 0;
          for (let k = cellStart[cell] ?? 0; k < end; k += 1) {
            const j = order[k] ?? 0;
            if (j === i) {
              continue;
            }
            let dx = (x[j] ?? 0) - xi;
            let dy = (y[j] ?? 0) - yi;
            if (dx === 0) {
              dx = this.jiggle();
            }
            if (dy === 0) {
              dy = this.jiggle();
            }
            let l = dx * dx + dy * dy;
            if (l >= DISTANCE_MAX2) {
              continue;
            }
            if (l < DISTANCE_MIN2) {
              l = Math.sqrt(DISTANCE_MIN2 * l);
            }
            const c = (charge[j] ?? 0) * alpha;
            fx += (dx * c) / l;
            fy += (dy * c) / l;
          }
          continue;
        }
        const dx = (cellCx[cell] ?? 0) - xi;
        const dy = (cellCy[cell] ?? 0) - yi;
        let l = dx * dx + dy * dy;
        if ((side * side) / THETA2 < l) {
          // Far enough: the cell acts as one body.
          if (l < DISTANCE_MAX2) {
            if (l < DISTANCE_MIN2) {
              l = Math.sqrt(DISTANCE_MIN2 * l);
            }
            fx += (dx * value * alpha) / l;
            fy += (dy * value * alpha) / l;
          }
          continue;
        }
        if (top + 4 > stack.length) {
          const bigger = new Int32Array(stack.length * 2);
          bigger.set(stack);
          stack = bigger;
          this.stack = bigger;
        }
        const base = cell * 4;
        for (let q = 0; q < 4; q += 1) {
          const child = cellChild[base + q] ?? -1;
          if (child >= 0) {
            stack[top++] = child;
          }
        }
      }
      vx[i] = (vx[i] ?? 0) + fx;
      vy[i] = (vy[i] ?? 0) + fy;
    }
  }
}
