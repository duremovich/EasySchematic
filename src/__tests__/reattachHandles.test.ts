import { describe, expect, it } from "vitest";
import { currentHandleId, reattachHandles } from "../portHandles";
import type { ConnectionEdge, Port, PortDirection, SchematicNode } from "../types";

const port = (id: string, direction: PortDirection) => ({ id, label: id, signalType: "sdi", direction }) as Port;
const device = (id: string, ...ports: Port[]) =>
  ({ id, type: "device", position: { x: 0, y: 0 }, data: { label: id, deviceType: "generic", ports } }) as SchematicNode;
const edge = (sourceHandle: string, targetHandle: string) =>
  ({ id: "e", source: "a", sourceHandle, target: "b", targetHandle }) as ConnectionEdge;

describe("currentHandleId", () => {
  it.each([
    ["bidirectional", "p", "source", "p-out"],
    ["bidirectional", "p", "target", "p-in"],
    ["bidirectional", "p-in", "source", "p-in"],
    ["bidirectional", "p-front", "source", "p-out"],
    ["passthrough", "p", "target", "p-rear"],
    ["passthrough", "p-out", "source", "p-front"],
    ["output", "p-out", "source", "p"],
    ["input", "p-in", "target", "p"],
    ["input", "p", "source", "p"],
  ] as const)("%s port, stored as %s at the %s end: %s", (direction, stored, end, expected) => {
    expect(currentHandleId(port("p", direction), stored, end)).toBe(expected);
  });
  it("keeps a port id that itself ends in -in", () => {
    expect(currentHandleId(port("hdmi-in", "input"), "hdmi-in", "target")).toBe("hdmi-in");
    expect(currentHandleId(port("hdmi-in", "bidirectional"), "hdmi-in", "target")).toBe("hdmi-in-in");
  });
});

describe("reattachHandles", () => {
  it("fixes a stale end and leaves the other alone", () => {
    const [e] = reattachHandles([device("a", port("o", "bidirectional")), device("b", port("i", "input"))], [edge("o", "i")]);
    expect([e.sourceHandle, e.targetHandle]).toEqual(["o-out", "i"]);
  });
  it("returns the same array when nothing is stale, or the port is unknown", () => {
    const nodes = [device("a", port("o", "output")), device("b", port("i", "input"))];
    for (const edges of [[edge("o", "i")], [edge("gone", "i")]]) expect(reattachHandles(nodes, edges)).toBe(edges);
  });
});
