/** Source and destination slot columns in the cable schedule (#493). */
import { describe, it, expect } from "vitest";
import { computeCableSchedule, getCableScheduleTableData } from "../cableSchedule";
import { resolveCableScheduleHiddenColumns, storedCableScheduleHiddenColumns } from "../cableScheduleEdit";
import { createDefaultCableScheduleLayout, resolveLayout } from "../reportLayout";
import { makeDevice, makeEdge, makePort, makeStubPair } from "../routingHarness/fixtures";
import type { DeviceData, SchematicNode } from "../types";

const out = makePort("SDI OUT 1", "sdi", "output");
const onCard = makePort("SDI IN 1", "sdi", "input");
const onModule = makePort("SDI IN 1", "sdi", "input");
const ownPort = makePort("REF", "sdi", "input");

const camera = makeDevice({ id: "cam", x: 0, y: 0, ports: [out] });
const router = makeDevice({ id: "router", x: 600, y: 0, ports: [onCard, onModule, ownPort] });
(router.data as DeviceData).slots = [
  { slotId: "s1", label: "Slot 1", portIds: [onCard.id] },
  { slotId: "s2", label: "Slot 2", portIds: [] },
  { slotId: "s2/a", parentSlotId: "s2", label: "Bay A", portIds: [onModule.id] },
];
const nodes: SchematicNode[] = [camera, router];
const to = (id: string, handle: string, data = {}) =>
  makeEdge({ id, source: "cam", sourceHandle: out.id, target: "router", targetHandle: handle, signalType: "sdi", data });

describe("cable schedule slot columns (#493)", () => {
  it("names the slot, the parent and child of a nested one, and leaves other ports blank", () => {
    for (const scheme of ["sequential", "type-prefix"] as const) {
      const rows = computeCableSchedule(nodes, [to("1", onCard.id), to("2", onModule.id), to("3", ownPort.id)], scheme);
      expect(rows.map((r) => r.targetSlot)).toEqual(["Slot 1", "Slot 2 / Bay A", ""]);
      expect(rows.map((r) => r.sourceSlot)).toEqual(["", "", ""]);
    }
  });

  it("a stubbed connection shows the real device's slot", () => {
    const pos = { x: 0, y: 0 };
    const stub = makeStubPair({
      linkId: "L", signalType: "sdi",
      source: "cam", sourceHandle: out.id, srcHandlePos: pos, srcPortSide: "right",
      target: "router", targetHandle: onModule.id, tgtHandlePos: pos, tgtPortSide: "left",
    });
    const rows = computeCableSchedule([...nodes, ...stub.nodes], stub.edges);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ targetDevice: "router", targetSlot: "Slot 2 / Bay A" });
  });

  it("a patched connection gives the slot on the segment that reaches the card", () => {
    const jack = makePort("1", "sdi", "passthrough");
    const panel = makeDevice({ id: "pp", x: 300, y: 0, ports: [jack], deviceType: "patch-panel" });
    const rows = computeCableSchedule(
      [...nodes, panel],
      [to("1", onCard.id, { patchHops: [{ panelNodeId: "pp", portId: jack.id }] })],
    );
    expect(rows.map((r) => [r.sourceSlot, r.targetSlot])).toEqual([["", ""], ["", "Slot 1"]]);
  });

  it("stays hidden on screen until turned on, for new and already saved tables", () => {
    expect([...resolveCableScheduleHiddenColumns(undefined)]).toEqual(["sourceSlot", "targetSlot"]);
    expect([...resolveCableScheduleHiddenColumns(["notes"])].sort()).toEqual(["notes", "sourceSlot", "targetSlot"]);
    for (const hidden of [[], ["notes"], ["sourceSlot"], ["sourceSlot", "targetSlot", "notes"]]) {
      expect([...resolveCableScheduleHiddenColumns(storedCableScheduleHiddenColumns(hidden))].sort()).toEqual([...hidden].sort());
    }
  });

  it("is off in print, including for a layout saved before the columns existed, and prints when on", () => {
    const saved = createDefaultCableScheduleLayout();
    saved.tables[0].columns = saved.tables[0].columns.filter((c) => !c.key.endsWith("Slot"));
    const layout = resolveLayout(createDefaultCableScheduleLayout(), saved);
    const visible = (l: typeof layout) => l.tables[0].columns.filter((c) => c.visible).map((c) => c.key);
    expect(visible(layout)).toEqual(visible(saved));
    const [table] = getCableScheduleTableData(computeCableSchedule(nodes, [to("1", onCard.id)]), layout);
    expect(table.rows[0]).toMatchObject({ sourceSlot: "", targetSlot: "Slot 1" });
  });
});
