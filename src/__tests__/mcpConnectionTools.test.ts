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
type Res = Record<string, unknown>;

beforeEach(() => {
  useSchematicStore.setState({
    nodes: structuredClone(file.nodes) as SchematicNode[],
    edges: structuredClone(file.edges) as ConnectionEdge[],
  });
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

describe("stub_connections", () => {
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
