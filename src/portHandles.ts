// The one canonical handle→port rule. A device's handle ids are usually just its port
// ids, but bidirectional ports own "<id>-in"/"<id>-out" and passthrough ports own
// "<id>-rear"/"<id>-front", so a handle sometimes has to be stripped back to the port.
//
// The trap this module exists to close (#355): plenty of REAL port ids end in one of
// those same tokens — the seeded fixture alone ships "mon-hdmi-in", "spk-iec-in" and
// "laptop-hdmi-out" — so stripping unconditionally asked for a port id that does not
// exist. Callers then printed the raw handle id on stub tags, DXF and PDF pills, left
// patch-panel rows blank, or under-counted a PoE budget. Always match the handle
// exactly first, and only strip when that exact match fails.
//
// Kept free of any store/label dependency so pure report and validation modules can
// use it without pulling the app state in.

import type { ConnectionEdge, DeviceData, Port, SchematicNode } from "./types";

const FACE_SUFFIX = /-(in|out|rear|front)$/;

/**
 * The underlying port id for a handle that carries a face suffix, or undefined when
 * the handle has no suffix to strip (in which case an exact match is the only match).
 */
export function strippedHandleId(handleId: string): string | undefined {
  const base = handleId.replace(FACE_SUFFIX, "");
  return base === handleId ? undefined : base;
}

/** Find the port a handle id refers to: exact id first, suffix-stripped id as fallback. */
export function findPortByHandle(data: DeviceData, handleId: string): Port | undefined {
  const exact = data.ports.find((p) => p.id === handleId);
  if (exact) return exact;
  const base = strippedHandleId(handleId);
  return base === undefined ? undefined : data.ports.find((p) => p.id === base);
}

/**
 * The handle a connection stored as `handleId` attaches to, given the port's direction now.
 * A handle the port really has is returned as it is; otherwise the side is carried over
 * (in = rear, out = front), or taken from the connection's own end.
 */
export function currentHandleId(port: Port, handleId: string, end: "source" | "target"): string {
  const [first, second] = port.direction === "bidirectional" ? ["-in", "-out"]
    : port.direction === "passthrough" ? ["-rear", "-front"] : ["", ""];
  if (handleId === port.id + first || handleId === port.id + second) return handleId;
  const face = handleId.slice(port.id.length);
  const onFirst = face === "" ? end === "target" : face === "-in" || face === "-rear";
  return port.id + (onFirst ? first : second);
}

/**
 * Point connections at the handles their ports have now. Changing a port's direction changes
 * its handle ids, and React Flow draws nothing for a connection whose handle it can't find:
 * the cable stays in the file but can't be seen, selected or deleted. Returns the same array
 * when every connection is already right.
 */
export function reattachHandles(nodes: readonly SchematicNode[], edges: ConnectionEdge[]): ConnectionEdge[] {
  const devices = new Map(nodes.filter((n) => n.type === "device").map((n) => [n.id, n.data as DeviceData]));
  const current = (nodeId: string, handleId: string | null | undefined, end: "source" | "target") => {
    const data = devices.get(nodeId);
    const port = data && handleId ? findPortByHandle(data, handleId) : undefined;
    return port ? currentHandleId(port, handleId!, end) : handleId;
  };
  let changed = false;
  const next = edges.map((e) => {
    const sourceHandle = current(e.source, e.sourceHandle, "source");
    const targetHandle = current(e.target, e.targetHandle, "target");
    if (sourceHandle === e.sourceHandle && targetHandle === e.targetHandle) return e;
    changed = true;
    return { ...e, sourceHandle, targetHandle };
  });
  return changed ? next : edges;
}

/** The handle on the other face of a passthrough jack, or undefined when `handleId` names no face. */
export function oppositeFaceHandle(port: Port, handleId: string): string | undefined {
  if (handleId === `${port.id}-rear`) return `${port.id}-front`;
  if (handleId === `${port.id}-front`) return `${port.id}-rear`;
  return undefined;
}
