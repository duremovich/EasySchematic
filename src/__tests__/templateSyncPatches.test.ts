/**
 * Template updates keep a jack the template dropped when a patch made on the Patch Bay runs
 * through it, as they do for a cabled port. No connection is drawn to a patched jack, so it
 * used to be removed and its patch lost, while the dialog said connections were kept.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { getTemplateDrift, keptPortsMessage, syncDeviceWithTemplate } from "../templateSync";
import { getPanelOccupancy, resolvableHops } from "../patchCircuits";
import { DEVICE_TEMPLATES } from "../deviceLibrary";
import type { ConnectionEdge, DeviceData, DeviceTemplate, Port, SchematicNode } from "../types";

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
const st = () => useSchematicStore.getState();

const jack = (id: string, n: number, extra: object = {}) => ({
  id, label: `Port ${n}`, signalType: "analog-audio", direction: "passthrough",
  rearConnectorType: "solder-cup", frontConnectorType: "xlr-3", ...extra,
}) as unknown as Port;
const panelTemplate = (n: number, version: number, id = "user-1"): DeviceTemplate => ({
  id, version, label: "Panel", deviceType: "patch-panel", ports: Array.from({ length: n }, (_, i) => jack(`t${i + 1}`, i + 1)),
}) as DeviceTemplate;
const panel = (id: string, label: string, extra: object = {}): SchematicNode => ({
  id, type: "device", position: { x: 0, y: 0 },
  data: {
    label, deviceType: "patch-panel", templateId: "user-1", templateVersion: 1,
    ports: Array.from({ length: 4 }, (_, i) => jack(`${id}-j${i + 1}`, i + 1, { templatePortId: `t${i + 1}` })), ...extra,
  },
}) as unknown as SchematicNode;
const io = (id: string, direction: "input" | "output"): SchematicNode => ({
  id, type: "device", position: { x: 500, y: 0 },
  data: { label: id, deviceType: "x", ports: [1, 2].map((n) => ({ id: `${id}${n}`, label: `${n}`, signalType: "analog-audio", direction, connectorType: "xlr-3" })) },
}) as unknown as SchematicNode;
const hop = (panelNodeId: string, n: number) => ({ panelNodeId, portId: `${panelNodeId}-j${n}` });
/** src → A jack 3 → B jack 4 → dst, with a label on the cable between the panels. */
const PATCHED = {
  id: "e1", source: "src", sourceHandle: "src1", target: "dst", targetHandle: "dst1",
  data: { signalType: "analog-audio", patchHops: [hop("A", 3), hop("B", 4)], patchSegments: [{}, { label: "TIE-1" }] },
} as unknown as ConnectionEdge;
const wiredTo = (handle: string) => ({
  id: "w", source: "src", sourceHandle: "src2", target: "B", targetHandle: handle, data: { signalType: "analog-audio" },
}) as unknown as ConnectionEdge;

const data = (id: string) => st().nodes.find((n) => n.id === id)!.data as DeviceData;
const labels = (id: string) => data(id).ports.map((p) => p.label);
const patched = () => st().edges.find((e) => e.data?.patchHops?.length)!;
/** Both hops still lead to a jack, the same ones, and the Patch Bay shows them. */
function expectPatchIntact() {
  expect(patched().data!.patchHops).toEqual([hop("A", 3), hop("B", 4)]);
  expect(patched().data!.patchSegments).toEqual([{}, { label: "TIE-1" }]);
  expect(resolvableHops(patched(), st().nodes)).toHaveLength(2);
  const occupancy = getPanelOccupancy(st().nodes, st().edges);
  expect(occupancy.get("A")!.get("A-j3")).toMatchObject({ kind: "hop" });
  expect(occupancy.get("B")!.get("B-j4")).toMatchObject({ kind: "hop" });
}

const load = (extra: { A?: object; B?: object } = {}, edges: ConnectionEdge[] = [PATCHED]) => useSchematicStore.setState({
  nodes: [io("src", "output"), io("dst", "input"), panel("EDITED", "Edited"), panel("A", "FOH", extra.A), panel("B", "Stage", extra.B)],
  edges: structuredClone(edges), customTemplates: [panelTemplate(4, 1)], pendingPortEditConflicts: null, cableIdMap: {}, bundles: {},
});
beforeEach(() => load());

/** Update User Template / Update as Custom from the edited device, down to its first two jacks. */
const update = (fork: boolean) => {
  const next = panelTemplate(2, fork ? 1 : 2, fork ? "custom-fork" : "user-1");
  const d = data("EDITED");
  return st().updateDeviceAndInstances("EDITED",
    { ...d, ports: d.ports.slice(0, 2), templateId: next.id, templateVersion: next.version }, "user-1", next, panelTemplate(4, 1));
};

