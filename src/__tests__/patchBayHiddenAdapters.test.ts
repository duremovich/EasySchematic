/**
 * #470 — the Patch Bay and the Patch Panel Schedule read through a hidden adapter only when
 * there is one thing beyond it, and then name what the cable really reaches next.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { ConnectionEdge, SchematicNode } from "../types";
import { connectionEndPoints, getPanelOccupancy, resolvePortDisplay } from "../patchCircuits";
import { computePatchPanelSchedule } from "../patchPanelSchedule";
import { resolveHiddenAdapterIds } from "../adapterVisibility";

class MemStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  key() { return null; }
  get length() { return this.m.size; }
}

let useSchematicStore: typeof import("../store")["useSchematicStore"];
beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  ({ useSchematicStore } = await import("../store"));
});

type Dir = "input" | "output" | "passthrough";
const port = (id: string, direction: Dir) =>
  ({ id, label: id.toUpperCase(), signalType: "analog-audio", direction, connectorType: "xlr-3" });
let x = 0;
const device = (id: string, deviceType: string, ports: object[], extra: object = {}) =>
  ({ id, type: "device", position: { x: (x += 320), y: 0 }, data: { label: id, deviceType, ports, ...extra } }) as unknown as SchematicNode;
const panel = (id: string) => device(id, "patch-panel", [port("j1", "passthrough")]);
const adapter = (ins: string[], outs: string[]) => device("Adapter", "adapter",
  [...ins.map((i) => port(i, "input")), ...outs.map((o) => port(o, "output"))], { adapterVisibility: "force-hide" });
const edge = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string, data: object = {}) =>
  ({ id, source, sourceHandle, target, targetHandle, data: { signalType: "analog-audio", ...data } }) as unknown as ConnectionEdge;

const state = () => useSchematicStore.getState();
const hidden = () => resolveHiddenAdapterIds(state().nodes, false, state().edges);
function load(nodes: SchematicNode[], edges: ConnectionEdge[]) {
  useSchematicStore.setState({ nodes, edges });
  // Premise: the adapter really is hidden, so any name it gets is a choice.
  expect(hidden().has("Adapter")).toBe(true);
}
/** Far device on one face of a panel's jack; the card and the schedule must agree. */
function far(panelId: string, face: "rear" | "front") {
  const { nodes, edges } = state();
  const card = resolvePortDisplay(panelId, "j1", getPanelOccupancy(nodes, edges), nodes, edges, () => "C", hidden())?.[face];
  const row = computePatchPanelSchedule(nodes, edges, undefined, undefined, hidden()).find((r) => r.panelId === panelId)!;
  expect([row[`${face}RemoteDevice`], row[`${face}RemotePort`]]).toEqual([card?.farLabel, card?.farPortLabel]);
  return `${card?.farLabel} ${card?.farPortLabel}`;
}

beforeEach(() => { x = 0; });

describe("a hidden adapter with more than one far end is named itself", () => {
  const combiner = () => load(
    [device("Mic1", "mic", [port("o", "output")]), device("Mic2", "mic", [port("o", "output")]), panel("P1"),
      adapter(["a", "b"], ["c"]), device("Console", "mixer", [port("i", "input")])],
    [edge("mic2", "Mic2", "o", "Adapter", "b"), edge("mic1", "Mic1", "o", "P1", "j1-rear"),
      edge("jack", "P1", "j1-front", "Adapter", "a"), edge("out", "Adapter", "c", "Console", "i")]);
  const splitter = () => load(
    [device("Src", "player", [port("o", "output")]), panel("P1"), adapter(["a"], ["b", "c"]),
      device("TV1", "display", [port("i", "input")]), device("TV2", "display", [port("i", "input")])],
    [edge("src", "Src", "o", "P1", "j1-rear"), edge("jack", "P1", "j1-front", "Adapter", "a"),
      edge("tv1", "Adapter", "b", "TV1", "i"), edge("tv2", "Adapter", "c", "TV2", "i")]);

  for (const [name, build] of [["combiner", combiner], ["splitter", splitter]] as const) {
    it(`${name}, in full and stubbed`, () => {
      build();
      expect(far("P1", "front")).toBe("Adapter A");
      state().convertEdgeToStubs("jack");
      expect(state().edges.some((e) => e.id === "jack-src")).toBe(true);
      expect(far("P1", "front")).toBe("Adapter A");
    });
  }

  it("a patched connection into one", () => {
    splitter();
    useSchematicStore.setState({ edges: [
      edge("run", "Src", "o", "Adapter", "a", { patchHops: [{ panelNodeId: "P1", portId: "j1" }] }),
      ...state().edges.filter((e) => e.id.startsWith("tv")),
    ] });
    expect(far("P1", "front")).toBe("Adapter A");
  });

  it("a three-port adapter with one port spare still has a single far end", () => {
    splitter();
    useSchematicStore.setState({ edges: state().edges.filter((e) => e.id !== "tv2") });
    expect(far("P1", "front")).toBe("TV1 I");
  });
});

describe("a second panel beyond the hidden adapter (#470)", () => {
  const hop = (panelNodeId: string) => ({ patchHops: [{ panelNodeId, portId: "j1" }] });
  const chain = () => load(
    [device("Src", "player", [port("o", "output")]), panel("P1"), adapter(["a"], ["b"]), panel("P2"),
      device("Dst", "display", [port("i", "input")])],
    [edge("e1", "Src", "o", "Adapter", "a", hop("P1")), edge("e2", "Adapter", "b", "Dst", "i", hop("P2"))]);

  it("is the neighbour each jack names, whichever way the panels are flipped", () => {
    chain();
    const names = () => [far("P1", "rear"), far("P1", "front"), far("P2", "rear"), far("P2", "front")];
    expect(names()).toEqual(["Src O", "P2 J1", "P1 J1", "Dst I"]);
    state().patchDeviceData("P1", { patchFlipped: true });
    expect(names()).toEqual(["P2 J1", "Src O", "P1 J1", "Dst I"]);
  });

  it("is the neighbour of a jack wired on the schematic too", () => {
    chain();
    useSchematicStore.setState({ edges: [
      edge("e0", "Src", "o", "P1", "j1-rear"), edge("e1", "P1", "j1-front", "Adapter", "a"),
      state().edges.find((e) => e.id === "e2")!,
    ] });
    expect(far("P1", "front")).toBe("P2 J1");
    expect(far("P2", "rear")).toBe("P1 J1");
  });

  it("the two cables keep their own ends when adapters are not read through", () => {
    chain();
    const ends = state().edges.map((e) => connectionEndPoints(e, state().nodes, state().edges));
    expect(ends.map((p) => `${p.src.label} > ${p.tgt.label}`)).toEqual(["Src > Adapter", "Adapter > Dst"]);
  });
});
