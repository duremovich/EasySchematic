/**
 * Preferences → Cable IDs: configurable digits, per-signal-type prefixes and sequential
 * prefix for AUTO-GENERATED cable IDs. Stored IDs are never rewritten.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { computeCableSchedule } from "../cableSchedule";
import { normalizeCableIdPrefix, normalizeCableIdDigits } from "../cableIdFormat";
import { makeDevice, makeEdge, makePort } from "../routingHarness/fixtures";
import { getCableScheduleTableData, planCableRenumber } from "../cableSchedule";
import { sortPatchPanelScheduleRows, type PatchPanelScheduleRow } from "../patchPanelSchedule";
import { createDefaultCableScheduleLayout } from "../reportLayout";
import type { SchematicNode, ConnectionEdge, SignalType } from "../types";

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
let cableNamingOptions: typeof import("../store")["cableNamingOptions"];
let handlers: typeof import("../mcpBridge")["handlers"];

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  ({ useSchematicStore, cableNamingOptions } = await import("../store"));
  ({ handlers } = await import("../mcpBridge"));
});

/** One source device with one output per signal type, each wired to its own target. */
function scene(types: SignalType[], stored: (string | undefined)[] = []) {
  const outs = types.map((t, i) => makePort(`Out ${i + 1}`, t, "output"));
  const nodes: SchematicNode[] = [makeDevice({ id: "src", x: 0, y: 0, ports: outs })];
  const edges: ConnectionEdge[] = outs.map((p, i) => {
    const tIn = makePort("In", types[i], "input");
    nodes.push(makeDevice({ id: `t${i}`, x: 400, y: i * 120, ports: [tIn] }));
    return makeEdge({
      id: `e${i}`, source: "src", sourceHandle: p.id, target: `t${i}`, targetHandle: tIn.id,
      signalType: types[i], data: stored[i] ? { cableId: stored[i] } : undefined,
    });
  });
  return { nodes, edges };
}
const ids = (rows: { cableId: string }[]) => rows.map((r) => r.cableId);

describe("computeCableSchedule cable-ID format", () => {
  it("keeps the old behaviour for a bare scheme name (3 digits, built-in letters)", () => {
    const { nodes, edges } = scene(["ethernet", "hdmi", "ethernet"]);
    expect(ids(computeCableSchedule(nodes, edges, "type-prefix"))).toEqual(["E001", "H001", "E002"]);
    expect(ids(computeCableSchedule(nodes, edges, "sequential"))).toEqual(["C001", "C002", "C003"]);
  });

  it("pads to the configured number of digits", () => {
    const { nodes, edges } = scene(["ethernet", "ethernet"]);
    expect(ids(computeCableSchedule(nodes, edges, { scheme: "type-prefix", digits: 2 }))).toEqual(["E01", "E02"]);
    expect(ids(computeCableSchedule(nodes, edges, { scheme: "sequential", digits: 4 }))).toEqual(["C0001", "C0002"]);
  });

  it("uses per-type prefix overrides, and types sharing a letter count up together", () => {
    const { nodes, edges } = scene(["ethernet", "hdmi", "analog-audio", "rf", "hdmi"]);
    const rows = computeCableSchedule(nodes, edges, {
      scheme: "type-prefix", digits: 2, prefixes: { ethernet: "N", hdmi: "C", "analog-audio": "C", rf: "R" },
    });
    expect(ids(rows)).toEqual(["N01", "C01", "C02", "R01", "C03"]);
  });

  it("uses the sequential prefix", () => {
    const { nodes, edges } = scene(["ethernet", "hdmi"]);
    expect(ids(computeCableSchedule(nodes, edges, { scheme: "sequential", digits: 2, sequentialPrefix: "W" }))).toEqual(["W01", "W02"]);
  });

  it("never rewrites stored IDs and continues from the highest number in use, whatever its padding", () => {
    const { nodes, edges } = scene(["ethernet", "ethernet", "ethernet"], ["N07", "N0012", undefined]);
    const rows = computeCableSchedule(nodes, edges, { scheme: "type-prefix", digits: 2, prefixes: { ethernet: "N" } });
    expect(ids(rows)).toEqual(["N07", "N0012", "N13"]);
  });

  it("continues from stored IDs whose built-in prefix ends in a digit (PL1/PL2/PL3)", () => {
    const { nodes, edges } = scene(
      ["power-l1", "power-l1", "power-l2", "power-l2", "power-l3", "power-l3", "power-neutral", "power-neutral"],
      ["PL1001", undefined, "PL2001", undefined, "PL3001", undefined, "PN001", undefined],
    );
    const rows = computeCableSchedule(nodes, edges, "type-prefix");
    expect(ids(rows)).toEqual(["PL1001", "PL1002", "PL2001", "PL2002", "PL3001", "PL3002", "PN001", "PN002"]);
  });

  it("ignores invalid prefixes (falls back to the built-in letter)", () => {
    const { nodes, edges } = scene(["ethernet"]);
    const rows = computeCableSchedule(nodes, edges, { scheme: "type-prefix", prefixes: { ethernet: "n1" } });
    expect(ids(rows)).toEqual(["E001"]);
  });

  it("normalizes inputs", () => {
    expect(normalizeCableIdPrefix(" nw ")).toBe("NW");
    expect(normalizeCableIdPrefix("ABCDE")).toBeUndefined();
    expect(normalizeCableIdPrefix("")).toBeUndefined();
    expect(normalizeCableIdDigits(9)).toBe(6);
    expect(normalizeCableIdDigits(0)).toBe(1);
    expect(normalizeCableIdDigits("x")).toBe(3);
  });
});

