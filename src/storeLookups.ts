import type { ConnectionEdge, SchematicNode } from "./types";

/**
 * Lookups shared by every device and cable on the canvas (#437).
 *
 * A mounted cable or device re-runs its store selectors on every store commit, so a
 * selector that scans all connections costs connections² per commit: on a 200-cable
 * tie-line drawing that was most of a drag frame. Each lookup here is built once per
 * array and shared. They are keyed on array identity, which holds because the store
 * never edits its nodes/edges arrays in place.
 */

function perArray<T, R>(build: (items: readonly T[]) => R): (items: readonly T[]) => R {
  let lastItems: readonly T[] | null = null;
  let last: R;
  return (items) => {
    if (items !== lastItems) {
      last = build(items);
      lastItems = items;
    }
    return last;
  };
}

/** First match wins on a duplicate id, like `find`. */
function byId<T extends { id: string }>(items: readonly T[]): ReadonlyMap<string, T> {
  const map = new Map<string, T>();
  for (const item of items) if (!map.has(item.id)) map.set(item.id, item);
  return map;
}

export const edgesById = perArray<ConnectionEdge, ReadonlyMap<string, ConnectionEdge>>(byId);
export const nodesById = perArray<SchematicNode, ReadonlyMap<string, SchematicNode>>(byId);

export interface DeviceHandleUse {
  /** Handle ids with a connection on them, sorted and comma-joined. */
  handles: string;
  /** "handleId:signalType" for each connected handle with a signal, sorted and joined. */
  signals: string;
}

const UNCONNECTED: DeviceHandleUse = { handles: "", signals: "" };

const handleUseByDevice = perArray((edges: readonly ConnectionEdge[]) => {
  const lists = new Map<string, { handles: string[]; signals: string[] }>();
  const add = (nodeId: string, handle: string | null | undefined, signal: string | undefined) => {
    if (!handle) return;
    let entry = lists.get(nodeId);
    if (!entry) lists.set(nodeId, (entry = { handles: [], signals: [] }));
    entry.handles.push(handle);
    if (signal) entry.signals.push(`${handle}:${signal}`);
  };
  for (const e of edges) {
    add(e.source, e.sourceHandle, e.data?.signalType);
    add(e.target, e.targetHandle, e.data?.signalType);
  }
  const map = new Map<string, DeviceHandleUse>();
  for (const [id, l] of lists) {
    map.set(id, { handles: l.handles.sort().join(","), signals: l.signals.sort().join(",") });
  }
  return map;
});

/** Which of a device's handles are connected, and with what signal. */
export function deviceHandleUse(edges: readonly ConnectionEdge[], nodeId: string): DeviceHandleUse {
  return handleUseByDevice(edges).get(nodeId) ?? UNCONNECTED;
}

const sourceHandles = perArray((edges: readonly ConnectionEdge[]) =>
  new Set(edges.map((e) => `${e.source}\n${e.sourceHandle ?? ""}`)));

/** Whether a connection starts at this handle. */
export function isSourceHandle(edges: readonly ConnectionEdge[], nodeId: string, handleId: string): boolean {
  return sourceHandles(edges).has(`${nodeId}\n${handleId}`);
}
