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
import { checkHopConnectors, connectionEndPoints, getPanelOccupancy, resolvePortDisplay } from "../patchCircuits";
import { computePatchPanelSchedule } from "../patchPanelSchedule";
import { resolveHiddenAdapterIds } from "../adapterVisibility";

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

const hiddenAdapters = () => resolveHiddenAdapterIds(state().nodes, state().hideAdapters, state().edges);

/** What the Patch Bay card shows for a jack, the way PatchPanelRenderer resolves it. */
function bayFaces(portId: string) {
  const s = state();
  const d = resolvePortDisplay(
    PANEL, portId, getPanelOccupancy(s.nodes, s.edges), s.nodes, s.edges,
    (e) => s.cableIdMap[e.id] ?? (e.data?.cableId as string | undefined) ?? "—",
    hiddenAdapters(),
  );
  return { rear: d?.rear, front: d?.front };
}

/** The Patch Panel Schedule's row for a jack, minus the edge id (the legs have new ids). */
function scheduleRow(portId: string) {
  const s = state();
  const row = computePatchPanelSchedule(s.nodes, s.edges, undefined, undefined, hiddenAdapters()).find((r) => r.rowId === `${PANEL}:${portId}`)!;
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

  /** PP-01 front 1 → RJ45 coupler → laptop. */
  function addCoupler(adapterVisibility: "force-hide" | "force-show") {
    const coupler = {
      id: "dev-coupler", type: "device", position: { x: 0, y: 0 },
      data: {
        label: "RJ45 Coupler", deviceType: "adapter", adapterVisibility,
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
  }

  it("reads through a hidden adapter to the real device, in full and stubbed (#470)", () => {
    const direct = { bay: bayFaces("pp-1").front, row: scheduleRow("pp-1") };
    addCoupler("force-hide");
    const full = { bay: bayFaces("pp-1").front, row: scheduleRow("pp-1") };
    expect(full).toEqual(direct);

    stubAll(["edge-6"]);
    expect({ bay: bayFaces("pp-1").front, row: scheduleRow("pp-1") }).toEqual(full);
  });

  it("still names an adapter that is drawn (#470)", () => {
    addCoupler("force-show");
    expect(bayFaces("pp-1").front?.farLabel).toBe("RJ45 Coupler");
    expect(scheduleRow("pp-1").frontRemoteDevice).toBe("RJ45 Coupler");

    stubAll(["edge-6"]);
    expect(bayFaces("pp-1").front?.farLabel).toBe("RJ45 Coupler");
    expect(scheduleRow("pp-1").frontRemoteDevice).toBe("RJ45 Coupler");
  });

  it("reads a patched connection through a hidden adapter but types the cable by its plug (#470)", () => {
    addCoupler("force-hide");
    // Patch the coupler's own leg on to PP-02: its near end is the hidden coupler.
    useSchematicStore.setState((s) => ({
      nodes: s.nodes.map((n) => n.id !== "dev-coupler" ? n : ({
        ...n, data: { ...n.data, ports: (n.data as { ports: { id: string }[] }).ports.map((p) =>
          p.id === "rj45-b" ? { ...p, connectorType: "ethercon" } : p) },
      } as SchematicNode)),
    }));
    state().addEdgePatchHop("e-coupler-laptop", { panelNodeId: "device-26", portId: "pp2-1" });
    const s = state();
    const edge = s.edges.find((e) => e.id === "e-coupler-laptop")!;
    const { src } = connectionEndPoints(edge, s.nodes, s.edges, hiddenAdapters());
    expect(src.label).toBe("PP-01");
    expect(src.port?.connectorType).toBe("ethercon");
    const row = computePatchPanelSchedule(s.nodes, s.edges, undefined, undefined, hiddenAdapters())
      .find((r) => r.rowId === "device-26:pp2-1")!;
    expect(row.rearRemoteDevice).toBe("PP-01");
  });

  it("gives the assign-mode connector check the real far device (#457)", () => {
    // edge-15: PoE switch → camera, RJ45 at both ends. A jack that is RJ45 behind and BNC in front.
    useSchematicStore.setState((s) => ({
      nodes: s.nodes.map((n) => n.id !== PANEL ? n : ({
        ...n, data: { ...n.data, ports: (n.data as { ports: { id: string }[] }).ports.map((p) =>
          p.id === "pp-2" ? { ...p, frontConnectorType: "bnc" } : p) },
      } as SchematicNode)),
    }));
    const check = (id: string) => {
      const s = state();
      const edge = s.edges.find((e) => e.id === id)!;
      const { src, tgt } = connectionEndPoints(edge, s.nodes, s.edges);
      return checkHopConnectors(edge, s.nodes, { panelNodeId: PANEL, portId: "pp-2" }, src, tgt);
    };
    const full = check("edge-15");
    expect(full).toMatchObject({ face: "front", panelConnector: "bnc", otherConnector: "rj45" });

    stubAll(["edge-15"]);
    expect(check("edge-15-src")).toEqual(full);
  });
});
