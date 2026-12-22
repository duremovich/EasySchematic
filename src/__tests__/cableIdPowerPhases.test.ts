/** #487: the power-phase prefixes end in a digit, which must not be read as part of the number. */
import { describe, expect, it } from "vitest";
import { computeCableSchedule } from "../cableSchedule";
import type { CableNaming } from "../cableIdFormat";
import type { ConnectionEdge, SchematicNode } from "../types";

/** IDs for a row of cables, each [signalType, stored ID]. */
function ids(cables: [string, string?][], naming: CableNaming = "type-prefix") {
  const node = (id: string, direction: string) => ({
    id, type: "device", position: { x: 0, y: 0 },
    data: { label: id, deviceType: "x", ports: cables.map(([signalType], i) => ({ id: `p${i}`, label: `p${i}`, signalType, direction })) },
  });
  const edges = cables.map(([signalType, cableId], i) => ({
    id: `e${i}`, source: "a", target: "b", sourceHandle: `p${i}`, targetHandle: `p${i}`, data: { signalType, cableId },
  }));
  return computeCableSchedule([node("a", "output"), node("b", "input")] as unknown as SchematicNode[], edges as unknown as ConnectionEdge[], naming)
    .map((r) => r.cableId);
}

describe("power-phase cable IDs", () => {
  it.each([["power-l1", "PL1"], ["power-l2", "PL2"], ["power-l3", "PL3"], ["power-neutral", "PN"]])(
    "%s carries on from a saved ID", (type, prefix) => {
      expect(ids([[type, `${prefix}001`], [type]])).toEqual([`${prefix}001`, `${prefix}002`]);
      // Continues from the highest, without filling the gap a deleted cable left.
      expect(ids([[type, `${prefix}007`], [type], [type]])).toEqual([`${prefix}007`, `${prefix}008`, `${prefix}009`]);
    });

  it("counts each phase separately, at any number of digits", () => {
    expect(ids([["power-l1", "PL1004"], ["power-l2", "PL2001"], ["power-l1"], ["power-l2"], ["power-l3"]]))
      .toEqual(["PL1004", "PL2001", "PL1005", "PL2002", "PL3001"]);
    expect(ids([["power-l1", "PL11"], ["power-l1"]], { scheme: "type-prefix", digits: 1 })).toEqual(["PL11", "PL12"]);
  });

  it("never rewrites saved IDs, even duplicates", () => {
    expect(ids([["power-l1", "PL1001"], ["power-l1", "PL1001"], ["power-l1"]])).toEqual(["PL1001", "PL1001", "PL1002"]);
  });

  it("copes with a saved ID too long to count from", () => {
    expect(ids([["hdmi", "H20261222123456789"], ["hdmi"], ["hdmi"]])).toEqual(["H20261222123456789", "H001", "H002"]);
  });

  it("skips an ID another prefix already spelled", () => {
    const naming: CableNaming = { scheme: "type-prefix", prefixes: { hdmi: "PL" } };
    expect(ids([["power-l1", "PL1001"], ["hdmi"], ["power-l1"]], naming)).toEqual(["PL1001", "PL1002", "PL1003"]);
  });
});