describe("a template update keeps patched jacks", () => {
  for (const fork of [false, true]) {
    describe(fork ? "Update as Custom" : "Update User Template", () => {
      it("keeps the jacks on every copy, names them, and undoes in one step", () => {
        const before = structuredClone(st().nodes.map((n) => n.data));
        const undoBefore = st().undoSize;
        const { updated, kept } = update(fork);
        expect(updated).toBe(2);
        expect(labels("A")).toEqual(["Port 1", "Port 2", "Port 3"]);
        expect(labels("B")).toEqual(["Port 1", "Port 2", "Port 4"]);
        expectPatchIntact();
        expect(keptPortsMessage(kept)).toBe(
          "Kept ports that aren't in the template because they are still patched: FOH (patched: Port 3), Stage (patched: Port 4)");
        expect(st().undoSize).toBe(undoBefore + 1);
        st().undo();
        expect(st().nodes.map((n) => n.data)).toEqual(before);
        expectPatchIntact();
      });

      it("a stubbed connection, a flipped panel and a virtual one", () => {
        load({ A: { patchFlipped: true }, B: { offCanvas: true } });
        st().convertEdgesToStubs(["e1"]);
        expect(st().edges).toHaveLength(2);
        update(fork);
        expect(labels("A")).toEqual(["Port 1", "Port 2", "Port 3"]);
        expect(labels("B")).toEqual(["Port 1", "Port 2", "Port 4"]);
        expectPatchIntact();
      });
    });
  }

  it("the notice and its Update", () => {
    st().updateCustomTemplate("user-1", panelTemplate(2, 2));
    expect(getTemplateDrift(data("A"), st().customTemplates)).not.toBeNull();
    const undoBefore = st().undoSize;
    const result = st().syncDeviceFromTemplate("A")!;
    expect(result.preview.portsOrphanedWithPatches.map((p) => p.label)).toEqual(["Port 3"]);
    expect(result.preview.portsRemovedSafe.map((p) => p.label)).toEqual(["Port 4"]);
    st().syncDeviceFromTemplate("B");
    expectPatchIntact();
    expect(st().undoSize).toBe(undoBefore + 2);
  });

  it("a cabled port, on either face, is still reported as connected and not twice", () => {
    for (const face of ["rear", "front"]) {
      load({}, [PATCHED, wiredTo(`B-j3-${face}`), { ...wiredTo(`B-j4-${face}`), id: "w2" }]);
      const { kept } = update(false);
      expect(kept).toEqual([{ deviceLabel: "FOH", portLabels: [], patchedLabels: ["Port 3"] }, { deviceLabel: "Stage", portLabels: ["Port 3", "Port 4"] }]);
    }
    load({}, [PATCHED, wiredTo("B-j3-rear")]);
    expect(keptPortsMessage(update(false).kept)).toBe(
      "Kept ports that aren't in the template because they are still connected or patched: FOH (patched: Port 3), Stage (Port 3; patched: Port 4)");
  });

  it("only this panel's own patches count", () => {
    // Pasted panels can share port ids; the patch is on A.
    const sync = syncDeviceWithTemplate(data("A"), panelTemplate(2, 2), "elsewhere", st().edges);
    expect(sync.preview.portsRemovedSafe.map((p) => p.label)).toEqual(["Port 3", "Port 4"]);
    expect(sync.preview.portsOrphanedWithPatches).toEqual([]);
  });

  it("treats a patched jack exactly as it treats a cabled one, renumbered links included", () => {
    const source = DEVICE_TEMPLATES.find((t) => t.label === "XLR Patch Panel 12-Port")!;
    let extras = 0;
    for (const versioned of [true, false]) for (const shift of [0, 1]) for (const drop of [0, 5, 11]) {
      const ports = source.ports.map((p, i) => ({
        ...p, id: `d${i}`, templatePortId: source.ports[i + shift]?.id ?? "gone",
        ...(i % 4 === 3 ? { label: `Mine ${i}` } : {}), ...(i % 3 === 1 ? { frontConnectorType: "bnc" as const } : {}),
      }));
      const d = { label: "P", deviceType: "patch-panel", templateId: source.id, ports, ...(versioned ? { templateVersion: 1 } : {}) } as DeviceData;
      const next = { ...source, version: 2, ports: source.ports.filter((_, i) => i !== drop) };
      const all = ports.map((p) => p.id);
      const cables = all.map((id) => ({ id, source: "x", sourceHandle: "o", target: "dev", targetHandle: `${id}-rear` })) as ConnectionEdge[];
      const patches = all.map((id) => ({ id, source: "x", target: "y", data: { patchHops: [{ panelNodeId: "dev", portId: id }] } })) as unknown as ConnectionEdge[];
      for (const previous of [undefined, source]) {
        const cabled = syncDeviceWithTemplate(d, next, "dev", cables, previous);
        const patchedToo = syncDeviceWithTemplate(d, next, "dev", patches, previous);
        // Ports the template adds get a random id.
        const plain = (r: typeof cabled) => r.updatedData.ports.map((p) => (all.includes(p.id) ? p : { ...p, id: "new" }));
        expect(plain(patchedToo)).toEqual(plain(cabled));
        expect(patchedToo.preview.portsOrphanedWithPatches).toEqual(cabled.preview.portsOrphanedWithEdges);
        expect(patchedToo.preview.portsRemovedSafe).toEqual([]);
        extras += cabled.preview.portsOrphanedWithEdges.length;
      }
    }
    expect(extras).toBeGreaterThan(0);
  });
});
