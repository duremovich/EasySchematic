/**
 * The connection menu's item model, shared by the menu on the cable and the "Connection"
 * flyout on a stub tag's menu (#441).
 *
 * The tag flyout must offer what right-clicking the short leg beside the tag offers —
 * minus the handle items, which need a point on the cable — and must work for tags inside
 * locked rooms (every room in the test fixture is locked).
 *
 * The store reads editor preferences from localStorage at import time, so a minimal
 * in-memory localStorage is installed before the store is imported.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import fixture from "../testSchematic/schematic.json";
import {
  bulkConnectionPatchTargets,
  connectionMenuModel,
  connectionPatchTargets,
  connectionTextValue,
  stubLegs,
  stubTagLeg,
  type ConnectionMenuModel,
} from "../connectionMenu";
import { computeCableSchedule } from "../cableSchedule";
import { cableScheduleEditPatches, type CableScheduleCellEdit } from "../cableScheduleEdit";
import { endLabelsDrawn } from "../stubPlacement";
import type { ConnectionData } from "../types";
import type { ConnectionEdge, RoomData, SchematicFile, SchematicNode, StubLabelData } from "../types";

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
  if (!globalThis.crypto?.randomUUID) {
    (globalThis as { crypto?: unknown }).crypto = {
      randomUUID: () => "test-" + Math.random().toString(36).slice(2),
    };
  }
  ({ useSchematicStore } = await import("../store"));
});

const file = fixture as unknown as SchematicFile;
const state = () => useSchematicStore.getState();

beforeEach(() => {
  while (useSchematicStore.getState().undoSize > 0) useSchematicStore.getState().undo();
  useSchematicStore.setState({
    nodes: structuredClone(file.nodes) as SchematicNode[],
    edges: structuredClone(file.edges) as ConnectionEdge[],
  });
});

/** Stub edge-1 (device-1 lc-out-1 → device-3 sc-in-1, both in locked room-1). */
function stubEdge1() {
  state().convertEdgeToStubs("edge-1");
  const tags = state().nodes.filter((n) => n.type === "stub-label");
  expect(tags).toHaveLength(2);
  const linkId = (tags[0].data as StubLabelData).linkedConnectionId;
  const legs = state().edges.filter((e) => e.data?.linkedConnectionId === linkId);
  expect(legs).toHaveLength(2);
  return { tags, legs };
}

/** The model minus the handle items, which only the on-cable menu offers. */
const itemsOf = ({ offerAddHandle: _a, offerRemoveHandle: _r, ...rest }: ConnectionMenuModel) => rest;

describe("stubTagLeg", () => {
  it("resolves each tag of a stubbed connection to the leg that ends at it", () => {
    const { tags } = stubEdge1();
    for (const tag of tags) {
      const leg = stubTagLeg(state().nodes, state().edges, tag.id);
      expect(leg, `leg for ${tag.id}`).toBeDefined();
      expect([leg!.source, leg!.target]).toContain(tag.id);
    }
    const [a, b] = tags.map((t) => stubTagLeg(state().nodes, state().edges, t.id)!.id);
    expect(a).not.toBe(b);
  });

  it("works for tags inside a locked room", () => {
    const { tags } = stubEdge1();
    const room = state().nodes.find((n) => n.id === "room-1")!;
    expect((room.data as RoomData).locked).toBe(true);
    expect(tags.every((t) => t.parentId === "room-1")).toBe(true);
    for (const tag of tags) expect(stubTagLeg(state().nodes, state().edges, tag.id)).toBeDefined();
  });

  it("finds nothing for a device or an unknown id", () => {
    stubEdge1();
    expect(stubTagLeg(state().nodes, state().edges, "device-1")).toBeUndefined();
    expect(stubTagLeg(state().nodes, state().edges, "nope")).toBeUndefined();
  });
});