describe("store + persistence", () => {
  beforeEach(() => {
    const { nodes, edges } = scene(["ethernet", "rf"]);
    useSchematicStore.setState({
      nodes, edges, cableNamingScheme: "type-prefix", cableIdDigits: 3, cableIdPrefixes: {}, cableIdSequentialPrefix: "C",
    });
  });

  it("setters normalise, new IDs follow the format, and it round-trips through export/import", () => {
    const st = useSchematicStore.getState();
    st.setCableIdDigits(2);
    st.setCableIdPrefix("ethernet", "n");
    st.setCableIdPrefix("rf", "R");
    st.setCableIdPrefix("hdmi", "1x"); // invalid -> not stored
    // Settings don't assign IDs themselves; the app's recompute (run when connections
    // change) gives cables without an ID one in the current format.
    expect(useSchematicStore.getState().edges.every((e) => !e.data?.cableId)).toBe(true);
    useSchematicStore.getState().recomputeCableIds();
    const s1 = useSchematicStore.getState();
    expect(s1.cableIdDigits).toBe(2);
    expect(s1.cableIdPrefixes).toEqual({ ethernet: "N", rf: "R" });
    expect(s1.edges.map((e) => e.data?.cableId)).toEqual(["N01", "R01"]);

    const file = s1.exportToJSON();
    expect(file.cableIdDigits).toBe(2);
    expect(file.cableIdPrefixes).toEqual({ ethernet: "N", rf: "R" });
    expect(file.cableIdSequentialPrefix).toBeUndefined(); // default is not written

    useSchematicStore.setState({ cableIdDigits: 3, cableIdPrefixes: {} });
    useSchematicStore.getState().importFromJSON(file);
    const s2 = useSchematicStore.getState();
    expect(s2.cableIdDigits).toBe(2);
    expect(s2.cableIdPrefixes).toEqual({ ethernet: "N", rf: "R" });
    expect(cableNamingOptions(s2)).toMatchObject({ scheme: "type-prefix", digits: 2 });
  });

  it("clearing a prefix removes the override", () => {
    const st = useSchematicStore.getState();
    st.setCableIdPrefix("ethernet", "N");
    st.setCableIdPrefix("ethernet", undefined);
    expect(useSchematicStore.getState().cableIdPrefixes).toEqual({});
  });

  it("an old file without the fields loads with the defaults", () => {
    const file = useSchematicStore.getState().exportToJSON();
    delete (file as { cableIdDigits?: number }).cableIdDigits;
    useSchematicStore.setState({ cableIdDigits: 5 });
    useSchematicStore.getState().importFromJSON(file);
    expect(useSchematicStore.getState().cableIdDigits).toBe(3);
  });
});

