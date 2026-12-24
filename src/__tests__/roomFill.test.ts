import { describe, expect, it, vi } from "vitest";
import type { ReactFlowInstance } from "@xyflow/react";
import { defaultRoomFillOpacity, roomFillCss, roomNameBackdrop, roomLabelColor } from "../roomFill";
import { emitRoom } from "../dxfExport/nodes";
import { DxfWriter } from "../dxfExport/writer";
import { CANONICAL_LAYERS } from "../dxfExport/layers";
import { useSchematicStore } from "../store";
import type { RoomData, SchematicFile, SchematicNode } from "../types";

/** The store clears its preference keys when it opens a file. */
const memory = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, v),
  removeItem: (k: string) => void memory.delete(k),
});

const red: RoomData = { label: "r", color: "#ff0000" };
const plain: RoomData = { label: "r" };
const rack: RoomData = { label: "r", isEquipmentRack: true };

/** Fill and name colours of a room in the DXF output. */
function emitted(data: RoomData, sub = false, around: RoomData = { label: "p" }) {
  const node = { id: "r", type: "room", parentId: sub ? "p" : undefined, position: { x: 0, y: 0 }, measured: { width: 400, height: 300 }, data } as unknown as SchematicNode;
  const out: { fill?: number; label?: number } = {};
  const w = new DxfWriter();
  w.addSolidFillRect = (layer, _x, _y, _w, _h, style) => {
    if (layer === CANONICAL_LAYERS.ROOMS_FILL) out.fill = style!.trueColor;
  };
  w.addText = (_layer, _x, _y, _text, opts) => { out.label = opts.style?.trueColor; };
  emitRoom(w, node, {
    getInternalNode: (id: string) => ({
      ...(id === "r" ? node : { id, type: "room", data: around }),
      internals: { positionAbsolute: { x: 0, y: 0 }, handleBounds: null },
    }),
  } as unknown as ReactFlowInstance);
  return out;
}

describe("roomFillCss (#497)", () => {
  it("paints a room with no opacity of its own exactly as before", () => {
    expect(roomFillCss(red, false, false)).toBe("#ff00001a");
    expect(roomFillCss(red, true, true)).toBe("#ff000033");
    expect(roomFillCss(rack, false, true)).toBe("rgba(55,65,81,0.12)");
    expect(roomFillCss(plain, false, true)).toBe("rgba(239,246,255,0.3)");
    expect(roomFillCss(plain, false, false)).toBe("rgba(245,245,245,0.3)");
  });

  it("uses the room's own opacity from 0 to 100", () => {
    expect(roomFillCss({ ...red, fillOpacity: 0 }, false, false)).toBe("#ff000000");
    expect(roomFillCss({ ...red, fillOpacity: 50 }, true, false)).toBe("#ff000080");
    expect(roomFillCss({ ...red, fillOpacity: 100 }, false, true)).toBe("#ff0000ff");
    expect(roomFillCss({ ...rack, fillOpacity: 40 }, false, false)).toBe("rgba(55,65,81,0.4)");
    expect(roomFillCss({ ...plain, fillOpacity: 80 }, false, false)).toBe("rgba(245,245,245,0.8)");
    expect(roomFillCss({ ...red, fillOpacity: 250 }, false, false)).toBe("#ff0000ff");
  });

  it("setting the standard opacity by hand is the same as not setting one", () => {
    for (const room of [red, plain, rack, { ...rack, color: "#00ff00" }]) {
      for (const sub of [false, true]) {
        const byHand = { ...room, fillOpacity: defaultRoomFillOpacity(room, sub) };
        for (const selected of [false, true]) {
          expect(roomFillCss(byHand, sub, selected)).toBe(roomFillCss(room, sub, selected));
        }
        for (const canvas of ["#ffffff", "#0f172a"]) {
          const nodes = [{ id: "p", type: "room", data: plain }, { id: "r", type: "room", parentId: sub ? "p" : undefined, data: byHand }] as unknown as SchematicNode[];
          expect(roomNameBackdrop("r", nodes, canvas)).toBeNull();
        }
        expect(emitted(byHand, sub)).toEqual(emitted(room, sub));
      }
    }
  });

  it("reports the standard opacity the slider starts from", () => {
    expect([defaultRoomFillOpacity(red, false), defaultRoomFillOpacity(red, true)]).toEqual([10, 20]);
    expect([defaultRoomFillOpacity(plain, false), defaultRoomFillOpacity(rack, false)]).toEqual([30, 12]);
  });
});

