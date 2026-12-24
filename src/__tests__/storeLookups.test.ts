import { describe, expect, it } from "vitest";
import { deviceHandleUse, edgesById, nodesById } from "../storeLookups";
import type { ConnectionEdge, SchematicNode } from "../types";

const edge = (
  id: string, source: string, sourceHandle: string | null, target: string, targetHandle: string | null, signalType?: string,
) => ({ id, source, sourceHandle, target, targetHandle, data: signalType ? { signalType } : undefined }) as unknown as ConnectionEdge;

// The per-device scans the lookup replaced (#437), kept here as the reference.
function scanHandles(edges: ConnectionEdge[], id: string): string {
  const ids: string[] = [];
  for (const e of edges) {
    if (e.source === id && e.sourceHandle) ids.push(e.sourceHandle);
    if (e.target === id && e.targetHandle) ids.push(e.targetHandle);
  }
  return ids.sort().join(",");
}
function scanSignals(edges: ConnectionEdge[], id: string): string {
  const parts: string[] = [];
  for (const e of edges) {
    if (!e.data?.signalType) continue;
    if (e.source === id && e.sourceHandle) parts.push(`${e.sourceHandle}:${e.data.signalType}`);
    if (e.target === id && e.targetHandle) parts.push(`${e.targetHandle}:${e.data.signalType}`);
  }
  return parts.sort().join(",");
}

describe("store lookups (#437)", () => {
  const edges = [
    edge("e1", "a", "p2-front", "b", "p1-rear", "sdi"),
    edge("e2", "a", "p1-front", "c", "p1", "hdmi"),
    edge("e3", "b", "p1-front", "a", "p1-rear"), // no signal
    edge("e4", "a", "p1-front", "b", null, "sdi"), // shared port, missing handle
    edge("e5", "c", "loop-out", "c", "loop-in", "ethernet"), // same device both ends
  ];

  it("matches a scan of all connections for every device", () => {
    for (const id of ["a", "b", "c", "unconnected"]) {
      expect(deviceHandleUse(edges, id)).toEqual({ handles: scanHandles(edges, id), signals: scanSignals(edges, id) });
    }
    expect(deviceHandleUse(edges, "a").handles).toBe("p1-front,p1-front,p1-rear,p2-front");
  });

  it("finds by id, taking the first of a duplicate id as find() does", () => {
    const dup = [...edges, edge("e1", "x", null, "y", null)];
    for (const id of ["e1", "e3", "missing"]) expect(edgesById(dup).get(id)).toBe(dup.find((e) => e.id === id));
    const nodes = [{ id: "a" }, { id: "b" }] as SchematicNode[];
    expect(nodesById(nodes).get("b")).toBe(nodes[1]);
  });

  it("follows a new array, including back to an earlier one (undo)", () => {
    const relabelled = edges.map((e) => (e.id === "e1" ? edge("e1", "a", "p9-front", "b", "p1-rear", "dante") : e));
    expect(deviceHandleUse(edges, "b").signals).toBe("p1-rear:sdi");
    expect(deviceHandleUse(relabelled, "b").signals).toBe("p1-rear:dante");
    expect(edgesById(relabelled).get("e1")?.sourceHandle).toBe("p9-front");
    expect(deviceHandleUse(edges, "b").signals).toBe("p1-rear:sdi");
    expect(edgesById(edges).get("e1")?.sourceHandle).toBe("p2-front");
  });

  it("builds once per array", () => {
    expect(edgesById(edges)).toBe(edgesById(edges));
    expect(deviceHandleUse(edges, "a")).toBe(deviceHandleUse(edges, "a"));
  });
});
