/** #460 — what makes the cable-ID map be worked out again, whichever page is open. */
import { describe, it, expect } from "vitest";
import { cableIdInputs, deviceLabelInputs } from "../cableIdInputs";
import type { ConnectionEdge, SchematicNode } from "../types";

const edge = (id: string, data: object = {}) =>
  ({ id, source: "a", target: "b", data: { signalType: "sdi", ...data } }) as unknown as ConnectionEdge;
const node = (label: string, x = 0) =>
  ({ id: "a", type: "device", position: { x, y: 0 }, data: { label, deviceType: "x", ports: [] } }) as unknown as SchematicNode;

describe("cable ID inputs", () => {
  it("change when a connection is stubbed, linked, renamed or retyped", () => {
    const base = cableIdInputs([edge("e1")]);
    for (const changed of [
      [edge("e1-src", { linkedConnectionId: "l" }), edge("e1-tgt", { linkedConnectionId: "l" })],
      [edge("e1", { linkedConnectionId: "l" })], [edge("e1", { cableId: "V9" })], [edge("e1", { signalType: "hdmi" })],
    ]) expect(cableIdInputs(changed)).not.toBe(base);
  });

  it("don't change for a moved device or a rerouted connection", () => {
    expect(cableIdInputs([edge("e1", { manualWaypoints: [{ x: 1, y: 1 }] })])).toBe(cableIdInputs([edge("e1")]));
    expect(deviceLabelInputs([node("A", 500)])).toBe(deviceLabelInputs([node("A")]));
    expect(deviceLabelInputs([node("B")])).not.toBe(deviceLabelInputs([node("A")]));
  });
});
