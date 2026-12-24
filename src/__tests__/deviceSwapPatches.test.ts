/**
 * Swapping a patch panel used to drop every patch made through it on the Patch Bay: the hops
 * kept pointing at jacks that no longer existed, and the dialog said "No existing connections".
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { ConnectionEdge, DeviceData, DeviceTemplate, PatchHop, PatchSegmentOverride, SchematicNode } from "../types";
import { applyManualMapping, applyManualPatch, patchJackOptions, planDeviceSwap, printedJackNumber, summarizePatches, summarizePlan, type SwapPlan } from "../deviceSwap";
import { getPanelOccupancy, misfitJacks, segmentsForEdge } from "../patchCircuits";
import { computeCableSchedule } from "../cableSchedule";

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
const state = () => useSchematicStore.getState();

const jack = (id: string, label: string, rear = "xlr-3", front = rear) =>
  ({ id, label, signalType: "analog-audio", direction: "passthrough", rearConnectorType: rear, frontConnectorType: front });
const jacks = (prefix: string, n: number, connector = "xlr-3") =>
  Array.from({ length: n }, (_, i) => jack(`${prefix}${i + 1}`, `Port ${i + 1}`, connector));
const device = (id: string, label: string, deviceType: string, ports: object[], x: number, extra: object = {}) =>
  ({ id, type: "device", position: { x, y: 0 }, data: { label, deviceType, ports, ...extra } }) as unknown as SchematicNode;
const io = (dir: "input" | "output", n: number) => Array.from({ length: n }, (_, i) =>
  ({ id: `${dir}${i + 1}`, label: `${dir} ${i + 1}`, signalType: "analog-audio", direction: dir, connectorType: "xlr-3" }));
const template = (ports: object[], deviceType = "patch-panel") =>
  ({ id: "t-new", deviceType, label: "New Model", ports }) as unknown as DeviceTemplate;

const patched = (n: number, patchHops: PatchHop[], patchSegments?: PatchSegmentOverride[]) => ({
  id: `e${n}`, source: "stagebox", target: "console", sourceHandle: `output${n}`, targetHandle: `input${n}`,
  data: { signalType: "analog-audio", patchHops, ...(patchSegments ? { patchSegments } : {}) },
}) as unknown as ConnectionEdge;
const wired = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id, source, sourceHandle, target, targetHandle, data: { signalType: "analog-audio" } }) as unknown as ConnectionEdge;
const hop = (portId: string, panelNodeId = "pp"): PatchHop => ({ panelNodeId, portId });

const load = (edges: ConnectionEdge[], panelPorts: object[] = jacks("a", 4), extra: object = {}) =>
  useSchematicStore.setState({
    nodes: [
      device("stagebox", "Stagebox", "stage-box", io("output", 4), 0),
      { ...device("pp", "FOH Panel", "patch-panel", panelPorts, 320, extra), ...((extra as { offCanvas?: true }).offCanvas ? { hidden: true } : {}) } as SchematicNode,
      device("pp2", "Rack Panel", "patch-panel", jacks("b", 4), 640),
      device("console", "Console", "audio-mixer", io("input", 4), 960),
    ],
    edges: structuredClone(edges), cableIdMap: {}, hideAdapters: false, toasts: [], bundles: {},
  });

const panel = (id = "pp") => state().nodes.find((n) => n.id === id)!.data as DeviceData;
const plan = (t: DeviceTemplate, id = "pp") => planDeviceSwap(panel(id), id, t, state().edges, [], state().nodes);
const swap = (t: DeviceTemplate | SwapPlan, id = "pp") => state().swapDevice(id, "patches" in t ? t : plan(t, id));
const edgeData = (id: string) => state().edges.find((e) => e.id === id)!.data!;
/** Labels of the jacks a connection runs through, as the Patch Bay finds them. */
const route = (id: string) => (edgeData(id).patchHops ?? []).map((h) =>
  `${panel(h.panelNodeId).label} ${panel(h.panelNodeId).ports.find((p) => p.id === h.portId)?.label ?? "GONE"}`);
const placed = (p: SwapPlan) => p.patches.map((m) => [m.jackNumber ?? m.position, m.newPortPreview?.label ?? null, m.loss?.kind ?? m.matchSource]);