describe("connectionMenuModel", () => {
  it("the tag flyout offers exactly the leg menu's items, without the handle items", () => {
    const { tags } = stubEdge1();
    for (const tag of tags) {
      const leg = stubTagLeg(state().nodes, state().edges, tag.id)!;
      const onCable = connectionMenuModel(state(), leg.id, { x: 0, y: 0 })!;
      const fromTag = connectionMenuModel(state(), leg.id, null)!;
      expect(itemsOf(fromTag)).toEqual(itemsOf(onCable));
      expect(onCable.offerAddHandle).toBe(true);
      expect(fromTag.offerAddHandle).toBe(false);
      expect(fromTag.offerRemoveHandle).toBe(false);
      expect(fromTag.isStubbed).toBe(true);
    }
  });

  it("from either tag, patch-panel hops target the source-side leg (#232)", () => {
    const { tags, legs } = stubEdge1();
    const sourceLeg = legs.find((l) => state().nodes.find((n) => n.id === l.source)?.type !== "stub-label")!;
    for (const tag of tags) {
      const leg = stubTagLeg(state().nodes, state().edges, tag.id)!;
      expect(connectionMenuModel(state(), leg.id, null)!.patchEdge.id).toBe(sourceLeg.id);
    }
  });

  it("reflects the leg's own line style, width and colour", () => {
    const { tags } = stubEdge1();
    const leg = stubTagLeg(state().nodes, state().edges, tags[0].id)!;
    state().patchEdgeData(leg.id, { lineStyle: "dashed", strokeWidth: 3, color: "#ff0000" });
    const m = connectionMenuModel(state(), leg.id, null)!;
    expect(m.lineStyle).toBe("dashed");
    expect(m.lineWidth).toBe(3);
    expect(m.customColor).toBe("#ff0000");
  });

  it("offers Remove Handle only for a right-click near a manual handle", () => {
    state().setManualWaypoints("edge-3", [{ x: 400, y: 200 }]);
    expect(connectionMenuModel(state(), "edge-3", { x: 410, y: 210 })!.offerRemoveHandle).toBe(true);
    expect(connectionMenuModel(state(), "edge-3", { x: 600, y: 600 })!.offerRemoveHandle).toBe(false);
    expect(connectionMenuModel(state(), "edge-3", null)!.offerRemoveHandle).toBe(false);
    expect(connectionMenuModel(state(), "edge-3", null)!.hasManual).toBe(true);
  });

  it("counts a stubbed connection once in the bulk items, from a tag selection (#349)", () => {
    const { tags } = stubEdge1();
    useSchematicStore.setState({
      nodes: state().nodes.map((n) => ({ ...n, selected: n.id === tags[0].id })),
      edges: state().edges.map((e) => ({ ...e, selected: e.id === "edge-3" })),
    });
    const leg = stubTagLeg(state().nodes, state().edges, tags[0].id)!;
    const m = connectionMenuModel(state(), leg.id, null)!;
    expect(m.bulkStubCount).toBe(1);
    expect(m.bulkUnstubCount).toBe(1);
  });

  it("returns null for a connection that no longer exists", () => {
    expect(connectionMenuModel(state(), "gone", null)).toBeNull();
  });
});

/** The write every connection-menu edit makes (ConnectionMenuItems `write`, and the
 *  inline editor's commit): one batch over connectionPatchTargets. */
function menuWrite(edgeId: string, patch: Partial<ConnectionData>) {
  const s = state();
  s.batchPatchEdgeData(connectionPatchTargets(s.nodes, s.edges, edgeId, patch));
}

/** Stub edge-1 and return the leg a right-click on each tag acts on. */
function stubbedFromTags() {
  const { tags } = stubEdge1();
  const tagOf = (side: "source" | "target") => tags.find((t) => (t.data as StubLabelData).side === side)!;
  const sourceTagLeg = stubTagLeg(state().nodes, state().edges, tagOf("source").id)!;
  const targetTagLeg = stubTagLeg(state().nodes, state().edges, tagOf("target").id)!;
  return { sourceTagLeg, targetTagLeg };
}

const leg = (id: string) => state().edges.find((e) => e.id === id)!;

