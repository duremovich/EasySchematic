import { describe, expect, it } from "vitest";
import { checkSchematic, parseMeters, type CheckInput } from "../schematicCheck";
import type { ConnectionEdge, DeviceData, Port, SchematicNode } from "../types";

const port = (id: string, direction: Port["direction"], extra: Partial<Port> = {}): Port =>
  ({ id, label: id, signalType: "hdmi", connectorType: "hdmi", direction, ...extra });

const device = (id: string, ports: Port[], extra: Partial<DeviceData> = {}, parentId?: string) =>
  ({ id, type: "device", parentId, position: { x: 0, y: 0 }, data: { label: id, deviceType: "generic", ports, ...extra } }) as unknown as SchematicNode;

const other = (id: string, type: string) => ({ id, type, position: { x: 0, y: 0 }, data: { label: id } }) as unknown as SchematicNode;

const cable = (id: string, from: string, to: string, cableLength?: string, data: Partial<NonNullable<ConnectionEdge["data"]>> = {}) => {
  const [source, sourceHandle] = from.split("/"), [target, targetHandle] = to.split("/");
  return { id, source, sourceHandle, target, targetHandle, data: { signalType: "hdmi", cableLength, ...data } } as ConnectionEdge;
};

const src = device("src", [port("out", "output")]);
const mon = device("mon", [port("in", "input")]);
const mon2 = device("mon2", [port("in", "input")]);
const panel = (id: string, ...ports: Port[]) =>
  device(id, ports.length ? ports : [port("1", "passthrough"), port("2", "passthrough")], { deviceType: "patch-panel" });

const check = (nodes: SchematicNode[], edges: ConnectionEdge[], more: Partial<CheckInput> = {}) =>
  checkSchematic({ nodes, edges, ...more });
const found = (...args: Parameters<typeof check>) => check(...args).issues.map((i) => `${i.kind}: ${i.edgeIds.join("+") || i.nodeIds.join("+")}`);

describe("parseMeters", () => {
  it("reads one plain length, in the schematic's unit when it has none", () => {
    expect(parseMeters("25 m", "ft")).toBe(25);
    expect(parseMeters("1,5m", "m")).toBe(1.5);
    expect(parseMeters("100'", "m")).toBeCloseTo(30.48);
    expect(parseMeters("10", "ft")).toBeCloseTo(3.048);
  });
  it("leaves anything else alone", () => {
    for (const text of [undefined, "", "long", "25 m + 10 m", "3 rolls", "6'6\""]) expect(parseMeters(text, "m")).toBeUndefined();
  });
});