beforeEach(() => load([patched(1, [hop("a1")]), patched(3, [hop("a3")])]));

describe("swapping a patch panel keeps the patches through it", () => {
  it("moves each patch to the same jack number, and the cable schedule doesn't change", () => {
    const schedule = () => computeCableSchedule(state().nodes, state().edges).map((r) => [r.cableId, r.sourceDevice, r.sourcePort, r.targetDevice, r.targetPort]);
    const before = schedule();
    const p = plan(template(jacks("n", 8)));
    expect(summarizePatches(p)).toEqual({ kept: 2, lost: 0 });
    expect(p.mappings).toEqual([]);
    swap(p);
    expect(route("e1")).toEqual([`${panel().label} Port 1`]);
    expect(route("e3")).toEqual([`${panel().label} Port 3`]);
    expect(schedule().map((r) => r.map((c) => c === panel().label ? "FOH Panel" : c))).toEqual(before);
    expect(getPanelOccupancy(state().nodes, state().edges).get("pp")!.size).toBe(2);
    expect(state().toasts.at(-1)!.message).toBe("Swapped to New Model: 2 patches kept");
  });

  it("goes by exact label, then number, then position", () => {
    load([patched(1, [hop("a1")]), patched(2, [hop("a6")])], [jack("a1", "Port 1"), jack("a5", "Port 5"), jack("a6", "DMX 9")]);
    // "Port 5" keeps its printed number although it is the second jack; the renamed one follows it.
    expect(placed(plan(template(jacks("n", 6))))).toEqual([[1, "Port 1", "label"], [6, "Port 6", "number"]]);
    expect(placed(plan(template([jack("x", "DMX 9"), jack("y", "1")])))).toEqual([[1, "1", "number"], [6, "DMX 9", "label"]]);

    const named = (prefix: string, from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => jack(`${prefix}${from + i}`, `${prefix} ${from + i}`));
    load([patched(1, [hop("Input5")])], named("Input", 5, 8));
    expect(placed(plan(template(named("Input", 1, 8))))[0][1]).toBe("Input 5");
    load([patched(1, [hop("Jack5")])], named("Jack", 5, 8));
    expect(placed(plan(template(jacks("n", 8).map((p, i) => ({ ...p, label: String(i + 1) })))))).toEqual([[5, "5", "number"]]);
    expect(placed(plan(template(jacks("n", 4))))).toEqual([[5, "Port 1", "position"]]);
  });

  it("goes by position when a panel repeats its numbers", () => {
    const banks = ["1", "2", "1", "2"];
    load([patched(1, [hop("a3")]), patched(2, [hop("a4")])], banks.map((l, i) => jack(`a${i + 1}`, l)));
    expect(plan(template(banks.map((l, i) => jack(`n${i + 1}`, l)))).patches.map((p) => p.newPortPreview!.templatePortId)).toEqual(["n3", "n4"]);
    expect(placed(plan(template(jacks("n", 4))))).toEqual([[3, "Port 3", "position"], [4, "Port 4", "position"]]);
  });

  it("a patch moved by hand stays on its jack at the next swap", () => {
    load([patched(1, [hop("a3")])]);
    const p = plan(template(jacks("n", 4)));
    swap(applyManualPatch(p, "a3", p.newPortPool[1].id));
    expect(route("e1")).toEqual([`${panel().label} Port 2`]);
    swap({ ...template(jacks("m", 4)), id: "t-other" });
    expect(edgeData("e1").patchHops).toEqual([hop(panel().ports[1].id)]);
  });

  it("keeps a renamed jack's own label and notes", () => {
    load([patched(1, [hop("a1")])], [{ ...jack("a1", "Vox L"), notes: "swap at interval" }]);
    swap(template(jacks("n", 4)));
    expect(panel().ports[0]).toMatchObject({ label: "Vox L", notes: "swap at interval" });
  });

  it("says before confirming which patches have no jack to go to, and why", () => {
    load([patched(1, [hop("a1")]), patched(2, [hop("a2")]), patched(3, [hop("a3")])]);
    const p = plan(template([jack("n1", "Port 1"), jack("n2", "Port 2", "bnc")]));
    expect(placed(p)).toEqual([[1, "Port 1", "label"], [2, null, "misfit"], [3, null, "noJack"]]);
    expect(p.patches[1].loss).toMatchObject({ panelConnector: "bnc", otherConnector: "xlr-3", otherLabel: "Stagebox output 2" });
    expect(summarizePatches(p)).toEqual({ kept: 1, lost: 2 });

    swap(p);
    expect(state().edges).toHaveLength(3);
    expect(edgeData("e2")).not.toHaveProperty("patchHops");
    expect(edgeData("e3")).not.toHaveProperty("patchHops");
    expect(state().toasts.at(-1)!.message).toBe("Swapped to New Model: 1 patch kept, 2 lost");
  });

  it("keeps a patch that already didn't mate", () => {
    load([patched(1, [hop("a1")])], jacks("a", 4, "rj45"));
    expect(summarizePatches(plan(template(jacks("n", 4, "rj45"))))).toEqual({ kept: 1, lost: 0 });
  });

  it("checks a flipped panel on the faces its cables really meet", () => {
    const oneWay = [jack("n1", "Port 1", "xlr-3", "bnc")];
    const viaBnc = { ...patched(1, [hop("a1")]), target: "sink", targetHandle: "in" } as ConnectionEdge;
    for (const patchFlipped of [undefined, true] as const) {
      load([viaBnc], [jack("a1", "Port 1", patchFlipped ? "bnc" : "xlr-3", patchFlipped ? "xlr-3" : "bnc")], { patchFlipped });
      useSchematicStore.setState((s) => ({ nodes: [...s.nodes, device("sink", "Sink", "monitor",
        [{ id: "in", label: "In", signalType: "sdi", direction: "input", connectorType: "bnc" }], 1200)] }));
      expect(placed(plan(template(oneWay)))).toEqual([[1, patchFlipped ? null : "Port 1", patchFlipped ? "misfit" : "label"]]);
    }
  });

  it("lets the user pick another free jack that fits, or give one up", () => {
    const p = plan(template([jack("n1", "Port 1"), jack("n2", "Port 2"), jack("n9", "Port 9", "bnc")]));
    expect(placed(p)[1]).toEqual([3, null, "noJack"]);
    const options = patchJackOptions(p, p.patches[1]);
    expect(options.map((o) => o.blocked)).toEqual(["taken", null, "misfit"]);

    const picked = applyManualPatch(p, "a3", options[1].jack.id);
    expect(placed(picked)).toEqual([[1, "Port 1", "label"], [3, "Port 2", "manual"]]);
    const given = applyManualPatch(picked, "a1", null);
    expect(summarizePatches(given)).toEqual({ kept: 1, lost: 1 });
    swap(picked);
    expect(edgeData("e3").patchHops).toEqual([hop(panel().ports[1].id)]);
  });

  it("warns that all are lost when the new device isn't a panel", () => {
    for (const t of [template(io("input", 4), "amplifier"), template(io("input", 4), "wall-plate"), template(jacks("n", 4), "converter")]) {
      load([patched(1, [hop("a1")])]);
      const p = plan(t);
      expect(placed(p)).toEqual([[1, null, "notPanel"]]);
      expect(patchJackOptions(p, p.patches[0])).toEqual([]);
      swap(p);
      expect(edgeData("e1")).not.toHaveProperty("patchHops");
    }
  });

  it("carries patches to and from a wall plate with passthrough jacks", () => {
    swap(template([1, 2, 3, 4].map((n) => jack(`w${n}`, `Port ${n}`, "solder-cup", "xlr-3")), "wall-plate"));
    expect(route("e3")).toEqual([`${panel().label} Port 3`]);
    swap(template(jacks("n", 4)));
    expect(route("e3")).toEqual([`${panel().label} Port 3`]);
  });
});

