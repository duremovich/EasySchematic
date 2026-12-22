import { describe, it, expect, beforeEach } from "vitest";
import { getPanelOccupancy, patchPanelPickerTemplates, resolvePortDisplay } from "../patchCircuits";
import { computePatchPanelSchedule } from "../patchPanelSchedule";
import { buildCableScheduleCsv, computeCableSchedule } from "../cableSchedule";
import { useSchematicStore } from "../store";
import type { ConnectionEdge, DeviceTemplate, Port } from "../types";

const jack = (id: string, label: string): Port => ({
  id, label, signalType: "analog-audio", direction: "passthrough",
  rearConnectorType: "trs-quarter", frontConnectorType: "trs-quarter",
});
const plate: DeviceTemplate = {
  id: "plate", deviceType: "wall-plate", label: "Stage Box", ports: [jack("a", "A"), jack("b", "B")],
};

const state = () => useSchematicStore.getState();

beforeEach(() => useSchematicStore.setState({ nodes: [], edges: [] }));

describe("wall plates in the Patch Bay", () => {
  it("are offered by the panel picker only when they have passthrough jacks", () => {
    const plain = { ...plate, id: "plain", ports: [{ ...jack("a", "A"), direction: "input" as const }] };
    expect(patchPanelPickerTemplates([plate, plain], []).map((t) => t.id)).toEqual(["plate"]);
  });

  it("name the jack at the other end of a patch cable, not the jack itself (#458)", () => {
    state().addDevice(plate, { x: 0, y: 0 });
    const node = state().nodes[0];
    const [a, b] = (node.data as { ports: Port[] }).ports;
    const cable: ConnectionEdge = {
      id: "e1", source: node.id, target: node.id,
      sourceHandle: `${a.id}-front`, targetHandle: `${b.id}-front`,
      data: { signalType: "analog-audio" },
    };
    useSchematicStore.setState({ edges: [cable] });
    const occupancy = getPanelOccupancy(state().nodes, state().edges);
    const far = (port: Port) =>
      resolvePortDisplay(node.id, port.id, occupancy, state().nodes, state().edges, () => "C1")?.front?.farPortLabel;
    expect(far(a)).toBe("B");
    expect(far(b)).toBe("A");
    const rows = computePatchPanelSchedule(state().nodes, state().edges);
    expect(rows.map((r) => r.frontRemotePort)).toEqual(["B", "A"]);
  });
});

describe("notes in the schedules", () => {
  it("reports port notes and the cable's own note", () => {
    state().addDevice({ ...plate, ports: [{ ...jack("a", "A"), notes: "Pair 3, blue" }, jack("b", "B")] }, { x: 0, y: 0 });
    const node = state().nodes[0];
    const [a, b] = (node.data as { ports: Port[] }).ports;
    useSchematicStore.setState({ edges: [{
      id: "e1", source: node.id, target: node.id,
      sourceHandle: `${a.id}-front`, targetHandle: `${b.id}-front`,
      data: { signalType: "analog-audio", notes: "Spare" },
    }] });
    expect(computePatchPanelSchedule(state().nodes, state().edges).map((r) => r.portNotes))
      .toEqual(["Pair 3, blue", ""]);
    const rows = computeCableSchedule(state().nodes, state().edges);
    expect(rows[0]).toMatchObject({ notes: "Spare", portNotes: "Source: Pair 3, blue" });
    expect(buildCableScheduleCsv(rows, "x")).toContain("Spare");
  });
});
