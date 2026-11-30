/**
 * Helpers of the Mesh tests: nodes, a small network and a 2D context that
 * only counts what is drawn.
 */
import type { MeshGraph } from '@/types/generated/MeshGraph';
import type { MeshNode } from '@/types/generated/MeshNode';

export function node(id: string, extra: Partial<MeshNode> = {}): MeshNode {
  return {
    id,
    kind: 'document',
    mediaKind: null,
    title: id,
    color: null,
    archived: false,
    subnetIds: [],
    count: 0,
    tagIds: [],
    x: null,
    y: null,
    pinned: false,
    ...extra,
  };
}

/** Subnets s > s1; a and b in s (b also in s1), c alone links to a, m a medium in s1. */
export function sample(): MeshGraph {
  return {
    nodes: [
      node('s', { kind: 'subnet', color: 'blue', count: 3 }),
      node('s1', { kind: 'subnet', color: 'green', subnetIds: ['s'], count: 2 }),
      node('a', { subnetIds: ['s'], tagIds: ['t'] }),
      node('b', { subnetIds: ['s', 's1'] }),
      node('c', { tagIds: ['t'] }),
      node('m', { kind: 'media', mediaKind: 'image', subnetIds: ['s1'] }),
      node('z', { archived: true }),
    ],
    edges: [
      { id: 'reference:c:a', source: 'c', target: 'a', kind: 'reference', connectionId: null },
      { id: 'manual:a:b', source: 'a', target: 'b', kind: 'manual', connectionId: 'k1' },
      { id: 'reference:c:gone', source: 'c', target: 'gone', kind: 'reference', connectionId: null },
    ],
    hidden: 0,
  };
}

/** A 2D context that only counts what is drawn. */
export function fakeContext() {
  const calls = new Map<string, number>();
  const texts: string[] = [];
  const target: Record<string, unknown> = {
    measureText: (text: string) => ({ width: text.length * 6 }),
    fillText: (text: string) => {
      texts.push(text);
      calls.set('fillText', (calls.get('fillText') ?? 0) + 1);
    },
  };
  const context = new Proxy(target, {
    get: (object, key: string) => {
      if (key in object) {
        return object[key];
      }
      return () => {
        calls.set(key, (calls.get(key) ?? 0) + 1);
      };
    },
    set: (object, key: string, value) => {
      object[key] = value;
      return true;
    },
  });
  return { context: context as unknown as CanvasRenderingContext2D, calls, texts };
}