describe("cable lengths", () => {
  it("flags a run past its guideline and not one right at it", () => {
    expect(found([src, mon], [cable("a", "src/out", "mon/in", "15 m")])).toEqual([]);
    expect(found([src, mon], [cable("a", "src/out", "mon/in", "16 m")])).toEqual(["too-long: a"]);
  });

  it("reports in the schematic's unit, from source to destination however it was drawn", () => {
    const [issue] = check([src, mon], [cable("a", "mon/in", "src/out", "80")], { distanceSettings: { unit: "ft", slackPercent: 0, slackFixed: 0 } }).issues;
    expect(issue.title).toBe("HDMI run too long: 80 ft");
    expect(issue.detail).toContain("src (out) to mon (in) is 80 ft.");
    expect(issue.detail).toContain("49.2 ft");
  });

  it("adds up the cables through a patch panel, once", () => {
    const edges = [cable("a", "src/out", "pp/1-rear", "9 m"), cable("b", "pp/1-front", "mon/in", "9 m")];
    expect(found([src, panel("pp"), mon], edges)).toEqual(["too-long: a+b"]);
  });

  it("adds up through a normalled pair until a patch breaks it", () => {
    const bay = panel("pp", port("1", "passthrough", { normalledTo: "2", normalling: "full" }), port("2", "passthrough"));
    const edges = [cable("a", "src/out", "pp/1-rear", "9 m"), cable("b", "pp/2-rear", "mon/in", "9 m")];
    expect(found([src, bay, mon], edges)).toEqual(["too-long: a+b"]);
    expect(found([src, bay, mon, mon2], [...edges, cable("c", "pp/1-front", "mon2/in", "1 m")])).toEqual(["ends-at-panel: b"]);
  });

  it("measures both branches of a half-normal tap", () => {
    const bay = panel("pp", port("1", "passthrough", { normalledTo: "2", normalling: "half" }), port("2", "passthrough"));
    const edges = [cable("a", "src/out", "pp/1-rear", "9 m"), cable("b", "pp/2-rear", "mon/in", "9 m"), cable("c", "pp/1-front", "mon2/in", "2 m")];
    expect(found([src, bay, mon, mon2], edges)).toEqual(["too-long: a+b"]);
  });

  it("adds up Patch Bay segments, and says when some have no length", () => {
    const patched = (...lengths: (string | undefined)[]) => check([src, panel("pp"), mon], [cable("a", "src/out", "mon/in", undefined, {
      patchHops: [{ panelNodeId: "pp", portId: "1" }], patchSegments: lengths.map((cableLength) => ({ cableLength })),
    })]);
    expect(patched("9 m", "9 m")).toMatchObject({ issues: [{ kind: "too-long" }], unmeasured: 0 });
    const partial = patched("20 m");
    expect(partial.issues[0].detail).toContain("at least 65.6 ft");
    expect(partial.unmeasured).toBe(1);
  });

  it("starts again at a device that renews the signal, but not at an inline adapter", () => {
    const inline = (deviceType: string) => device("x", [port("in", "input"), port("out", "output")], { deviceType });
    const edges = [cable("a", "src/out", "x/in", "9 m"), cable("b", "x/out", "mon/in", "9 m")];
    expect(found([src, inline("switcher"), mon], edges)).toEqual([]);
    expect(found([src, inline("adapter"), mon], edges)).toEqual(["too-long: a+b"]);
  });

  it("measures a stubbed connection as one cable", () => {
    const link = { linkedConnectionId: "L" };
    const edges = [cable("a", "src/out", "s1/in", "20 m", link), cable("b", "s2/out", "mon/in", undefined, link)];
    expect(found([src, mon, other("s1", "stub-label"), other("s2", "stub-label")], edges)).toEqual(["too-long: a+b"]);
  });

  it("uses the room estimate when no length is set", () => {
    const nodes = [other("A", "room"), other("B", "room"), device("src", [port("out", "output")], {}, "A"), device("mon", [port("in", "input")], {}, "B")];
    const settings = { unit: "m" as const, slackPercent: 0, slackFixed: 0 };
    expect(found(nodes, [cable("a", "src/out", "mon/in")], { roomDistances: { "A|B": 30 }, distanceSettings: settings })).toEqual(["too-long: a"]);
  });

  it("leaves fiber and signals without a guideline alone, and counts what it can't measure", () => {
    const fiber = [device("src", [port("out", "output", { signalType: "ethernet", connectorType: "lc" })]), device("mon", [port("in", "input", { signalType: "ethernet", connectorType: "lc" })])];
    expect(check(fiber, [cable("a", "src/out", "mon/in", "400 m", { signalType: "ethernet" })])).toEqual({ issues: [], unmeasured: 0 });
    expect(check([src, mon], [cable("a", "src/out", "mon/in", "400 m", { signalType: "dmx" })])).toEqual({ issues: [], unmeasured: 0 });
    expect(check([src, mon], [cable("a", "src/out", "mon/in")])).toEqual({ issues: [], unmeasured: 1 });
  });
});

describe("incomplete runs", () => {
  it("lists the runs that end at a panel together, and skips unused tie lines", () => {
    const src2 = device("src2", [port("out", "output")]);
    const edges = [cable("a", "src/out", "pp/1-rear"), cable("b", "src2/out", "pp/2-rear")];
    expect(found([src, src2, panel("pp")], edges)).toEqual(["ends-at-panel: a+b"]);
    expect(found([panel("pp"), panel("pq")], [cable("t", "pp/1-rear", "pq/1-rear")])).toEqual([]);
  });

  it("follows a tie line to the panel where the run really stops", () => {
    const edges = [cable("a", "src/out", "pp/1-rear"), cable("t", "pp/1-front", "pq/1-rear")];
    const [issue] = check([src, panel("pp"), panel("pq")], edges).issues;
    expect(issue).toMatchObject({ kind: "ends-at-panel", nodeIds: ["pq"], edgeIds: ["t"] });
  });

  it("flags a converter with one side connected, whatever its power does", () => {
    const conv = device("conv", [port("in", "input"), port("out", "output"), port("pwr", "input", { signalType: "power" })], { deviceType: "converter" });
    const psu = device("psu", [port("pwr", "output", { signalType: "power" })]);
    const power = cable("p", "psu/pwr", "conv/pwr", undefined, { signalType: "power" });
    const input = cable("a", "src/out", "conv/in"), output = cable("b", "conv/out", "mon/in");
    expect(found([src, mon, conv, psu], [power])).toEqual([]);
    expect(found([src, mon, conv, psu], [power, input])).toEqual(["one-sided-converter: conv"]);
    expect(found([src, mon, conv, psu], [power, output])).toEqual(["one-sided-converter: conv"]);
    expect(found([src, mon, conv, psu], [power, input, output])).toEqual([]);
  });
});