describe("connection-menu edits on a stubbed connection", () => {
  it("colour, line style and width from the target-side tag change both legs, in one undo step", () => {
    const { sourceTagLeg, targetTagLeg } = stubbedFromTags();
    const before = state().undoSize;
    menuWrite(targetTagLeg.id, { color: "#ff0000", lineStyle: "dashed", strokeWidth: 4 });
    for (const id of [sourceTagLeg.id, targetTagLeg.id]) {
      expect(leg(id).data?.color).toBe("#ff0000");
      expect(leg(id).data?.lineStyle).toBe("dashed");
      expect(leg(id).data?.strokeWidth).toBe(4);
      expect(leg(id).style?.stroke).toBe("#ff0000");
    }
    expect(state().undoSize).toBe(before + 1);
    state().undo();
    for (const id of [sourceTagLeg.id, targetTagLeg.id]) {
      expect(leg(id).data?.color).toBeUndefined();
      expect(leg(id).data?.lineStyle).toBeUndefined();
      expect(leg(id).data?.strokeWidth).toBeUndefined();
    }
  });

  it("labels, cable-ID and incompatibility settings go to both legs", () => {
    const { sourceTagLeg, targetTagLeg } = stubbedFromTags();
    menuWrite(sourceTagLeg.id, {
      label: "Program", sourceLabel: "A", targetLabel: "B",
      hideCableId: true, cableIdLabelMode: "midpoint", allowIncompatible: true,
    });
    for (const id of [sourceTagLeg.id, targetTagLeg.id]) {
      expect(leg(id).data).toMatchObject({
        label: "Program", sourceLabel: "A", targetLabel: "B",
        hideCableId: true, cableIdLabelMode: "midpoint", allowIncompatible: true,
      });
    }
  });

  it("cable length and cable label from the target-side tag land on the source leg: the schedule shows them and show-in-full keeps them", () => {
    const { sourceTagLeg, targetTagLeg } = stubbedFromTags();
    menuWrite(targetTagLeg.id, { cableLength: "50 ft" });
    menuWrite(targetTagLeg.id, { multicableLabel: "Snake A" });
    expect(leg(sourceTagLeg.id).data).toMatchObject({ cableLength: "50 ft", multicableLabel: "Snake A" });
    expect(leg(targetTagLeg.id).data?.cableLength).toBeUndefined();
    expect(leg(targetTagLeg.id).data?.multicableLabel).toBeUndefined();

    // The editor reads the stored value back from either end.
    for (const id of [sourceTagLeg.id, targetTagLeg.id]) {
      expect(connectionTextValue(state().nodes, state().edges, id, "length")).toBe("50 ft");
      expect(connectionTextValue(state().nodes, state().edges, id, "multicable")).toBe("Snake A");
    }

    const row = computeCableSchedule(state().nodes, state().edges).find((r) => r.edgeId === sourceTagLeg.id)!;
    expect(row.cableLength).toBe("50 ft");
    expect(row.multicableLabel).toBe("Snake A");

    state().collapseStubsForEdge(targetTagLeg.id);
    expect(leg("edge-1").data).toMatchObject({ cableLength: "50 ft", multicableLabel: "Snake A" });
  });

  it("an ordinary connection takes the patch unchanged", () => {
    const targets = connectionPatchTargets(state().nodes, state().edges, "edge-3", { color: "#00ff00", cableLength: "3 m" });
    expect(targets).toEqual([{ edgeId: "edge-3", patch: { color: "#00ff00", cableLength: "3 m" } }]);
    menuWrite("edge-3", { cableLength: "3 m" });
    expect(connectionTextValue(state().nodes, state().edges, "edge-3", "length")).toBe("3 m");
  });
});

describe("Go to Source / Go to Destination", () => {
  it("from either tag, go to the real source and destination devices", () => {
    const { sourceTagLeg, targetTagLeg } = stubbedFromTags();
    for (const l of [sourceTagLeg, targetTagLeg]) {
      for (const at of [null, { x: 0, y: 0 }]) {
        const m = connectionMenuModel(state(), l.id, at)!;
        expect(m.sourceDeviceId, `source via ${l.id}`).toBe("device-1");
        expect(m.targetDeviceId, `destination via ${l.id}`).toBe("device-3");
      }
    }
  });

  it("an ordinary connection goes to its own ends", () => {
    const m = connectionMenuModel(state(), "edge-3", null)!;
    expect([m.sourceDeviceId, m.targetDeviceId]).toEqual(["device-2", "device-4"]);
  });
});

describe("stubLegs on a corrupt pair", () => {
  it("is null when one leg's tag node is missing, so no edit is silently dropped", () => {
    const { tags, legs } = stubEdge1();
    // Drop the tag the source leg ends at: both finds would then land on that one leg.
    const srcTag = tags.find((t) => legs.some((l) => l.target === t.id && !l.source.startsWith("stub-")))!;
    useSchematicStore.setState({ nodes: state().nodes.filter((n) => n.id !== srcTag.id) });
    for (const l of legs) {
      const edge = state().edges.find((e) => e.id === l.id)!;
      expect(stubLegs(state().nodes, state().edges, edge)).toBeNull();
    }
    // Falls back to the single clicked leg, which takes the whole patch.
    expect(connectionPatchTargets(state().nodes, state().edges, legs[0].id, { cableLength: "9 m" }))
      .toEqual([{ edgeId: legs[0].id, patch: { cableLength: "9 m" } }]);
  });
});

