/**
 * What stands out in the Mesh (ADR 0029). Hovering a node shows it, its
 * neighbours and their lines and dims the rest. Without hover the focus
 * does that: a node with its neighbours (one or two steps), a subnet with
 * everything in it, the elements with a tag (section 15: tags are a
 * highlight, not edges). Several of them together show what they share.
 * Selected nodes are never dimmed.
 */
import { around, inSubnet, type Network } from './network';

export interface Focus {
  /** A node and its neighbours. */
  node: string | null;
  depth: 1 | 2;
  /** A subnet with its subnets and elements. */
  subnet: string | null;
  /** Elements with this tag. */
  tag: string | null;
}

export const NO_FOCUS: Focus = { node: null, depth: 1, subnet: null, tag: null };

export function hasFocus(focus: Focus): boolean {
  return focus.node !== null || focus.subnet !== null || focus.tag !== null;
}

/** 1: drawn strong; 0: dimmed. */
export interface Emphasis {
  nodes: Uint8Array;
  lines: Uint8Array;
  /** Lines drawn strong and wider (those of a hovered node). */
  hoverLines: boolean;
}

function intersect(a: Set<number> | null, b: Set<number>): Set<number> {
  if (!a) {
    return b;
  }
  return new Set([...a].filter((i) => b.has(i)));
}

/** The nodes of the focus, or null without focus. */
export function focusSet(network: Network, focus: Focus): Set<number> | null {
  let set: Set<number> | null = null;
  if (focus.node !== null) {
    const index = network.index.get(focus.node);
    set = intersect(set, index === undefined ? new Set() : around(network, index, focus.depth));
  }
  if (focus.subnet !== null) {
    const index = network.index.get(focus.subnet);
    set = intersect(set, index === undefined ? new Set() : inSubnet(network, index));
  }
  if (focus.tag !== null) {
    const tag = focus.tag;
    const tagged = new Set<number>();
    network.nodes.forEach((node, i) => {
      if (node.tagIds.includes(tag)) {
        tagged.add(i);
      }
    });
    set = intersect(set, tagged);
  }
  return set;
}

/**
 * What is strong and what is dimmed; null when nothing is dimmed.
 * `hovered` and `selected` are node indexes.
 */
export function emphasis(
  network: Network,
  focus: Focus,
  hovered: number | null,
  selected: readonly number[],
): Emphasis | null {
  const count = network.nodes.length;
  const nodes = new Uint8Array(count);
  const lines = new Uint8Array(network.lines.length);
  if (hovered !== null && hovered < count) {
    nodes[hovered] = 1;
    for (const other of network.neighbours[hovered] ?? []) {
      nodes[other] = 1;
    }
    for (const line of network.linesOf[hovered] ?? []) {
      lines[line] = 1;
    }
    for (const i of selected) {
      nodes[i] = 1;
    }
    return { nodes, lines, hoverLines: true };
  }
  const set = focusSet(network, focus);
  if (!set) {
    return null;
  }
  for (const i of set) {
    nodes[i] = 1;
  }
  for (const i of selected) {
    nodes[i] = 1;
  }
  network.lines.forEach((line, i) => {
    if (set.has(line.source) && set.has(line.target)) {
      lines[i] = 1;
    }
  });
  return { nodes, lines, hoverLines: false };
}
