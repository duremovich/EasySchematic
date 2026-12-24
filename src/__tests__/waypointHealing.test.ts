import { describe, it, expect } from "vitest";
import { translateWaypointsForMovedGroup } from "../waypointHealing";
import { makeEdge } from "../routingHarness/fixtures";
import type { ConnectionEdge } from "../types";

function edgeWith(wps: { x: number; y: number }[]): ConnectionEdge {
  return makeEdge({ id: "e", source: "src", sourceHandle: "x", target: "tgt", targetHandle: "y", signalType: "sdi", data: { manualWaypoints: wps } });
}

describe("translateWaypointsForMovedGroup", () => {
  it("rigidly shifts waypoints when both endpoints are in the moved set", () => {
    const edge = edgeWith([{ x: 350, y: 140 }, { x: 350, y: 200 }]);
    const moved = new Set(["src", "tgt"]);
    const out = translateWaypointsForMovedGroup([edge], moved, 100, -50);
    expect(out[0].data?.manualWaypoints).toEqual([{ x: 450, y: 90 }, { x: 450, y: 150 }]);
  });

  it("leaves waypoints alone when only one endpoint moved", () => {
    const input = [edgeWith([{ x: 350, y: 140 }])];
    const out = translateWaypointsForMovedGroup(input, new Set(["src"]), 100, 0);
    expect(out).toBe(input); // unchanged → same reference
    expect(out[0].data?.manualWaypoints).toEqual([{ x: 350, y: 140 }]);
  });

  it("no-ops on zero delta", () => {
    const input = [edgeWith([{ x: 350, y: 140 }])];
    expect(translateWaypointsForMovedGroup(input, new Set(["src", "tgt"]), 0, 0)).toBe(input);
  });
});