describe("Go to Source / Go to Destination past a hidden adapter", () => {
  it("lands on the device the stub tag names, not the hidden adapter", () => {
    // device-1 -> adapter -> device-3, with the device-1 -> adapter half stubbed.
    const adapter = {
      id: "dev-adapter", type: "device", position: { x: 400, y: 100 },
      measured: { width: 144, height: 48 },
      data: { label: "Barrel", deviceType: "adapter", ports: [
        { id: "a-in", label: "In", signalType: "sdi", direction: "input", connectorType: "bnc" },
        { id: "a-out", label: "Out", signalType: "sdi", direction: "output", connectorType: "bnc" },
      ] },
    } as unknown as SchematicNode;
    const base = state().edges.find((e) => e.id === "edge-1")!;
    const half1 = { ...structuredClone(base), id: "e-half1", target: "dev-adapter", targetHandle: "a-in" } as ConnectionEdge;
    const half2 = { ...structuredClone(base), id: "e-half2", source: "dev-adapter", sourceHandle: "a-out" } as ConnectionEdge;
    useSchematicStore.setState({
      nodes: [...state().nodes, adapter],
      edges: [...state().edges.filter((e) => e.id !== "edge-1"), half1, half2],
    });
    state().convertEdgeToStubs("e-half1");
    const legs = state().edges.filter((e) => e.data?.linkedConnectionId);
    const sourceLeg = legs.find((l) => l.source === base.source)!;
    const targetLeg = legs.find((l) => l.target === "dev-adapter")!;

    // Adapter drawn: the far device IS the adapter.
    let m = connectionMenuModel(state(), sourceLeg.id, null)!;
    expect([m.sourceDeviceId, m.targetDeviceId]).toEqual([base.source, "dev-adapter"]);

    // Adapter hidden: read through it to the device beyond, as the tag text does.
    const hidden = new Set(["dev-adapter"]);
    for (const l of [sourceLeg, targetLeg]) {
      m = connectionMenuModel({ ...state(), hiddenAdapterNodeIds: hidden }, l.id, null)!;
      expect(m.sourceDeviceId, `source via ${l.id}`).toBe(base.source);
      expect(m.targetDeviceId, `destination via ${l.id}`).toBe(base.target);
    }
  });
});

/** Where each end label is drawn, as the canvas and DXF export decide it: per connection,
 *  the label text and the device whose end it sits at (a tag end would show up as the
 *  tag's id). */
function drawnEndLabels(): { text: string; at: string }[] {
  const isTag = (id: string) => state().nodes.find((n) => n.id === id)?.type === "stub-label";
  const out: { text: string; at: string }[] = [];
  for (const e of state().edges) {
    const ends = endLabelsDrawn(isTag(e.source), isTag(e.target));
    if (ends.source && e.data?.sourceLabel) out.push({ text: e.data.sourceLabel, at: e.source });
    if (ends.target && e.data?.targetLabel) out.push({ text: e.data.targetLabel, at: e.target });
  }
  return out;
}

describe("end labels on a stubbed connection draw once, at the device end (#441)", () => {
  // edge-1: Fiber TX (device-1, lc-out-1) → Fiber RX (device-3, sc-in-1).
  const ONCE_EACH = [{ text: "SRC", at: "device-1" }, { text: "DST", at: "device-3" }];

  it("endLabelsDrawn: an ordinary connection draws both; a leg only its device end", () => {
    expect(endLabelsDrawn(false, false)).toEqual({ source: true, target: true });
    expect(endLabelsDrawn(false, true)).toEqual({ source: true, target: false }); // device → tag
    expect(endLabelsDrawn(true, false)).toEqual({ source: false, target: true }); // tag → device
  });

  it("set from the target-side tag's Connection flyout: each drawn once, on the right leg", () => {
    const { sourceTagLeg, targetTagLeg } = stubbedFromTags();
    menuWrite(targetTagLeg.id, { sourceLabel: "SRC" });
    menuWrite(targetTagLeg.id, { targetLabel: "DST" });
    expect(drawnEndLabels()).toEqual(expect.arrayContaining(ONCE_EACH));
    expect(drawnEndLabels()).toHaveLength(2);
    // The menu still reads both values back from either tag's leg.
    for (const l of [sourceTagLeg.id, targetTagLeg.id]) {
      expect(connectionTextValue(state().nodes, state().edges, l, "source")).toBe("SRC");
      expect(connectionTextValue(state().nodes, state().edges, l, "target")).toBe("DST");
    }
  });

  it("labels set before stubbing: each drawn once after stubbing, and both back on un-stub", () => {
    useSchematicStore.setState({
      edges: state().edges.map((e) => e.id === "edge-1" ? { ...e, data: { ...e.data!, sourceLabel: "SRC", targetLabel: "DST" } } : e),
    });
    expect(drawnEndLabels()).toEqual(ONCE_EACH);
    const { legs } = stubEdge1();
    expect(drawnEndLabels()).toEqual(expect.arrayContaining(ONCE_EACH));
    expect(drawnEndLabels()).toHaveLength(2);

    state().collapseStubsForEdge(legs[0].id);
    const full = state().edges.filter((e) => e.source === "device-1" && e.target === "device-3");
    expect(full).toHaveLength(1);
    expect(full[0].data).toMatchObject({ sourceLabel: "SRC", targetLabel: "DST" });
    expect(drawnEndLabels()).toEqual(ONCE_EACH);
  });
});

