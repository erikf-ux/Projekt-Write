/**
 * What the Mesh view needs from a renderer (section 7: "Der Renderer liegt
 * hinter einer Schnittstelle"). Since Phase 15 the Mesh is one network
 * with physics, drawn on a 2D canvas (MeshCanvas.tsx, ADR 0029); it
 * replaced React Flow (ADR 0022). `MeshPanel` takes the renderer from the
 * registry.
 */
import type { ComponentType } from 'react';
import type { RegistryEntry } from '@/core/registry';
import type { MeshGraph } from '@/types/generated/MeshGraph';
import type { MeshNode } from '@/types/generated/MeshNode';
import type { MeshPosition } from '@/types/generated/MeshPosition';
import type { Focus } from './highlight';
import type { Line, Network } from './network';

/** A drawn node, in world coordinates (its centre). */
export interface DrawnNode {
  id: string;
  x: number;
  y: number;
}

/** What the view can ask of a drawn canvas. */
export interface MeshCanvasControl {
  /** Zooms around the middle (keys, buttons). */
  zoomBy: (factor: number) => void;
  /** Shows the whole network. */
  fit: () => void;
  /** Pans (at the same zoom) until the node is in view. */
  centerOn: (id: string) => void;
  /** Pans (at the same zoom) to the middle of these nodes. */
  showNodes: (ids: readonly string[]) => void;
  /** Where the nodes are now. */
  positions: () => DrawnNode[];
  /** Lays out the nodes that are not pinned anew. */
  relayout: () => void;
}

export interface MeshRendererProps {
  /** Zoom strength of wheel and pinch from the settings (1 = default, ADR 0033). */
  zoomSpeed?: number;
  graph: MeshGraph;
  /** The graph by index, with lines and neighbours (network.ts). */
  network: Network;
  selected: readonly string[];
  selectedEdge: string | null;
  /** What stands out while nothing is hovered (highlight.ts). */
  focus: Focus;
  /** Lines from elements to their subnets are drawn. */
  memberships: boolean;
  /** A connection being made by keyboard or menu, from this node. */
  connectFrom: string | null;
  /** Bumped before an undo reloads the graph: stored places win over the live layout then. */
  restore: number;
  titleOf: (node: MeshNode) => string;
  onSelect: (ids: readonly string[]) => void;
  onSelectEdge: (id: string | null) => void;
  /** Double click: open a document or medium; focus a subnet. */
  onOpen: (node: MeshNode) => void;
  /** Nodes moved by hand (now pinned), and where they were stored before. */
  onMoved: (positions: MeshPosition[], before: MeshPosition[]) => void;
  /** The layout settled; positions of nodes that moved since they were stored. */
  onSettled: (positions: MeshPosition[]) => void;
  /** A connection drawn with Alt + drag, or a click while connecting. */
  onConnect: (a: string, b: string) => void;
  /** A node, or an element from the Explorer, dropped on a subnet. */
  onDropOnSubnet: (elementId: string, subnetId: string) => void;
  /** An element from the Explorer dropped on the canvas but not on a subnet. */
  onDropElement: (elementId: string) => void;
  onReady: (control: MeshCanvasControl) => void;
  /** Right click on a node or a line, at screen coordinates. */
  onNodeMenu: (node: MeshNode, x: number, y: number) => void;
  onEdgeMenu: (line: Line, x: number, y: number) => void;
}

/** A Mesh renderer in the registry (ADR 0027, decision 2). */
export interface MeshRenderer extends RegistryEntry {
  /** The canvas; loaded when the Mesh is first shown. */
  readonly component: ComponentType<MeshRendererProps>;
}

/** The renderer the Mesh view uses. */
export const MESH_RENDERER = 'canvas';