describe("the rest of the run", () => {
  const SEGMENTS = [{ label: "TIE-1", cableLength: "10 m" }, { label: "TIE-2" }, { cableLength: "3 m" }];

  it("keeps every label and length through two panels, swapping one or both", () => {
    load([patched(1, [hop("a1"), hop("b2", "pp2")], SEGMENTS)]);
    swap(template(jacks("n", 8)));
    swap(template(jacks("m", 8)), "pp2");
    expect(edgeData("e1").patchHops!.map((h) => h.panelNodeId)).toEqual(["pp", "pp2"]);
    expect(route("e1").every((r) => !r.includes("GONE"))).toBe(true);
    expect(edgeData("e1").patchSegments).toEqual(SEGMENTS);
  });

  it("losing one of two patches joins its two cables and keeps the third", () => {
    for (const [id, expected] of [["pp", [{}, { cableLength: "3 m" }]], ["pp2", [{ label: "TIE-1", cableLength: "10 m" }, {}]]] as const) {
      load([patched(1, [hop("a1"), hop("b2", "pp2")], SEGMENTS)]);
      swap(template(io("input", 4), "amplifier"), id);
      expect(edgeData("e1").patchHops).toEqual([id === "pp" ? hop("b2", "pp2") : hop("a1")]);
      expect(edgeData("e1").patchSegments).toEqual(expected);
      expect(segmentsForEdge(state().edges[0], state().nodes, state().edges, "L1")).toHaveLength(2);
    }
  });

  it("carries a run that goes through the same panel twice", () => {
    load([patched(1, [hop("a1"), hop("a2")])]);
    const p = plan(template([jack("n1", "Port 1", "xlr-3", "rj45"), jack("n2", "Port 2", "rj45", "xlr-3")]));
    expect(summarizePatches(p)).toEqual({ kept: 2, lost: 0 });
    // Both jacks' ends of the cable between them come from the new panel.
    const bad = plan(template([jack("n1", "Port 1", "xlr-3", "rj45"), jack("n2", "Port 2")]));
    expect(placed(bad)).toEqual([[1, "Port 1", "label"], [2, null, "misfit"]]);
    swap(p);
    expect(route("e1")).toHaveLength(2);
    expect(misfitJacks("pp", state().nodes, state().edges)).toEqual([]);
  });

  it("carries a stubbed connection's patch, checked against its real far end", () => {
    state().convertEdgesToStubs(["e1"]);
    const legs = () => state().edges.filter((e) => e.data?.linkedConnectionId);
    expect(legs()).toHaveLength(2);
    const p = plan(template(jacks("n", 4)));
    expect(p.patches[0].neighbors.map((n) => n.label)).toEqual(["Stagebox output 1", "Console input 1"]);
    expect(placed(plan(template([jack("n1", "Port 1", "xlr-3", "bnc")])))[0]).toEqual([1, null, "misfit"]);
    swap(p);
    expect(legs()).toHaveLength(2);
    expect(legs().flatMap((e) => e.data!.patchHops ?? [])).toEqual([hop(panel().ports[0].id)]);
  });

  it("leaves a bundle's members and settings alone", () => {
    state().createBundle(["e1", "e3"]);
    const before = structuredClone(state().bundles);
    const id = edgeData("e1").bundleId;
    expect(id).toBeTruthy();
    swap(template(jacks("n", 2)));
    expect(state().bundles).toEqual(before);
    expect([edgeData("e1").bundleId, edgeData("e3").bundleId]).toEqual([id, id]);
  });

  it("keeps a virtual panel virtual", () => {
    load([patched(1, [hop("a1")])], jacks("a", 4), { offCanvas: true });
    swap(template(jacks("n", 4)));
    expect(panel().offCanvas).toBe(true);
    expect(state().nodes.find((n) => n.id === "pp")!.hidden).toBe(true);
    expect(route("e1")).toEqual([`${panel().label} Port 1`]);
  });

  it("is one undo step, and survives save and open", () => {
    const patches = () => structuredClone(state().edges.map((e) => e.data));
    const before = patches();
    const ports = structuredClone(panel().ports);
    swap(template(jacks("n", 2)));
    const after = patches();
    state().undo();
    expect(patches()).toEqual(before);
    expect(panel().ports).toEqual(ports);
    state().redo();
    expect(patches()).toEqual(after);

    const file = JSON.parse(JSON.stringify(state().exportToJSON()));
    useSchematicStore.setState({ nodes: [], edges: [] });
    state().importFromJSON(file);
    expect(route("e1")).toEqual([`${panel().label} Port 1`]);
    expect(edgeData("e3").patchHops ?? []).toEqual([]);
  });
});

