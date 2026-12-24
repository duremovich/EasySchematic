import type { ConnectionEdge, SchematicNode } from "./types";
import type { RoutedEdge } from "./edgeRouter";
import { GRID_SIZE } from "./gridConstants";
import { nodeRect, parentOffsetFromMap } from "./snapUtils";

/** Clear space left between the existing schematic and an imported block: room for cables
 *  on both sides to turn. */
const IMPORT_GAP = GRID_SIZE * 10;

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Canvas bounds of everything given: devices, rooms, notes, tags, and the cables' paths. */
export function contentBounds(
  nodes: SchematicNode[],
  edges: ConnectionEdge[] = [],
  routedEdges: Record<string, RoutedEdge> = {},
): Bounds | null {
  const b: Bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  const add = (left: number, top: number, right = left, bottom = top) => {
    b.left = Math.min(b.left, left);
    b.top = Math.min(b.top, top);
    b.right = Math.max(b.right, right);
    b.bottom = Math.max(b.bottom, bottom);
  };
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    const r = nodeRect(n);
    const { dx, dy } = parentOffsetFromMap(n, nodeMap);
    add(r.left + dx, r.top + dy, r.right + dx, r.bottom + dy);
  }
  for (const e of edges) {
    for (const p of e.data?.manualWaypoints ?? []) add(p.x, p.y);
    for (const s of routedEdges[e.id]?.segments ?? []) {
      add(Math.min(s.x1, s.x2), Math.min(s.y1, s.y2), Math.max(s.x1, s.x2), Math.max(s.y1, s.y2));
    }
  }
  return b.left === Infinity ? null : b;
}

/**
 * Shift an incoming block of devices and rooms, as one piece, to the right of everything
 * already on the schematic, level with its top (#338). The shift is whole grid steps, so a
 * block that is on the grid stays on it. Devices inside an incoming room ride along with it.
 */
export function placeClearOfContent(
  incoming: SchematicNode[],
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  routedEdges: Record<string, RoutedEdge>,
): SchematicNode[] {
  const existing = contentBounds(nodes, edges, routedEdges);
  const block = contentBounds(incoming);
  if (!existing || !block) return incoming;
  const dx = Math.ceil((existing.right + IMPORT_GAP - block.left) / GRID_SIZE) * GRID_SIZE;
  const dy = Math.round((existing.top - block.top) / GRID_SIZE) * GRID_SIZE;
  return incoming.map((n) =>
    n.parentId ? n : ({ ...n, position: { x: n.position.x + dx, y: n.position.y + dy } } as SchematicNode),
  );
}
