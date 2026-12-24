/** Rack Auto-Populate against the test schematic's BOH Rack A (#461). */
import { describe, it, expect } from "vitest";
import fixture from "../testSchematic/schematic.json";
import { describeProposal, getDevicesInRoom, proposeRackPlacements } from "../rackLink";
import { inferRackHeightU } from "../rackUtils";
import type { DeviceData, RackElevationPage, SchematicNode } from "../types";

const page = fixture.pages.find((p) => p.type === "rack-elevation") as unknown as RackElevationPage;
const rack = page.racks.find((r) => r.label === "BOH Rack A")!;
const SPEAKER = "device-12"; // Powered Speaker (IEC) 1, in the rack's own room

function nodesWithSpeakerHeight(heightMm: number): SchematicNode[] {
  const nodes = structuredClone(fixture.nodes) as unknown as SchematicNode[];
  (nodes.find((n) => n.id === SPEAKER)!.data as DeviceData).heightMm = heightMm;
  return nodes;
}

const propose = (nodes: SchematicNode[], accessories = page.accessories) =>
  proposeRackPlacements(rack, getDevicesInRoom(rack.linkedRoomId!, nodes), page.placements, nodes, accessories)
    .placements;

describe("proposeRackPlacements", () => {
  it("does not overlap a racked device that lives in another room", () => {
    const nodes = nodesWithSpeakerHeight(88.9);
    const amp = nodes.find((n) => n.id === "device-6")!;
    expect(amp.parentId).not.toBe(rack.linkedRoomId); // the premise: Main Hall amp, BOH rack
    const ampU = page.placements.find((p) => p.deviceNodeId === amp.id)!.uPosition;

    const placed = propose(nodes, []).find((p) => p.deviceNodeId === SPEAKER)!;
    const ampTop = ampU + inferRackHeightU(amp.data as DeviceData) - 1;
    expect(placed.uPosition > ampTop || placed.uPosition + 1 < ampU).toBe(true);
  });

  it("does not land on a shelf either", () => {
    // U7-8 is the first 2U gap between devices, but the USB hub's shelf is at U8.
    const placed = propose(nodesWithSpeakerHeight(88.9)).find((p) => p.deviceNodeId === SPEAKER)!;
    expect(placed.uPosition).toBe(12);
  });

  it("still uses a gap that is really free", () => {
    const placed = propose(nodesWithSpeakerHeight(44.45)).find((p) => p.deviceNodeId === SPEAKER)!;
    expect(placed.uPosition).toBe(5);
  });

  it("says why each device was left out", () => {
    const small = { ...rack, heightU: 3 };
    const shelf = { ...page.accessories[0], uPosition: 2 };
    const dev = (id: string, heightMm?: number) =>
      ({ id, type: "device", position: { x: 0, y: 0 }, data: { label: id, deviceType: "x", ports: [], heightMm } }) as unknown as SchematicNode;
    const run = (nodes: SchematicNode[]) => describeProposal(proposeRackPlacements(small, nodes, [], nodes, [shelf]));
    expect(run([dev("a", 88.9)])).toBe("Placed 0 · 1 skipped (no full-width space left on the front)");
    expect(run([dev("a"), dev("b", 44.45), dev("c", 88.9)]))
      .toBe("Placed 1 · 1 skipped (no height data) · 1 skipped (no full-width space left on the front)");
    expect(run([])).toBe("No devices to place");
  });

  it("goes back to a gap lower down before calling the rack full", () => {
    // "a" (2U) only fits at U3-4 above the shelf at U2; "b" (1U) then has U1 left.
    const small = { ...rack, heightU: 4 };
    const shelf = { ...page.accessories[0], uPosition: 2 };
    const nodes = [["a", 88.9], ["b", 44.45]].map(([id, heightMm]) =>
      ({ id, type: "device", position: { x: 0, y: 0 }, data: { label: id, deviceType: "x", ports: [], heightMm } }) as unknown as SchematicNode);
    const r = proposeRackPlacements(small, nodes, [], nodes, [shelf]);
    expect(r.placements.map((p) => [p.deviceNodeId, p.uPosition])).toEqual([["a", 3], ["b", 1]]);
  });
});