describe("bulk edits and cable schedule edits on a stubbed connection (#459)", () => {
  /** The bulk edit panel's write. */
  const bulkWrite = (edgeIds: string[], patch: Partial<ConnectionData>) => {
    const s = state();
    s.batchPatchEdgeData(bulkConnectionPatchTargets(s.nodes, s.edges, edgeIds.map((edgeId) => ({ edgeId, patch }))));
  };
  /** The cable schedule's cell-edit write. */
  const scheduleWrite = (edits: CableScheduleCellEdit[]) => {
    const s = state();
    s.batchPatchEdgeData(bulkConnectionPatchTargets(s.nodes, s.edges, cableScheduleEditPatches(s.edges, edits)));
  };

  it("a colour applied with only the target leg selected survives Show Full Connection, in one undo step", () => {
    const { sourceTagLeg, targetTagLeg } = stubbedFromTags();
    const before = state().undoSize;
    bulkWrite([targetTagLeg.id, "edge-3"], { color: "#ff0000" });
    expect(state().undoSize).toBe(before + 1);
    for (const id of [sourceTagLeg.id, targetTagLeg.id, "edge-3"]) expect(leg(id).data?.color).toBe("#ff0000");
    state().collapseStubsForEdge(targetTagLeg.id);
    expect(leg("edge-1").data?.color).toBe("#ff0000");
  });

  it("hiding the cable ID from the schedule's row hides it at both ends", () => {
    const { sourceTagLeg, targetTagLeg } = stubbedFromTags();
    const row = computeCableSchedule(state().nodes, state().edges).find((r) => r.edgeId === sourceTagLeg.id)!;
    bulkWrite([row.edgeId], { hideCableId: true });
    for (const id of [sourceTagLeg.id, targetTagLeg.id]) {
      expect(connectionMenuModel(state(), id, null)!.isCableIdHidden).toBe(true);
    }
    bulkWrite([row.edgeId], { hideCableId: undefined });
    for (const id of [sourceTagLeg.id, targetTagLeg.id]) {
      expect(connectionMenuModel(state(), id, null)!.isCableIdHidden).toBe(false);
    }
  });

  it("several columns of one row are all kept, each on the leg that owns it", () => {
    const { sourceTagLeg, targetTagLeg } = stubbedFromTags();
    const row = { edgeId: sourceTagLeg.id };
    const before = state().undoSize;
    scheduleWrite([
      { row, columnId: "cableId", value: "X7" },
      { row, columnId: "cableLength", value: "9 m" },
      { row, columnId: "notes", value: "spare pair" },
    ]);
    expect(state().undoSize).toBe(before + 1);
    expect(leg(sourceTagLeg.id).data).toMatchObject({ cableId: "X7", cableLength: "9 m", notes: "spare pair" });
    expect(leg(targetTagLeg.id).data).toMatchObject({ notes: "spare pair" });
    expect(leg(targetTagLeg.id).data?.cableId).toBeUndefined();
    expect(leg(targetTagLeg.id).data?.cableLength).toBeUndefined();
  });

  it("lengths and IDs on several patch segments are one undo step and don't touch the connection's own", () => {
    const before = state().undoSize;
    scheduleWrite([
      { row: { edgeId: "edge-3", segIndex: 0 }, columnId: "cableLength", value: "1 m" },
      { row: { edgeId: "edge-3", segIndex: 1 }, columnId: "cableLength", value: "2 m" },
      { row: { edgeId: "edge-3", segIndex: 1 }, columnId: "cableId", value: "B-side" },
      { row: { edgeId: "edge-3", segIndex: 1 }, columnId: "notes", value: "n" },
    ]);
    expect(state().undoSize).toBe(before + 1);
    const { cableLength, cableId } = (file.edges as ConnectionEdge[]).find((e) => e.id === "edge-3")!.data!;
    expect(leg("edge-3").data).toMatchObject({
      patchSegments: [{ cableLength: "1 m" }, { cableLength: "2 m", label: "B-side" }], notes: "n",
    });
    expect(leg("edge-3").data?.cableLength).toBe(cableLength);
    expect(leg("edge-3").data?.cableId).toBe(cableId);
  });
});