describe("room fill in DXF", () => {
  it("keeps the standard tint, and no fill for an uncoloured room", () => {
    expect(emitted(red)).toEqual({ fill: 0xffd9d9, label: 0xff0000 });
    expect(emitted(plain)).toEqual({ fill: undefined, label: 0x1e293b });
  });

  it("follows the opacity, from no fill to the solid colour", () => {
    expect(emitted({ ...red, fillOpacity: 0 }).fill).toBeUndefined();
    expect(emitted({ ...red, fillOpacity: 100 }).fill).toBe(0xff0000);
    expect(emitted({ ...plain, fillOpacity: 100 }).fill).toBe(0xf5f5f5);
    const greens = [5, 10, 11, 50, 99].map((fillOpacity) => (emitted({ ...red, fillOpacity }).fill! >> 8) & 0xff);
    expect(greens).toEqual([...greens].sort((a, b) => b - a));
  });

  it("does not write a red name on a solid red room, but leaves a chosen line colour alone", () => {
    expect(emitted({ ...red, fillOpacity: 100 }).label).toBe(0x000000);
    expect(emitted({ ...red, borderColor: "#ff0000", fillOpacity: 100 }).label).toBe(0xff0000);
  });
});

describe("room name colour", () => {
  const MUTED = "#6b7280";
  const nested = (inner: RoomData, outer: RoomData) => [
    { id: "p", type: "room", data: outer },
    { id: "m", type: "room", parentId: "p", data: plain },
    { id: "c", type: "room", parentId: "m", data: inner },
  ] as unknown as SchematicNode[];
  const nameOf = (inner: RoomData, outer: RoomData, usual: string, canvas: string) =>
    roomLabelColor(inner, true, usual, roomNameBackdrop("c", nested(inner, outer), canvas), canvas);

  it("never changes while no room has an opacity of its own", () => {
    for (const data of [red, plain, rack, { label: "r", color: MUTED }]) {
      for (const [usual, canvas] of [[MUTED, "#ffffff"], ["#94a3b8", "#0f172a"]]) {
        for (const around of [plain, { label: "p", color: MUTED }]) expect(nameOf(data, around, usual, canvas)).toBe(usual);
        const alone = [{ id: "a", type: "room", data }] as unknown as SchematicNode[];
        expect(roomLabelColor(data, false, usual, roomNameBackdrop("a", alone, canvas), canvas)).toBe(usual);
      }
    }
  });

  it("turns black or white, whichever reads better, on a fill the usual colour is lost in", () => {
    const on = (color: string, fillOpacity: number) => roomLabelColor({ label: "r", color, fillOpacity }, false, MUTED, "#ffffff", "#ffffff");
    expect(on("#22c55e", 100)).toBe("#000000");
    expect(on("#374151", 100)).toBe("#ffffff");
    expect(on("#22c55e", 0)).toBe(MUTED);
    // Uncoloured fill, dark mode: near-white slab behind the light muted text.
    expect(roomLabelColor({ ...plain, fillOpacity: 100 }, false, "#94a3b8", "#0f172a", "#0f172a")).toBe("#000000");
  });

  it("stays readable in a room that has a strong fill, two rooms up included", () => {
    for (const inner of [plain, { ...plain, fillOpacity: 100 }]) {
      for (const color of ["#22c55e", "#3b82f6", "#ef4444", undefined]) {
        const outer = { label: "p", color, fillOpacity: 100 };
        expect(nameOf(inner, outer, "#94a3b8", "#0f172a")).toBe("#000000");
      }
    }
    expect(nameOf({ ...red, color: "#1e3a8a" }, { label: "p", color: "#1e3a8a", fillOpacity: 100 }, MUTED, "#ffffff")).toBe("#ffffff");
  });

  it("does the same in DXF", () => {
    const strongRed = { ...red, fillOpacity: 100 };
    expect(emitted({ ...plain, isEquipmentRack: true }, true, { ...rack, fillOpacity: 100 }).label).toBe(0xffffff);
    expect(emitted(plain, true, rack).label).toBe(0x1e293b);
    // Its own solid tint hides the room around it.
    expect(emitted(red, true, strongRed)).toEqual(emitted(red, true));
  });
});

describe("a room's fill opacity", () => {
  const rooms = () => useSchematicStore.getState().nodes.filter((n) => n.type === "room");
  it("is saved, opened, copied and undone with the room", () => {
    const s = useSchematicStore.getState();
    s.newSchematic();
    s.addRoom("A", { x: 0, y: 0 });
    s.updateRoom(rooms()[0].id, { label: "A", fillOpacity: 0 });
    s.undo();
    expect((rooms()[0].data as RoomData).fillOpacity).toBeUndefined();
    s.redo();
    const file = JSON.parse(JSON.stringify(s.exportToJSON())) as SchematicFile;
    s.newSchematic();
    s.importFromJSON(file);
    expect((rooms()[0].data as RoomData).fillOpacity).toBe(0);
    useSchematicStore.setState({ nodes: useSchematicStore.getState().nodes.map((n) => ({ ...n, selected: true })) });
    s.copySelected();
    s.pasteClipboard();
    expect(rooms().map((r) => (r.data as RoomData).fillOpacity)).toEqual([0, 0]);
  });
});