describe("set_cable_id_format MCP command", () => {
  beforeEach(() => {
    useSchematicStore.setState({ cableNamingScheme: "type-prefix", cableIdDigits: 3, cableIdPrefixes: {}, cableIdSequentialPrefix: "C" });
  });

  it("applies scheme, digits and prefixes and reports the result", () => {
    const r = handlers.set_cable_id_format({ digits: 2, prefixes: { ethernet: "N", rf: "R" } }) as Record<string, unknown>;
    expect(r).toMatchObject({ scheme: "type-prefix", digits: 2, prefixes: { ethernet: "N", rf: "R" } });
    handlers.set_cable_id_format({ prefixes: { rf: "" } });
    expect(useSchematicStore.getState().cableIdPrefixes).toEqual({ ethernet: "N" });
  });

  it("rejects bad input without changing anything", () => {
    expect(() => handlers.set_cable_id_format({ digits: 9 })).toThrow(/1 to 6/);
    expect(() => handlers.set_cable_id_format({ prefixes: { ethernet: "N1" } })).toThrow(/1-4 letters/);
    expect(() => handlers.set_cable_id_format({ scheme: "nope" })).toThrow(/scheme/);
    expect(useSchematicStore.getState().cableIdDigits).toBe(3);
    expect(useSchematicStore.getState().cableIdPrefixes).toEqual({});
  });
});

describe("Renumber all cable IDs", () => {
  /** HDMI x2, a stereo pair sharing C07, ethernet N01 that will be stubbed. */
  function renumberScene() {
    const { nodes, edges } = scene(["hdmi", "analog-audio", "analog-audio", "ethernet", "hdmi"], ["C03", "C07", "C07", "N01", "C01"]);
    return { nodes, edges };
  }
  beforeEach(() => {
    const { nodes, edges } = renumberScene();
    useSchematicStore.setState({
      nodes, edges, cableNamingScheme: "type-prefix", cableIdDigits: 3,
      cableIdPrefixes: { hdmi: "V", "analog-audio": "A" }, cableIdSequentialPrefix: "C",
    });
    useSchematicStore.getState().recomputeCableIds();
  });

  it("plans one ID per logical cable, keeping current order per prefix", () => {
    const st = useSchematicStore.getState();
    const plan = planCableRenumber(st.nodes, st.edges, cableNamingOptions(st));
    expect(plan.changes).toEqual([
      { from: "C01", to: "V001" },
      { from: "C03", to: "V002" },
      { from: "C07", to: "A001" },
      { from: "N01", to: "E001" },
    ]);
    expect(plan.assign.get("e1")).toBe("A001");
    expect(plan.assign.get("e2")).toBe("A001"); // the L/R pair still shares one ID
  });

  it("rewrites the stored IDs, is one undo step, and works through a stubbed connection", () => {
    const st = useSchematicStore.getState();
    st.convertEdgeToStubs("e3"); // N01 becomes two legs; the source leg owns the ID
    const changes = useSchematicStore.getState().renumberAllCableIds();
    expect(changes.find((c) => c.from === "N01")?.to).toBe("E001");
    const s1 = useSchematicStore.getState();
    const byId = (id: string) => s1.edges.find((e) => e.id === id)?.data?.cableId;
    expect(byId("e0")).toBe("V002");
    expect(byId("e4")).toBe("V001");
    expect(byId("e1")).toBe("A001");
    expect(byId("e3-src")).toBe("E001");
    expect(s1.cableIdMap["e3-tgt"]).toBe("E001"); // the far tag shows the new ID too
    s1.undo();
    expect(useSchematicStore.getState().edges.find((e) => e.id === "e0")?.data?.cableId).toBe("C03");
  });

  it("leaves no duplicate behind on a direct-attach connection", () => {
    const st = () => useSchematicStore.getState();
    st().patchEdgeData("e4", { directAttach: true }); // C01, hidden but still stored
    st().renumberAllCableIds();
    useSchematicStore.setState({ cableIdPrefixes: { hdmi: "C", "analog-audio": "A" } });
    st().renumberAllCableIds(); // e0 is now C001
    st().patchEdgeData("e4", { directAttach: undefined });
    st().recomputeCableIds();
    expect(st().edges.find((e) => e.id === "e0")?.data?.cableId).toBe("C001");
    expect(st().edges.find((e) => e.id === "e4")?.data?.cableId).toBe("C002");
  });

  it("clears the old ID of a direct-attach connection", () => {
    const st = () => useSchematicStore.getState();
    st().patchEdgeData("e4", { directAttach: true });
    st().renumberAllCableIds();
    expect(st().edges.find((e) => e.id === "e4")?.data?.cableId).toBeUndefined();
    st().undo();
    expect(st().edges.find((e) => e.id === "e4")?.data?.cableId).toBe("C01");
  });

  it("the MCP command is refused while a connection has an end in a locked room", () => {
    const st = () => useSchematicStore.getState();
    const room = { id: "r1", type: "room", position: { x: 0, y: 0 }, data: { label: "R", locked: true } } as SchematicNode;
    useSchematicStore.setState({ nodes: [room, ...st().nodes.map((n) => (n.id === "t0" ? { ...n, parentId: "r1" } : n))] });
    expect(() => handlers.renumber_cable_ids({})).toThrow(/"r1" is locked/);
    expect(st().edges.find((e) => e.id === "e0")?.data?.cableId).toBe("C03");
  });

  it("the MCP command returns the changes", () => {
    const r = handlers.renumber_cable_ids({}) as { renumbered: number };
    expect(r.renumbered).toBe(4);
  });
});