describe("patches beside connections drawn to the panel", () => {
  it("keeps a jack's rear and front connections on one jack", () => {
    load([wired("r", "stagebox", "output1", "pp", "a1-rear"), wired("f", "pp", "a1-front", "console", "input1"),
      patched(2, [hop("a2")])]);
    const p = plan(template(jacks("n", 4)));
    expect(p.mappings.map((m) => m.newPortPreview?.label)).toEqual(["Port 1", "Port 1"]);
    expect(placed(p)).toEqual([[2, "Port 2", "label"]]);
    expect(summarizePlan(p)).toEqual({ remapped: 2, dropped: 0 });
    swap(p);
    const id = panel().ports[0].id;
    expect(state().edges.find((e) => e.id === "r")!.targetHandle).toBe(`${id}-rear`);
    expect(state().edges.find((e) => e.id === "f")!.sourceHandle).toBe(`${id}-front`);
    expect(state().toasts.at(-1)!.message).toBe("Swapped to New Model: 2 connections remapped; 1 patch kept");
  });

  it("a connection with no jack of its own doesn't push a patch off its exact one", () => {
    load([wired("r", "stagebox", "output1", "pp", "a4-rear"), patched(2, [hop("a1")])]);
    const p = plan(template(jacks("n", 2)));
    expect(p.mappings[0].newPortPreview?.label).toBe("Port 2");
    expect(placed(p)).toEqual([[1, "Port 1", "label"]]);
  });

  it("doesn't count a patch as kept when its connection is dropped", () => {
    const both = { ...wired("x", "stagebox", "output1", "pp", "a1-rear"), data: { signalType: "analog-audio", patchHops: [hop("a2")] } } as ConnectionEdge;
    load([both, patched(3, [hop("a3")])]);
    const p = applyManualMapping(plan(template(jacks("n", 4))), "a1-rear", "target", null);
    expect(summarizePatches(p)).toEqual({ kept: 1, lost: 0 });
    swap(p);
    expect(state().toasts.at(-1)!.message).toBe("Swapped to New Model: 0 connections remapped, 1 dropped; 1 patch kept");
  });

  it("a connection the user moves onto a patched jack takes it, and the count says so", () => {
    load([wired("r", "stagebox", "output1", "pp", "a1-rear"), patched(2, [hop("a2")])]);
    const p = plan(template(jacks("n", 2)));
    const port2 = p.newPortPool[1].id;
    const moved = applyManualMapping(p, "a1-rear", "target", port2);
    expect(placed(moved)).toEqual([[2, null, "taken"]]);
    expect(summarizePatches(moved)).toEqual({ kept: 0, lost: 1 });
    expect(summarizePatches(applyManualMapping(moved, "a1-rear", "target", null))).toEqual({ kept: 1, lost: 0 });
  });
});

