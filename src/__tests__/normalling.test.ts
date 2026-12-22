import { describe, it, expect, beforeEach } from "vitest";
import { normalLinks, normalTopToBottom, pruneNormals, setNormal } from "../normalling";
import { parseJsonImport } from "../import/parseJson";
import { validateTemplate } from "../import/validate";
import { syncDeviceWithTemplate } from "../templateSync";
import { templatePortsToDrafts } from "../deviceEditorApply";
import { buildImportResult, type DeviceMatch } from "../csvImport";
import { computePatchPanelSchedule } from "../patchPanelSchedule";
import { useSchematicStore } from "../store";
import type { DeviceData, DeviceTemplate, Port } from "../types";

const circuit = (id: string, extra: Partial<Port> = {}): Port => ({
  id, label: id.toUpperCase(), signalType: "analog-audio", direction: "passthrough",
  rearConnectorType: "punch-down-110", frontConnectorType: "trs-quarter", ...extra,
});

const bay: DeviceTemplate = {
  id: "bay", deviceType: "patch-panel", label: "Bay",
  ports: [circuit("a", { normalledTo: "c", normalling: "full" }), circuit("b"), circuit("c"), circuit("d")],
};

const place = (tpl: DeviceTemplate) => {
  useSchematicStore.getState().addDevice(tpl, { x: 0, y: 0 });
  const nodes = useSchematicStore.getState().nodes;
  return nodes[nodes.length - 1];
};

beforeEach(() => useSchematicStore.setState({ nodes: [], edges: [] }));

describe("normalling helpers", () => {
  it("sees a link from both ends", () => {
    const links = normalLinks(bay.ports);
    expect(links.get("a")).toEqual({ partnerId: "c", type: "full", role: "source" });
    expect(links.get("c")).toEqual({ partnerId: "a", type: "full", role: "destination" });
    expect(links.has("b")).toBe(false);
  });

  it("gives a circuit one partner at most", () => {
    const next = setNormal(bay.ports, "b", "c", "half");
    expect(next[0].normalledTo).toBeUndefined();
    expect(next[1]).toMatchObject({ normalledTo: "c", normalling: "half" });
    expect(normalLinks(setNormal(next, "b", undefined, "half")).size).toBe(0);
  });

  it("pairs the top row with the bottom row", () => {
    const next = normalTopToBottom(bay.ports, "half");
    expect(next.map((p) => p.normalledTo)).toEqual(["c", "d", undefined, undefined]);
  });

  it("drops a link to a deleted port", () => {
    const pruned = pruneNormals(bay.ports.filter((p) => p.id !== "c"));
    expect(pruned[0]).not.toHaveProperty("normalledTo");
    expect(pruned[0]).not.toHaveProperty("normalling");
  });
});

describe("normalling survives the ways a port gets copied", () => {
  it("JSON import", () => {
    const { templates } = parseJsonImport(JSON.stringify(bay));
    expect(templates[0].template.ports![0]).toMatchObject({ normalledTo: "c", normalling: "full" });
    expect(validateTemplate(templates[0].template).errors.join()).not.toContain("normal");
  });

  it("JSON import reports a link to a missing port", () => {
    const bad = { ...bay, ports: [circuit("a", { normalledTo: "zz", normalling: "full" })] };
    expect(validateTemplate(bad).errors.join()).toContain("normalledTo");
  });

  it("placement, on the new ids", () => {
    const ports = (place(bay).data as DeviceData).ports;
    expect(ports[0]).toMatchObject({ normalledTo: ports[2].id, normalling: "full" });
  });

  it("revert to template, on the device's ids", () => {
    const device = place(bay).data as DeviceData;
    const rows = templatePortsToDrafts(bay.ports, device.ports);
    expect(rows[0].normalledTo).toBe(device.ports[2].id);
  });

  it("template sync takes the template's normals, and keeps ones set on the device", () => {
    const node = place({ ...bay, ports: [circuit("a"), circuit("b"), circuit("c"), circuit("d")] });
    const plain = node.data as DeviceData;
    const taken = syncDeviceWithTemplate(plain, bay, node.id, []).updatedData.ports;
    expect(taken[0]).toMatchObject({ normalledTo: taken[2].id, normalling: "full" });

    const programmed = { ...plain, ports: setNormal(plain.ports, plain.ports[0].id, plain.ports[1].id, "half") };
    const kept = syncDeviceWithTemplate(programmed, bay, node.id, []).updatedData.ports;
    expect(kept[0]).toMatchObject({ normalledTo: kept[1].id, normalling: "half" });
  });

  it("reaches the patch panel schedule", () => {
    place(bay);
    const { nodes, edges } = useSchematicStore.getState();
    const rows = computePatchPanelSchedule(nodes, edges);
    expect(rows.map((r) => r.normalling)).toEqual(["Full to C", "None", "Full from A", "None"]);
  });
});

