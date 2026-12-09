/**
 * #451 — stubbing the connections on a patch panel lost every jack's far-end device.
 *
 * A panel jack reported the device at the other end of the connection it is wired to.
 * Stub that connection and the other end of the panel's leg is a stub tag, not a device,
 * so the Patch Bay card and the Patch Panel Schedule read "Unknown" with no port or room,
 * while the cable ID — read off the store's map — still showed. A stubbed connection now
 * reports exactly what the same connection drawn in full does.
 *
 * Built on the seeded fixture's PP-01 (device-8): jack 1 runs SW-01 → PP-01 rear and
 * PP-01 front → laptop; jack 6 carries the deck's audio to FOH.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { ConnectionEdge, SchematicFile, SchematicNode } from "../types";
import fixture from "../testSchematic/schematic.json";
import { getPanelOccupancy, resolvePortDisplay } from "../patchCircuits";
import { computePatchPanelSchedule } from "../patchPanelSchedule";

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

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  if (!globalThis.crypto?.randomUUID) {
    (globalThis as { crypto?: unknown }).crypto = {
      randomUUID: () => "test-" + Math.random().toString(36).slice(2),
    };
  }
  ({ useSchematicStore } = await import("../store"));
});

const file = fixture as unknown as SchematicFile;
const state = () => useSchematicStore.getState();
const PANEL = "device-8";
/** Every connection on PP-01's jacks 1 and 6, both faces. */
const PANEL_EDGES = ["edge-5", "edge-6", "edge-9", "edge-10"];

beforeEach(() => {
  useSchematicStore.setState({
    nodes: structuredClone(file.nodes) as SchematicNode[],
    edges: structuredClone(file.edges) as ConnectionEdge[],
    cableIdMap: {},
  });
  // Assign (and persist) cable IDs first, so the stubbed legs inherit the IDs the full
  // connections carried and the two sides can be compared field for field.
  state().recomputeCableIds();
});

/** What the Patch Bay card shows for a jack, the way PatchPanelRenderer resolves it. */
function bayFaces(portId: string) {
  const s = state();
  const d = resolvePortDisplay(
    PANEL, portId, getPanelOccupancy(s.nodes, s.edges), s.nodes, s.edges,
    (e) => s.cableIdMap[e.id] ?? (e.data?.cableId as string | undefined) ?? "—",
  );
  return { rear: d?.rear, front: d?.front };
}

/** The Patch Panel Schedule's row for a jack, minus the edge id (the legs have new ids). */
function scheduleRow(portId: string) {
  const s = state();
  const row = computePatchPanelSchedule(s.nodes, s.edges).find((r) => r.rowId === `${PANEL}:${portId}`)!;
  const { edgeId: _edgeId, ...rest } = row;
  return rest;
}

function stubAll(ids: string[]) {
  for (const id of ids) state().convertEdgeToStubs(id);
  state().recomputeCableIds();
}

describe("a patch panel jack on a stubbed connection (#451)", () => {
  it("names the far devices on the Patch Bay exactly as the full connection does", () => {
    const full = { pp1: bayFaces("pp-1"), pp6: bayFaces("pp-6") };
    // Premise: the full connections resolve real devices, not placeholders.
    expect(full.pp1.rear?.farLabel).not.toBe("Unknown");
    expect(full.pp1.front?.farLabel).not.toBe("Unknown");
    expect(full.pp1.rear?.farPortLabel).not.toBe("");

    stubAll(PANEL_EDGES);
    // Premise: every jack's connection really is stubbed now.
    expect(state().edges.filter((e) => PANEL_EDGES.includes(e.id))).toHaveLength(0);

    expect({ pp1: bayFaces("pp-1"), pp6: bayFaces("pp-6") }).toEqual(full);
  });

  it("fills the Patch Panel Schedule's remote and cable columns exactly as the full connection does", () => {
    const full = { pp1: scheduleRow("pp-1"), pp6: scheduleRow("pp-6") };
    expect(full.pp1.rearRemoteDevice).not.toBe("Unknown");
    expect(full.pp1.rearCableId).not.toBe("");

    stubAll(PANEL_EDGES);

    expect({ pp1: scheduleRow("pp-1"), pp6: scheduleRow("pp-6") }).toEqual(full);
  });

  it("still names a drawn-in-full neighbour when only the far side of it is stubbed", () => {
    // Stubbing one face leaves the other face's full connection reading as before.
    const fullFront = bayFaces("pp-1").front;
    stubAll(["edge-5"]);
    expect(bayFaces("pp-1").front).toEqual(fullFront);
  });

  it("names the adapter a stubbed jack runs to, as the full connection does — hidden or not", () => {
    // PP-01 front 1 → RJ45 coupler → laptop, the coupler hidden on the canvas.
    const coupler = {
      id: "dev-coupler", type: "device", position: { x: 0, y: 0 },
      data: {
        label: "RJ45 Coupler", deviceType: "adapter", adapterVisibility: "force-hide",
        ports: [
          { id: "rj45-a", label: "RJ45 A", signalType: "ethernet", direction: "input", connectorType: "rj45" },
          { id: "rj45-b", label: "RJ45 B", signalType: "ethernet", direction: "output", connectorType: "rj45" },
        ],
      },
    } as unknown as SchematicNode;
    useSchematicStore.setState((s) => ({
      nodes: [...s.nodes, coupler],
      edges: [
        ...s.edges.map((e) => (e.id === "edge-6" ? { ...e, target: "dev-coupler", targetHandle: "rj45-a" } : e)),
        { id: "e-coupler-laptop", source: "dev-coupler", sourceHandle: "rj45-b",
          target: "device-18", targetHandle: "laptop-lan-in",
          data: { signalType: "ethernet" } } as unknown as ConnectionEdge,
      ],
    }));
    state().recomputeCableIds();
    const full = bayFaces("pp-1").front;
    expect(full?.farLabel).toBe("RJ45 Coupler");

    stubAll(["edge-6"]);
    expect(bayFaces("pp-1").front).toEqual(full);
  });
});
