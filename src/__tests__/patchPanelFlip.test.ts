/**
 * #238 — each panel can be flipped so signal goes in at the front and out at the rear. The
 * Patch Bay, the strips and the schedule follow it; connections and patch hops don't change.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { ConnectionEdge, DeviceData, DeviceTemplate, SchematicNode } from "../types";
import { checkHopConnectors, connectionEndPoints, getPanelOccupancy, misfitJacks, resolvePortDisplay } from "../patchCircuits";
import {
  buildPatchPanelScheduleCsv, computePatchPanelSchedule, getPatchPanelScheduleTableData, PATCH_PANEL_LEGACY_COLUMN_IDS, resolvePatchPanelHiddenColumns,
} from "../patchPanelSchedule";
import { computeCableSchedule } from "../cableSchedule";
import { createDefaultPatchPanelScheduleLayout } from "../reportLayout";
import { planDeviceSwap } from "../deviceSwap";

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
  ({ useSchematicStore } = await import("../store"));
});

const device = (id: string, label: string, deviceType: string, ports: object[], x: number) =>
  ({ id, type: "device", position: { x, y: 0 }, data: { label, deviceType, ports } }) as unknown as SchematicNode;
/** XLR on the front, bare wire punched down behind. */
const dmx = (id: string) => ({
  id, label: "DMX1", signalType: "dmx", direction: "passthrough",
  rearConnectorType: "punch-down-110", frontConnectorType: "xlr-5",
});

// #433: console → FOH panel → permanent wiring → stage panel → fixture.
const NODES = [
  device("console", "Lighting Console", "lighting-console",
    [{ id: "out", label: "DMX A", signalType: "dmx", direction: "output", connectorType: "xlr-5" }], 0),
  device("foh", "FOH Panel", "patch-panel", [dmx("f1")], 320),
  device("stage", "Stage Panel", "patch-panel", [dmx("s1")], 640),
  device("dimmer", "Dimmer", "lighting-fixture",
    [{ id: "in", label: "DMX In", signalType: "dmx", direction: "input", connectorType: "xlr-5" }], 960),
];
const EDGE = {
  id: "e1", source: "console", target: "dimmer", sourceHandle: "out", targetHandle: "in",
  data: {
    signalType: "dmx",
    patchHops: [{ panelNodeId: "foh", portId: "f1" }, { panelNodeId: "stage", portId: "s1" }],
  },
} as unknown as ConnectionEdge;

const state = () => useSchematicStore.getState();
const rows = () => computePatchPanelSchedule(state().nodes, state().edges);
const row = (panelId: string) => rows().find((r) => r.panelId === panelId)!;
const flip = (id: string) => state().patchDeviceData(id, { patchFlipped: true });
const flipped = (id: string) => (state().nodes.find((n) => n.id === id)!.data as DeviceData).patchFlipped;

beforeEach(() => useSchematicStore.setState({
  nodes: structuredClone(NODES), edges: structuredClone([EDGE]), cableIdMap: {}, hideAdapters: false,
}));