describe("normalling when the template changes (#484)", () => {
  /** The pairs as labels, e.g. "A>C full"; stored links are counted too, so a hidden second pair shows. */
  const pairs = (ports: Port[]) => {
    const label = (id?: string) => ports.find((p) => p.id === id)?.label ?? "missing";
    return ports.filter((p) => p.normalledTo).map((p) => `${p.label}>${label(p.normalledTo)} ${p.normalling}`);
  };
  const v = (version: number, ports: Port[]): DeviceTemplate => ({ ...bay, version, ports });
  const v1 = v(1, bay.ports);
  const placed = () => {
    const node = place(v1);
    return { id: node.id, data: node.data as DeviceData };
  };
  const edited = (d: DeviceData, from: number, to: number | undefined, type: "full" | "half" = "full"): DeviceData =>
    ({ ...d, ports: setNormal(d.ports, d.ports[from].id, to === undefined ? undefined : d.ports[to].id, type) });
  const sync = (d: DeviceData, next: DeviceTemplate, prev?: DeviceTemplate) => syncDeviceWithTemplate(d, next, "n", [], prev);

  it("changes, moves and removals reach an untouched copy", () => {
    const { data } = placed();
    const after = (ports: Port[]) => pairs(sync(data, v(2, ports), v1).updatedData.ports);
    expect(after(setNormal(bay.ports, "a", "c", "half"))).toEqual(["A>C half"]);
    expect(after(setNormal(bay.ports, "b", "c", "half"))).toEqual(["B>C half"]);
    expect(after(setNormal(bay.ports, "a", undefined, "half"))).toEqual([]);
  });

  it("changes reach copies through the store, in one undo step", () => {
    const { id } = placed();
    const ports = () => (useSchematicStore.getState().nodes.find((n) => n.id === id)!.data as DeviceData).ports;
    useSchematicStore.getState().propagateTemplateToInstances("bay", v(2, setNormal(bay.ports, "a", "c", "half")), undefined, v1);
    expect(pairs(ports())).toEqual(["A>C half"]);
    useSchematicStore.getState().undo();
    expect(pairs(ports())).toEqual(["A>C full"]);
  });

  it("a user's re-pairing survives alone, while untouched circuits still follow the template", () => {
    const four = [...bay.ports, circuit("e"), circuit("f")];
    const t1 = v(1, four);
    const d = place(t1).data as DeviceData;
    const mine = edited(d, 1, 2, "half"); // B>C, taking C from A
    const next = v(2, setNormal(four, "e", "f", "full"));
    expect(pairs(sync(mine, next, t1).updatedData.ports)).toEqual(["B>C half", "E>F full"]);
    expect(pairs(sync(mine, next).updatedData.ports)).toEqual(["B>C half"]);
  });

  it("a pair the user cleared stays cleared", () => {
    const { data } = placed();
    const cleared = edited(data, 0, undefined);
    expect(pairs(sync(cleared, v(2, setNormal(bay.ports, "b", "d", "full")), v1).updatedData.ports)).toEqual(["B>D full"]);
  });

  it("a copy on an older version isn't mistaken for one the user cleared", () => {
    const old = place(v(1, bay.ports.map((p) => circuit(p.id)))).data as DeviceData;
    expect(pairs(sync(old, v(3, bay.ports), v(2, bay.ports)).updatedData.ports)).toEqual(["A>C full"]);
  });

  it("without the previous template, a device with normals keeps exactly its own and the preview says so", () => {
    const { data } = placed();
    const next = v(2, setNormal(bay.ports, "a", "c", "half"));
    const kept = sync(data, next);
    expect(pairs(kept.updatedData.ports)).toEqual(["A>C full"]);
    expect(kept.preview).toMatchObject({ normallingChanges: [], normallingKept: true });
    const applied = sync(data, next, v1).preview;
    expect(applied).toMatchObject({ normallingChanges: ["A: Full normal to C → Half normal to C"], normallingKept: false });
  });

  it("leaves an installed card's own pair alone, and out of the all-or-nothing rule", () => {
    const { data } = placed();
    const bare = edited(data, 0, undefined);
    const card = [circuit("x", { normalledTo: "y", normalling: "half" }), circuit("y")];
    const fitted: DeviceData = { ...bare, ports: [...bare.ports, ...card], slots: [{ slotId: "s", label: "S", slotFamily: "f", portIds: ["x", "y"] }] };
    expect(pairs(sync(fitted, v(2, bay.ports)).updatedData.ports)).toEqual(["A>C full", "X>Y half"]);
  });
});

describe("normalling keeps to real circuits (#484)", () => {
  it("CSV import re-points a matched template's normals", () => {
    const match = (template: DeviceTemplate | null): DeviceMatch =>
      ({ csvName: "", template, score: 100, inferredPorts: [circuit("i", { direction: "input" })] });
    const { nodes } = buildImportResult(
      [{ sourceDevice: "Bay 1", sourcePort: "A", destDevice: "Amp", destPort: "I", signalType: "analog-audio", sourceRoom: "", destRoom: "" }],
      new Map([["Bay 1", match(bay)], ["Amp", match(null)]]),
    );
    const ports = nodes.map((n) => n.data as DeviceData).find((d) => d.deviceType === "patch-panel")!.ports;
    expect(ports[0]).toMatchObject({ normalledTo: ports[2].id, normalling: "full" });
  });

  it("drops a link when either end is no longer a passthrough circuit", () => {
    for (const moved of ["a", "c"]) {
      const ports = bay.ports.map((p) => p.id === moved ? { ...p, direction: "input" as const } : p);
      expect(pruneNormals(ports).some((p) => p.normalledTo || p.normalling)).toBe(false);
    }
  });
});
