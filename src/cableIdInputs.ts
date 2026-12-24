import type { ConnectionEdge, DeviceData, SchematicNode } from "./types";

/** Everything about the connections that decides their cable IDs, as one comparable string.
 *  The map is recomputed when this changes, not on every edit (moving a waypoint, say). */
export function cableIdInputs(edges: readonly ConnectionEdge[]): string {
  return edges.map((e) =>
    `${e.id}:${e.data?.signalType ?? ""}:${e.data?.cableId ?? ""}:${e.data?.directAttach ? "da" : ""}:${e.data?.linkedConnectionId ?? ""}`,
  ).join("|");
}

/** Device names, likewise. Positions are left out, so a drag never triggers a recompute. */
export function deviceLabelInputs(nodes: readonly SchematicNode[]): string {
  return nodes.filter((n) => n.type === "device").map((n) => `${n.id}:${(n.data as DeviceData).label ?? ""}`).join("|");
}
