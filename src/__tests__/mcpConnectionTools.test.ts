/**
 * Handler-level tests for the set_connection_properties and stub_connections MCP tools.
 * Uses the shared test schematic fixture (same as bulkStubConnections.test.ts).
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import fixture from "../testSchematic/schematic.json";
import type { ConnectionEdge, SchematicFile, SchematicNode } from "../types";

class MemStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  key() { return null; }
  get length() { return this.m.size; }
}

let useSchematicStore: typeof import("../store")["useSchematicStore"];
let handlers: typeof import("../mcpBridge")["handlers"];

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  if (!globalThis.crypto?.randomUUID) {
    (globalThis as { crypto?: unknown }).crypto = {
      randomUUID: () => "test-" + Math.random().toString(36).slice(2),
    };
  }
  ({ useSchematicStore } = await import("../store"));
  ({ handlers } = await import("../mcpBridge"));
});

const file = fixture as unknown as SchematicFile;
const st = () => useSchematicStore.getState();
const edge = (id: string) => st().edges.find((e) => e.id === id)!;
const set = (...updates: [string, Record<string, unknown>][]) =>
  handlers.set_connection_properties({
    updates: updates.map(([connectionId, properties]) => ({ connectionId, properties })),
  }) as { results: { index: number; ok: boolean; error?: string; result?: Res }[]; succeeded: number; failed: number };
const lockRoom = (id: string) => useSchematicStore.setState({
  nodes: st().nodes.map((n) => (n.id === id ? ({ ...n, data: { ...n.data, locked: true } } as SchematicNode) : n)),
});
type Res = Record<string, unknown>;

beforeEach(() => {
  useSchematicStore.setState({
    // The fixture's rooms are all locked, which these tools refuse to touch.
    nodes: (structuredClone(file.nodes) as SchematicNode[]).map((n) =>
      n.type === "room" ? ({ ...n, data: { ...n.data, locked: undefined } } as SchematicNode) : n),
    edges: structuredClone(file.edges) as ConnectionEdge[],
    cableIdMap: {},
  });
  st().recomputeCableIds();
});

describe("set_connection_properties", () => {
  it("sets cableId and label on a plain connection", () => {
    const r = handlers.set_connection_properties({
      updates: [{ connectionId: "edge-1", properties: { cableId: "D001", label: "AV LAN" } }],
    }) as Res;
    expect(r.succeeded).toBe(1);
    const e = st().edges.find((x) => x.id === "edge-1")!;
    expect(e.data?.cableId).toBe("D001");
    expect(e.data?.label).toBe("AV LAN");
    expect(st().cableIdMap["edge-1"]).toBe("D001");
  });

  it("rejects unknown properties and missing connections per item", () => {
    const r = handlers.set_connection_properties({
      updates: [
        { connectionId: "edge-1", properties: { color: "red" } },
        { connectionId: "nope", properties: { cableId: "X" } },
        { connectionId: "edge-3", properties: { cableId: "D003" } },
      ],
    }) as Res;
    expect(r.succeeded).toBe(1);
    expect(r.failed).toBe(2);
  });

  it("puts the cable ID of a stubbed connection on the source leg, from either leg id", () => {
    handlers.stub_connections({ connectionIds: ["edge-1"] });
    handlers.set_connection_properties({
      updates: [{ connectionId: "edge-1-tgt", properties: { cableId: "D009" } }],
    });
    expect(st().edges.find((x) => x.id === "edge-1-src")!.data?.cableId).toBe("D009");
    expect(st().cableIdMap["edge-1-tgt"]).toBe("D009");
  });
});

describe("set_connection_properties on stubbed connections", () => {
  it.each(["edge-1-src", "edge-1-tgt"])("edits the whole connection from %s", (leg) => {
    handlers.stub_connections({ connectionIds: ["edge-1"] });
    set([leg, { cableId: "D009", cableLength: "50 ft", label: "HELLO", sourceLabel: "A", hideCableId: true }]);
    expect(edge("edge-1-src").data).toMatchObject({ cableId: "D009", cableLength: "50 ft", label: "HELLO", sourceLabel: "A", hideCableId: true });
    expect(edge("edge-1-tgt").data).toMatchObject({ label: "HELLO", sourceLabel: "A", hideCableId: true });
    st().collapseStubsForEdge("edge-1-src");
    expect(edge("edge-1").data).toMatchObject({ cableId: "D009", cableLength: "50 ft", label: "HELLO" });
  });

  it("get_schematic reports the current cable ID on both legs", () => {
    handlers.stub_connections({ connectionIds: ["edge-1"] });
    set(["edge-1-tgt", { cableId: "D009" }]);
    const { connections } = handlers.get_schematic({}) as { connections: Res[] };
    expect(connections.filter((c) => String(c.id).startsWith("edge-1-")).map((c) => c.cableId)).toEqual(["D009", "D009"]);
  });
});

describe("set_connection_properties batches", () => {
  it("is one undo step, and doesn't push older steps out of the history", () => {
    const ids = st().edges.map((e) => e.id);
    const before = st().edges.map((e) => [e.data?.cableId, e.data?.label]);
    const steps = st().undoSize;
    set(...Array.from({ length: 60 }, (_, i): [string, Res] => [ids[i % ids.length], { cableId: `Z${i}`, label: `L${i}` }]));
    expect(st().undoSize).toBe(steps + 1);
    st().undo();
    expect(st().edges.map((e) => [e.data?.cableId, e.data?.label])).toEqual(before);
  });

  it("merges repeated updates to one connection and reports it once", () => {
    handlers.stub_connections({ connectionIds: ["edge-3"] });
    const r = set(["edge-1", { label: "one" }], ["edge-3-src", { label: "x" }], ["edge-1", { cableLength: "5 m" }], ["edge-3-tgt", { cableLength: "9 m" }]);
    expect(edge("edge-1").data).toMatchObject({ label: "one", cableLength: "5 m" });
    expect(edge("edge-3-src").data).toMatchObject({ label: "x", cableLength: "9 m" });
    expect(r).toEqual({
      results: [
        { index: 0, ok: true, result: { connectionId: "edge-1", applied: ["label", "cableLength"] } },
        { index: 1, ok: true, result: { connectionId: "edge-3-src", applied: ["label", "cableLength"] } },
      ],
      succeeded: 2,
      failed: 0,
    });
  });

  it("adds no undo step when every item is refused", () => {
    const steps = st().undoSize;
    expect(set(["edge-1", {}], ["nope", { label: "x" }]).failed).toBe(2);
    expect(st().undoSize).toBe(steps);
  });

  it("refuses to clear a cable ID, and leaves the item untouched", () => {
    const id = edge("edge-1").data?.cableId;
    const r = set(["edge-1", { cableId: " ", label: "x" }]);
    expect(r.results[0].error).toMatch(/can't be cleared/);
    expect(edge("edge-1").data?.cableId).toBe(id);
    expect(edge("edge-1").data?.label).toBeUndefined();
  });
});

describe("locked rooms", () => {
  it("refuses connections with an end in a locked room, and does the rest", () => {
    lockRoom("room-3"); // edge-6 runs room-2 -> room-3; edge-1 stays inside room-1
    const r = set(["edge-6", { label: "x" }], ["edge-1", { label: "y" }]);
    expect(r).toMatchObject({ succeeded: 1, failed: 1 });
    expect(r.results[0].error).toMatch(/"edge-6".*"room-3", which is locked\. Ask the user to unlock it/);
    expect(edge("edge-6").data?.label).toBeUndefined();

    const s = handlers.stub_connections({ connectionIds: ["edge-6", "edge-1"] }) as Res;
    expect((s.locked as Res[]).map((l) => l.connectionId)).toEqual(["edge-6"]);
    expect((s.stubbed as Res[]).map((l) => l.connectionId)).toEqual(["edge-1"]);
    expect(edge("edge-6")).toBeDefined();
  });

  it("sees the far end of a stubbed connection, and a locked room further out", () => {
    handlers.stub_connections({ connectionIds: ["edge-6"] });
    lockRoom("room-3");
    expect(set(["edge-6-src", { label: "x" }]).failed).toBe(1); // that leg is all in room-2

    useSchematicStore.setState({
      nodes: st().nodes.map((n) => (n.id === "room-1" ? ({ ...n, parentId: "room-3" } as SchematicNode) : n)),
    });
    expect(set(["edge-1", { label: "x" }]).failed).toBe(1);
  });
});

describe("stub_connections", () => {
  it("reports a repeated id once, and is one undo step", () => {
    const steps = st().undoSize;
    const r = handlers.stub_connections({ connectionIds: ["edge-1", "edge-1", "edge-3", "nope", "nope"] }) as Res;
    expect((r.stubbed as Res[]).map((x) => x.connectionId)).toEqual(["edge-1", "edge-3"]);
    expect(r.notFound).toEqual(["nope"]);
    expect(st().undoSize).toBe(steps + 1);
  });

  it("stubs connections, reports legs, and skips missing/already-stubbed ids", () => {
    const r = handlers.stub_connections({ connectionIds: ["edge-1", "edge-3", "missing"] }) as Res;
    expect((r.stubbed as unknown[]).length).toBe(2);
    expect(r.notFound).toEqual(["missing"]);
    expect(st().edges.some((e) => e.id === "edge-1")).toBe(false);
    expect(st().edges.find((e) => e.id === "edge-1-src")?.data?.linkedConnectionId).toBeTruthy();
    expect(st().nodes.filter((n) => n.type === "stub-label").length).toBeGreaterThanOrEqual(4);
    const again = handlers.stub_connections({ connectionIds: ["edge-1-src"] }) as Res;
    expect(again.alreadyStubbed).toEqual(["edge-1-src"]);
  });

  it("get_schematic reports stubbed legs and cable ids", () => {
    handlers.set_connection_properties({ updates: [{ connectionId: "edge-1", properties: { cableId: "D001" } }] });
    handlers.stub_connections({ connectionIds: ["edge-1"] });
    const s = handlers.get_schematic({}) as { connections: Res[] };
    const leg = s.connections.find((c) => c.id === "edge-1-src")!;
    expect(leg.stubbed).toBe(true);
    expect(leg.cableId).toBe("D001");
  });
});

describe("connecting to patch-panel jacks follows the same rules as the canvas (#462, #468)", () => {
  const connect = (sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId: string, faces: Res = {}) =>
    handlers.connect_devices({ sourceNodeId, sourcePortId, targetNodeId, targetPortId, ...faces }) as Res;

  it("refuses a jack face that already has a cable, whichever way it was drawn", () => {
    connect("device-26", "pp2-3", "device-17", "deck-xlr-in-1", { sourceFace: "front" });
    expect(() => connect("device-16", "combo-xlr-out", "device-26", "pp2-3", { targetFace: "front" }))
      .toThrow(/already has a connection/);
  });

  it("picks the adapter by the face connected to, not by the port's own connector", () => {
    // TRS rear on a jack whose port connector is RJ45: judged by RJ45 there is no adapter.
    useSchematicStore.setState({
      nodes: st().nodes.map((n) => n.id !== "device-8" ? n : ({
        ...n, data: { ...n.data, ports: (n.data as { ports: { id: string }[] }).ports.map((p) =>
          p.id === "pp-7" ? { ...p, connectorType: "rj45", frontConnectorType: "rj45" } : p) },
      } as SchematicNode)),
    });
    const before = st().edges.length;
    connect("device-16", "combo-xlr-out", "device-8", "pp-7", { targetFace: "rear" });
    expect(st().edges).toHaveLength(before + 2);
    expect(st().pendingIncompatibleConnection).toBeNull();
  });

  it("turns round a device input given as the source", () => {
    const { edgeId } = connect("device-17", "deck-xlr-in-1", "device-26", "pp2-3", { targetFace: "front" });
    expect(edge(edgeId as string)).toMatchObject({ source: "device-26", target: "device-17" });
  });
});
