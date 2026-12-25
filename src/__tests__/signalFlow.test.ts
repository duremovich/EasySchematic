import { describe, expect, it } from "vitest";
import { computeSignalFlow } from "../signalFlow";
import type { ConnectionEdge, Port, SchematicNode } from "../types";

const port = (id: string, direction: Port["direction"], extra: Partial<Port> = {}): Port =>
  ({ id, label: id, signalType: "sdi", connectorType: "bnc", direction, ...extra });

const device = (id: string, ...ports: Port[]) =>
  ({ id, type: "device", position: { x: 0, y: 0 }, data: { label: id, deviceType: "generic", ports } }) as unknown as SchematicNode;

const stub = (id: string) => ({ id, type: "stub-label", position: { x: 0, y: 0 }, data: {} }) as unknown as SchematicNode;

const cable = (id: string, from: string, to: string, data: Partial<NonNullable<ConnectionEdge["data"]>> = {}) => {
  const [source, sourceHandle] = from.split("/"), [target, targetHandle] = to.split("/");
  return { id, source, sourceHandle, target, targetHandle, data: { signalType: "sdi", ...data } } as ConnectionEdge;
};

const cam = device("cam", port("out", "output"));
const mon = device("mon", port("in", "input"));
const panel = device("pp", port("1", "passthrough"), port("2", "passthrough"));

const flowOf = (nodes: SchematicNode[], edges: ConnectionEdge[]) => Object.fromEntries(computeSignalFlow(nodes, edges));

describe("computeSignalFlow", () => {
  it("runs from output to input, whichever way it was drawn", () => {
    expect(flowOf([cam, mon], [cable("a", "cam/out", "mon/in")])).toEqual({ a: "forward" });
    expect(flowOf([cam, mon], [cable("a", "mon/in", "cam/out")])).toEqual({ a: "back" });
  });

  it("lets the end with a fixed direction decide for a bidirectional one", () => {
    const io = device("io", port("x", "bidirectional"));
    expect(flowOf([cam, io], [cable("a", "io/x-out", "cam/out")])).toEqual({ a: "back" });
    expect(flowOf([mon, io], [cable("a", "io/x-out", "mon/in")])).toEqual({ a: "forward" });
  });

  it("shows two-way links and links between two-way ports both ways, and other undecided ones as drawn", () => {
    const a = device("a", port("x", "bidirectional")), b = device("b", port("x", "bidirectional"));
    expect(flowOf([a, b], [cable("n", "a/x-out", "b/x-in", { signalType: "ethernet" })])).toEqual({ n: "both" });
    expect(flowOf([a, b], [cable("u", "a/x-out", "b/x-in", { signalType: "usb" })])).toEqual({ u: "both" });
    expect(flowOf([a, b], [cable("f", "a/x-out", "b/x-in", { signalType: "fiber" })])).toEqual({ f: "both" });
    expect(flowOf([a, panel], [cable("s", "a/x-out", "pp/1-rear")])).toEqual({ s: "forward" });
  });

  it("runs both ways through a patch panel between two-way ports", () => {
    const a = device("a", port("x", "bidirectional")), b = device("b", port("x", "bidirectional"));
    const legs = [cable("l1", "a/x-out", "pp/1-rear"), cable("l2", "pp/1-front", "b/x-in")];
    expect(flowOf([a, b, panel], legs)).toEqual({ l1: "both", l2: "both" });
    expect(flowOf([a, mon, panel], [legs[0], cable("l2", "pp/1-front", "mon/in")])).toEqual({ l1: "forward", l2: "forward" });
  });

  it("follows the signal through several patch panels, on every leg", () => {
    const pp2 = device("pp2", port("1", "passthrough"));
    expect(flowOf([cam, mon, panel, pp2], [
      cable("a", "pp/1-rear", "cam/out"),
      cable("b", "pp/1-front", "pp2/1-front"),
      cable("c", "mon/in", "pp2/1-rear"),
    ])).toEqual({ a: "back", b: "forward", c: "back" });
  });

  it("follows a normalled pair until a patch breaks it", () => {
    const io = device("io", port("x", "bidirectional")), io2 = device("io2", port("x", "bidirectional"));
    const bay = (normalling: Port["normalling"]) =>
      device("pp", port("1", "passthrough", { normalledTo: "2", normalling }), port("2", "passthrough"));
    // Drawn from the far device towards the panel, so only the camera can turn it round.
    const wired = [cable("a", "cam/out", "pp/1-rear"), cable("b", "io/x-out", "pp/2-rear")];
    const patchedSource = [...wired, cable("p", "pp/1-front", "io2/x-in")];
    const patchedDestination = [...wired, cable("p", "io2/x-out", "pp/2-front")];
    const b = (n: Port["normalling"], edges: ConnectionEdge[]) => flowOf([cam, io, io2, bay(n)], edges).b;
    expect(b("full", wired)).toBe("back");
    expect(b("half", wired)).toBe("back");
    expect(b("none", wired)).toBe("forward");
    expect(b("full", patchedSource)).toBe("forward");
    expect(b("half", patchedSource)).toBe("back");
    expect(b("half", patchedDestination)).toBe("both"); // io2 takes over from the camera
  });

  it("treats both legs of a stubbed connection as one cable", () => {
    expect(flowOf([cam, mon, stub("s1"), stub("s2")], [
      cable("leg1", "mon/in", "s1/t", { linkedConnectionId: "L" }),
      cable("leg2", "s2/t", "cam/out", { linkedConnectionId: "L" }),
    ])).toEqual({ leg1: "back", leg2: "back" });
  });

  it("survives a patch loop and skips connections with a missing port", () => {
    expect(flowOf([panel], [cable("a", "pp/1-front", "pp/2-front"), cable("b", "pp/2-rear", "pp/1-rear")])).toEqual({ a: "forward", b: "forward" });
    expect(flowOf([cam, mon], [cable("a", "cam/gone", "mon/in"), cable("b", "cam/out", "nobody/in")])).toEqual({});
  });
});