describe("a flipped patch panel (#238)", () => {
  it("reads FOH front to rear and stage rear to front in the schedule (#433)", () => {
    const stageBefore = row("stage");
    expect(row("foh")).toMatchObject({ face: "Passthrough", rearRemoteDevice: "Lighting Console", frontRemoteDevice: "Stage Panel" });

    flip("foh");
    expect(row("foh")).toMatchObject({
      face: "Front to rear",
      frontRemoteDevice: "Lighting Console", frontRemotePort: "DMX A",
      rearRemoteDevice: "Stage Panel", rearRemotePort: "DMX1",
    });
    // The console's cable now meets the XLR on the front, and the permanent run is wire at both ends.
    expect(row("foh").frontCableId).toMatch(/-A$/);
    expect(row("foh").rearCableId).toMatch(/-B$/);
    expect(row("foh").rearCableType).toBe(row("stage").rearCableType);
    expect(row("stage")).toMatchObject({ face: "Passthrough", rearRemoteDevice: "FOH Panel", frontRemoteDevice: "Dimmer" });
    expect(row("stage").frontCableType).toBe(stageBefore.frontCableType);
  });

  it("swaps a patched jack's faces on the Patch Bay, label overrides included", () => {
    state().setPatchSegmentOverride("e1", 0, { label: "TIE-07" });
    const display = () => resolvePortDisplay(
      "foh", "f1", getPanelOccupancy(state().nodes, state().edges), state().nodes, state().edges, () => "L001")!;
    const before = display();
    flip("foh");
    expect(display()).toEqual({ ...before, rear: before.front, front: before.rear });
    expect(display().front).toMatchObject({ cableLabel: "TIE-07", segIndex: 0, overridden: true });
  });

  it("leaves a panel wired on the schematic on its real faces, and says the direction", () => {
    useSchematicStore.setState({ edges: [
      { ...EDGE, target: "foh", targetHandle: "f1-front", data: { signalType: "dmx" } } as ConnectionEdge,
    ] });
    const before = row("foh");
    flip("foh");
    expect(row("foh")).toEqual({ ...before, face: "Front to rear" });
    expect(row("foh").frontRemoteDevice).toBe("Lighting Console");
  });

  it("checks connectors against the face each cable now meets", () => {
    const node = { ...NODES[1], data: { ...NODES[1].data, ports: [{ ...dmx("f1"), rearConnectorType: "rj45" }] } } as SchematicNode;
    const check = (patchFlipped?: boolean) => {
      const nodes = [NODES[0], { ...node, data: { ...node.data, patchFlipped } } as SchematicNode, NODES[3]];
      const edge = { ...EDGE, data: { signalType: "dmx" } } as ConnectionEdge;
      const { src, tgt } = connectionEndPoints(edge, nodes, [edge]);
      return checkHopConnectors(edge, nodes, { panelNodeId: "foh", portId: "f1" }, src, tgt);
    };
    expect(check()).toMatchObject({ face: "rear", otherLabel: "Lighting Console DMX A" });
    expect(check(true)).toMatchObject({ face: "rear", otherLabel: "Dimmer DMX In" });
  });

  it("stays a passthrough row for column hiding and the CSV", () => {
    flip("foh");
    flip("stage");
    expect([...resolvePatchPanelHiddenColumns(rows(), undefined)]).toEqual([...PATCH_PANEL_LEGACY_COLUMN_IDS]);
    const csv = buildPatchPanelScheduleCsv(rows(), "x", "d");
    expect(csv).toMatch(/FOH Panel,.*Front to rear,DMX1,.*Lighting Console/);
  });

  it("changes no connection, patch hop or cable ID", () => {
    state().recomputeCableIds();
    const edges = structuredClone(state().edges);
    const ids = computeCableSchedule(state().nodes, state().edges).map((r) => [r.cableId, r.sourceDevice, r.targetDevice]);
    flip("foh");
    state().recomputeCableIds();
    expect(state().edges).toEqual(edges);
    expect(computeCableSchedule(state().nodes, state().edges).map((r) => [r.cableId, r.sourceDevice, r.targetDevice])).toEqual(ids);
  });

  it("lists the patches a flip leaves not mating, and flipping back restores everything", () => {
    // XLR console → rear XLR / front RJ45 → RJ45 device: fits one way round only.
    useSchematicStore.setState((s) => ({
      nodes: s.nodes.map((n) => {
        const data = n.data as DeviceData;
        if (n.id === "foh") return { ...n, data: { ...data, ports: [{ ...data.ports[0], rearConnectorType: "xlr-5", frontConnectorType: "rj45" }] } } as SchematicNode;
        if (n.id === "dimmer") return { ...n, data: { ...data, ports: [{ ...data.ports[0], connectorType: "rj45" }] } } as SchematicNode;
        return n;
      }),
      edges: [{ ...EDGE, data: { signalType: "dmx", patchHops: [{ panelNodeId: "foh", portId: "f1" }] } } as ConnectionEdge],
    }));
    const misfits = () => misfitJacks("foh", state().nodes, state().edges);
    const nodes = structuredClone(state().nodes);
    const before = { rows: rows(), cables: computeCableSchedule(state().nodes, state().edges) };
    expect(misfits()).toEqual([]);

    flip("foh");
    expect(misfits()).toEqual(["f1"]);
    expect(state().edges[0].data?.patchHops).toHaveLength(1);

    state().patchDeviceData("foh", { patchFlipped: undefined });
    expect(misfits()).toEqual([]);
    expect({ rows: rows(), cables: computeCableSchedule(state().nodes, state().edges) }).toEqual(before);
    expect(JSON.stringify(state().nodes)).toBe(JSON.stringify(nodes));
  });

  it("prints the direction in the PDF's narrow Face column, and words everywhere else", () => {
    flip("foh");
    const layout = createDefaultPatchPanelScheduleLayout();
    const [table] = getPatchPanelScheduleTableData(rows(), layout);
    expect(table.rows.map((r) => [r.panel, r.face])).toEqual([["FOH Panel", "F>R"], ["Stage Panel", "R>F"]]);
    expect(rows().map((r) => r.face)).toEqual(["Front to rear", "Passthrough"]);
  });

  it("survives swapping the panel for another model, but not for something that isn't a panel", () => {
    const swap = (deviceType: string) => {
      const node = state().nodes.find((n) => n.id === "foh")!;
      const template = { id: `t-${deviceType}`, deviceType, label: "New", ports: [dmx("n1")] } as unknown as DeviceTemplate;
      state().swapDevice("foh", planDeviceSwap(node.data as DeviceData, "foh", template, state().edges));
    };
    flip("foh");
    swap("patch-panel");
    expect(flipped("foh")).toBe(true);
    swap("amplifier");
    expect(flipped("foh")).toBeUndefined();
  });

  it("undoes and redoes", () => {
    flip("foh");
    state().undo();
    expect(flipped("foh")).toBeUndefined();
    state().redo();
    expect(flipped("foh")).toBe(true);
  });

  it("survives save and open, and the browser's autosave", () => {
    flip("foh");
    const file = JSON.parse(JSON.stringify(state().exportToJSON()));
    state().saveToLocalStorage();
    useSchematicStore.setState({ nodes: [], edges: [] });
    state().importFromJSON(file);
    expect(flipped("foh")).toBe(true);
    expect(flipped("stage")).toBeUndefined();

    flip("foh");
    state().saveToLocalStorage();
    useSchematicStore.setState({ nodes: [], edges: [] });
    state().loadFromLocalStorage();
    expect(flipped("foh")).toBe(true);
  });

  it("is carried by copy and paste", () => {
    flip("foh");
    useSchematicStore.setState((s) => ({ nodes: s.nodes.map((n) => ({ ...n, selected: n.id === "foh" })) }));
    state().copySelected();
    state().pasteClipboard();
    const pasted = state().nodes.filter((n) => n.type === "device" && !NODES.some((o) => o.id === n.id));
    expect(pasted.map((n) => (n.data as DeviceData).patchFlipped)).toEqual([true]);
  });
});
