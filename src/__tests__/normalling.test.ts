import { describe, it, expect, beforeEach } from "vitest";
import { normalLinks, normalTopToBottom, pruneNormals, setNormal } from "../normalling";
import { parseJsonImport } from "../import/parseJson";
import { validateTemplate } from "../import/validate";
import { syncDeviceWithTemplate } from "../templateSync";
import { templatePortsToDrafts } from "../deviceEditorApply";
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
