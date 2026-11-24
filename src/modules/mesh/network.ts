/**
 * The Mesh as one network (ADR 0029): the nodes of the answer of
 * `mesh_graph` by index, with every line that is drawn and the neighbours
 * of each node. References and confirmed connections come from Rust;
 * memberships (an element in a subnet) and the parent of a subnet are
 * derived here from `subnetIds`, so the answer carries no edge per
 * membership.
 */
import type { MeshEdgeKind } from '@/types/generated/MeshEdgeKind';
import type { MeshGraph } from '@/types/generated/MeshGraph';
import type { MeshNode } from '@/types/generated/MeshNode';

/** Lines of the network: the stored and derived edges, plus memberships. */
export type LineKind = MeshEdgeKind | 'membership';

export interface Line {
  id: string;
  source: number;
  target: number;
  kind: LineKind;
  /** A reference points from the text to what it refers to. */
  directed: boolean;
  /** The stored connection behind a manual or accepted edge. */
  connectionId: string | null;
}

export interface NetworkFilter {
  /** Media as nodes. */
  media: boolean;
  /** Archived elements as nodes. */
  archived: boolean;
}

export const ALL_NODES: NetworkFilter = { media: true, archived: true };

export interface Network {
  nodes: readonly MeshNode[];
  index: ReadonlyMap<string, number>;
  lines: readonly Line[];
  lineIndex: ReadonlyMap<string, number>;
  /** Neighbours of each node (unique, by index). */
  neighbours: readonly (readonly number[])[];
  /** Lines touching each node (by index). */
  linesOf: readonly (readonly number[])[];
  /** Radius of each node in world units. */
  radius: Float32Array;
  /** The primary subnet of an element (index), or -1. */
  primary: Int32Array;
}

/** Radius of a node in world units: subnets grow with what they hold. */
export function radiusOf(node: MeshNode): number {
  if (node.kind === 'subnet') {
    return Math.min(28, 9 + 2.2 * Math.log2(1 + node.count));
  }
  return node.kind === 'media' ? 4.5 : 5;
}

export function lineId(kind: LineKind, source: string, target: string): string {
  return `${kind}:${source}:${target}`;
}

export function buildNetwork(graph: MeshGraph, filter: NetworkFilter = ALL_NODES): Network {
  const nodes = graph.nodes.filter(
    (node) => (filter.media || node.kind !== 'media') && (filter.archived || !node.archived),
  );
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const lines: Line[] = [];
  for (const edge of graph.edges) {
    const source = index.get(edge.source);
    const target = index.get(edge.target);
    if (source !== undefined && target !== undefined) {
      lines.push({
        id: edge.id,
        source,
        target,
        kind: edge.kind,
        directed: edge.kind === 'reference',
        connectionId: edge.connectionId,
      });
    }
  }
  const primary = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((node, i) => {
    node.subnetIds.forEach((subnetId, order) => {
      const subnet = index.get(subnetId);
      if (subnet === undefined) {
        return;
      }
      if (order === 0 && node.kind !== 'subnet') {
        primary[i] = subnet;
      }
      lines.push({
        id: lineId('membership', node.id, subnetId),
        source: i,
        target: subnet,
        kind: 'membership',
        directed: false,
        connectionId: null,
      });
    });
  });
  const neighbourSets = nodes.map(() => new Set<number>());
  const linesOf: number[][] = nodes.map(() => []);
  lines.forEach((line, i) => {
    neighbourSets[line.source]?.add(line.target);
    neighbourSets[line.target]?.add(line.source);
    linesOf[line.source]?.push(i);
    linesOf[line.target]?.push(i);
  });
  const radius = new Float32Array(nodes.length);
  nodes.forEach((node, i) => {
    radius[i] = radiusOf(node);
  });
  return {
    nodes,
    index,
    lines,
    lineIndex: new Map(lines.map((line, i) => [line.id, i])),
    neighbours: neighbourSets.map((set) => [...set]),
    linesOf,
    radius,
    primary,
  };
}

/** Nodes within `depth` steps of `start` (itself included). */
export function around(network: Network, start: number, depth: number): Set<number> {
  const seen = new Set([start]);
  let level = [start];
  for (let step = 0; step < depth; step += 1) {
    const next: number[] = [];
    for (const node of level) {
      for (const other of network.neighbours[node] ?? []) {
        if (!seen.has(other)) {
          seen.add(other);
          next.push(other);
        }
      }
    }
    level = next;
  }
  return seen;
}

/** A subnet, its subnets below and every element in one of them. */
export function inSubnet(network: Network, subnet: number): Set<number> {
  const below = new Set([subnet]);
  // Subnets below, level by level (their parent is their first subnetId).
  let grew = true;
  while (grew) {
    grew = false;
    network.nodes.forEach((node, i) => {
      if (node.kind === 'subnet' && !below.has(i)) {
        const parent = network.index.get(node.subnetIds[0] ?? '');
        if (parent !== undefined && below.has(parent)) {
          below.add(i);
          grew = true;
        }
      }
    });
  }
  const members = new Set(below);
  network.nodes.forEach((node, i) => {
    if (node.kind !== 'subnet' && node.subnetIds.some((id) => below.has(network.index.get(id) ?? -1))) {
      members.add(i);
    }
  });
  return members;
}