describe("set_cable_id_format validation", () => {
  const format = () => cableNamingOptions(useSchematicStore.getState());
  beforeEach(() => useSchematicStore.setState({
    cableNamingScheme: "type-prefix", cableIdDigits: 3, cableIdPrefixes: { "gone-type": "Q" }, cableIdSequentialPrefix: "C",
  }));

  it.each([
    ["digits", { digits: 99 }, /digits/],
    ["sequentialPrefix", { sequentialPrefix: "C1" }, /sequentialPrefix/],
    ["a bad prefix", { prefixes: { hdmi: "V", ethernet: "TOOLONG" } }, /ethernet/],
    ["an unknown signal type", { prefixes: { hdmi: "V", Ethernet: "N" } }, /Unknown signal type "Ethernet"/],
    ["an array", { prefixes: ["ZZ"] }, /keyed by signal type/],
  ])("refuses %s and changes nothing", (_, bad, message) => {
    const before = format();
    expect(() => handlers.set_cable_id_format({ scheme: "sequential", digits: 2, ...bad })).toThrow(message);
    expect(format()).toEqual(before);
  });

  it("can still clear an override for a type that no longer exists", () => {
    handlers.set_cable_id_format({ prefixes: { "gone-type": "", hdmi: "V" } });
    expect(format().prefixes).toEqual({ hdmi: "V" });
  });
});

describe("schedule order", () => {
  const stored = ["C10", "C2", "C1", "C100"];

  it("sorts cable IDs by number in the cable schedule PDF", () => {
    const { nodes, edges } = scene(stored.map(() => "hdmi" as SignalType), stored);
    const layout = createDefaultCableScheduleLayout();
    layout.tables[0].sortBy = "cableId";
    const data = getCableScheduleTableData(computeCableSchedule(nodes, edges), layout);
    expect(data[0].rows.map((r) => r.cableId)).toEqual(["C1", "C2", "C10", "C100"]);
  });

  it("sorts cable IDs by number in the patch panel schedule", () => {
    const rows = stored.map((cableId) => ({ cableId })) as unknown as PatchPanelScheduleRow[];
    expect(sortPatchPanelScheduleRows(rows, "cableId", true).map((r) => r.cableId)).toEqual(["C1", "C2", "C10", "C100"]);
    expect(sortPatchPanelScheduleRows(rows, "cableId", false).map((r) => r.cableId)).toEqual(["C100", "C10", "C2", "C1"]);
  });
});
