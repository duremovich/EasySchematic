/**
 * Shifting hand-placed handles along with the devices they belong to. NOT WIRED UP: only
 * tests call translateWaypointsForMovedGroup.
 *
 * `edge.data.manualWaypoints` are stored as ABSOLUTE canvas coordinates, and today they stay
 * where they are when a device or room moves, unless the handles are in the selection too.
 *
 * Handles are never removed when a schematic is opened (#490). This file used to drop any
 * that looked stranded, but a route drawn around equipment looks exactly the same.
 */

import type { ConnectionEdge } from "./types";

/**
 * Rigidly translate the manual waypoints of edges whose BOTH endpoints are in the
 * moved set, by (dx, dy). Used when a room or multi-selection moves as a unit so the
 * routing keeps its shape. Returns the same `edges` reference when nothing changes.
 */
export function translateWaypointsForMovedGroup(
  edges: ConnectionEdge[],
  movedNodeIds: Set<string>,
  dx: number,
  dy: number,
): ConnectionEdge[] {
  if ((dx === 0 && dy === 0) || movedNodeIds.size === 0) return edges;
  let changed = false;
  const next = edges.map((edge) => {
    const wps = edge.data?.manualWaypoints;
    if (!Array.isArray(wps) || wps.length === 0) return edge;
    if (!movedNodeIds.has(edge.source) || !movedNodeIds.has(edge.target)) return edge;
    changed = true;
    return {
      ...edge,
      data: {
        ...edge.data!,
        manualWaypoints: wps.map((p) => ({ x: p.x + dx, y: p.y + dy })),
      },
    };
  });
  return changed ? next : edges;
}