describe("any panel (random)", () => {
  /** Small seeded generator, so a failure repeats. */
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const LABELS: ((i: number, n: number) => string)[] = [
    (i) => `Port ${i + 1}`, (i) => `${i + 1}`, (i) => `Port ${i + 13}`, (i) => `Input ${i + 5}`,
    (i, n) => `${(i % Math.ceil(n / 2)) + 1}`, (i, n) => `Jack ${n - i}`, () => "", () => "Mic",
    (i) => (i % 3 === 1 ? `Vox ${i}` : `Port ${i + 1}`), (i) => (i % 2 ? "" : `${i + 1}`),
  ];
  const panelPorts = (r: () => number, prefix: string, n: number) => {
    const label = LABELS[Math.floor(r() * LABELS.length)];
    return Array.from({ length: n }, (_, i) => jack(`${prefix}${i}`, label(i, n)));
  };
  const model = (id: string, ports: object[]) => ({ ...template(ports), id });
  /** Patches on some jacks, a cable drawn to one or both faces of others. */
  const cables = (r: () => number, ports: { id: string }[], drawn = true) => ports.flatMap((p, i): ConnectionEdge[] => {
    const roll = r();
    if (roll < 0.5) return [{ ...patched(1, [hop(p.id)]), id: `h${i}` }];
    if (!drawn || roll > 0.8) return [];
    const rear = wired(`r${i}`, "stagebox", "output1", "pp", `${p.id}-rear`);
    return roll < 0.65 ? [rear] : [rear, wired(`f${i}`, "pp", `${p.id}-front`, "console", "input1")];
  });
  /** Connection id → index of the jack it is on. */
  const where = () => {
    const at = new Map(panel().ports.map((p, i) => [p.id, i]));
    const bare = (h: string) => at.get(h.replace(/-(rear|front)$/, ""));
    return Object.fromEntries(state().edges.map((e) => [e.id, e.source === "pp" ? bare(e.sourceHandle!)
      : e.target === "pp" ? bare(e.targetHandle!) : e.data!.patchHops?.map((h) => at.get(h.portId))[0]]));
  };
  const jacksUsedTwice = () => {
    const users = new Map<number, Set<string>>();
    for (const [id, i] of Object.entries(where())) if (i !== undefined) {
      users.set(i, (users.get(i) ?? new Set()).add(id[0] === "h" ? id : `wired${id.slice(1)}`));
    }
    return [...users.values()].filter((s) => s.size > 1);
  };
  const RUNS = 400;

  it("swapping to the same model changes nothing", () => {
    for (let seed = 0; seed < RUNS; seed++) {
      const r = rng(seed);
      const ports = panelPorts(r, "m", 1 + Math.floor(r() * 12));
      // A placed panel from an older file has no link back to its model's jacks.
      load(cables(r, ports), ports);
      const before = where();
      swap(model("A", ports));
      expect(where(), `seed ${seed}`).toEqual(before);
      swap(model("A", ports));
      expect(where(), `seed ${seed}, again`).toEqual(before);
    }
  });

  it("nor when its jacks were renamed", () => {
    for (let seed = 0; seed < RUNS; seed++) {
      const r = rng(seed);
      const ports = panelPorts(r, "m", 1 + Math.floor(r() * 12));
      const renamed = ports.map((p) => ({ ...p, templatePortId: p.id, label: r() < 0.4 ? ["Port 3", "Port 5", "Vox"][Math.floor(r() * 3)] : p.label }));
      load(cables(r, renamed), renamed, { templateId: "A" });
      const before = where();
      swap(model("A", ports));
      expect(where(), `seed ${seed}`).toEqual(before);
    }
  });

  it("there and back again puts every patch where it was", () => {
    let checked = 0;
    for (let seed = 0; seed < RUNS * 2; seed++) {
      const r = rng(seed);
      const a = panelPorts(r, "a", 1 + Math.floor(r() * 10));
      const b = panelPorts(r, "b", a.length + Math.floor(r() * 6));
      load(cables(r, a, false), a);
      const before = where();
      const there = plan(model("B", b));
      if (summarizePatches(there).lost > 0) continue; // B has no matching jack for some
      // Nor is it a match when an unlabelled jack lands, by position, on one printed with
      // another jack's number: coming back, that number is all there is to go by.
      const printed = new Map(a.map((p) => [printedJackNumber(p.label), p.id]));
      if (there.patches.some((p) => p.matchSource === "position" && !p.oldPort.label &&
        printed.has(printedJackNumber(p.newPortPreview!.label) ?? NaN))) continue;
      checked++;
      swap(there);
      swap(model("A", a));
      expect(where(), `seed ${seed}`).toEqual(before);
    }
    expect(checked).toBeGreaterThan(RUNS);
  });

  it("never puts two things on one jack, and counts what it did", () => {
    for (let seed = 0; seed < RUNS * 2; seed++) {
      const r = rng(seed);
      const a = panelPorts(r, "a", 1 + Math.floor(r() * 12));
      load(cables(r, a), a);
      const p = plan(model("B", panelPorts(r, "b", 1 + Math.floor(r() * 12))));
      swap(p);
      expect(jacksUsedTwice(), `seed ${seed}`).toEqual([]);
      expect(state().edges.filter((e) => e.data!.patchHops?.length).length, `seed ${seed}`).toBe(summarizePatches(p).kept);
    }
  });
});
