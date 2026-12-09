/**
 * Handler-level tests for the Ship-10 "room edit" MCP tools (specs/mcp-improvements.md,
 * Feature Set B): move_room, resize_room, delete_room, rename_room.
 *
 * There are no new store actions — each handler mirrors the existing UI semantics:
 *   - move_room  = the single-room drag-stop path (App.tsx onNodeDragStop room branch:
 *                  write position → reparentAllDevices → snapRoomChildrenToGrid),
 *   - resize_room = the room resizer's commit (RoomNode.tsx handleResizeEnd →
 *                  store.onRoomResizeEnd),
 *   - delete_room = the two RoomContextMenu.tsx "Delete Room" / "Delete Room &
 *                  Contents" items (deleteNode / deleteNodeAndChildren),
 *   - rename_room = the in-room label edit's commit() (RoomNode.tsx → updateRoomLabel).
 *
 * Locked-room policy (pinned here): for the assistant a lock means "hands off".
 * move, resize and delete are refused for locked rooms — stricter than the editor,
 * whose context menu still lets a human delete one — and delete "with-children" is
 * also refused when a locked room is nested inside. rename stays available
 * (metadata, not layout).
 *
 * The store reads editor preferences from localStorage at import time, so we install
 * a minimal in-memory localStorage and import the store and bridge handlers
 * dynamically afterwards (same pattern as mcpEditing.test.ts).
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { ConnectionEdge, DeviceData, SchematicNode } from "../types";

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
let handlers: typeof import("../mcpBridge")["handlers"];

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  ({ useSchematicStore } = await import("../store"));
  ({ handlers } = await import("../mcpBridge"));
});

function device(id: string, x: number, y: number): SchematicNode {
  return {
    id,
    type: "device",
    position: { x, y },
    data: { label: id, deviceType: "test", ports: [] } as DeviceData,
  } as SchematicNode;
}

function roomNode(
  id: string,
  x: number,
  y: number,
  w = 400,
  h = 300,
  extra: Record<string, unknown> = {},
): SchematicNode {
  return {
    id,
    type: "room",
    position: { x, y },
    data: { label: id, ...extra },
    style: { width: w, height: h },
  } as SchematicNode;
}

/** A device seeded as an existing child of a room, at a room-relative position. */
function childDevice(id: string, roomId: string, x: number, y: number): SchematicNode {
  return { ...device(id, x, y), parentId: roomId } as SchematicNode;
}

function edge(id: string, source: string, target: string): ConnectionEdge {
  return {
    id,
    source,
    target,
    sourceHandle: `${source}-out`,
    targetHandle: `${target}-in`,
    data: { signalType: "hdmi" },
  } as ConnectionEdge;
}

function nodes() {
  return useSchematicStore.getState().nodes;
}

function node(id: string): SchematicNode {
  const n = nodes().find((x) => x.id === id);
  expect(n, `node ${id} should exist`).toBeTruthy();
  return n!;
}

beforeEach(() => {
  // Seed directly (setState does not push undo), so the next action's snapshot is this state.
  useSchematicStore.setState({ nodes: [device("device-1", 0, 0), device("device-2", 300, 0)], edges: [] });
});

// ---------------------------------------------------------------------------
// move_room
// ---------------------------------------------------------------------------
describe("move_room handler", () => {
  it("moves a room; children travel with it (room-relative coords preserved)", () => {
    useSchematicStore.setState({
      nodes: [
        roomNode("room-1", 160, 160),
        childDevice("device-1", "room-1", 32, 32),
        device("device-2", 2000, 2000),
      ],
      edges: [],
    });
    const res = handlers.move_room({ roomId: "room-1", x: 480, y: 320 }) as {
      roomId: string;
      position: { x: number; y: number };
      absorbedDeviceIds: string[];
      detachedDeviceIds: string[];
    };
    expect(res.roomId).toBe("room-1");
    expect(res.position).toEqual({ x: 480, y: 320 });
    expect(res.absorbedDeviceIds).toEqual([]);
    expect(res.detachedDeviceIds).toEqual([]);
    expect(node("room-1").position).toEqual({ x: 480, y: 320 });
    expect(node("device-1").parentId).toBe("room-1");
    expect(node("device-1").position).toEqual({ x: 32, y: 32 }); // untouched, relative
    expect(node("device-2").parentId).toBeUndefined();
    expect(node("device-2").position).toEqual({ x: 2000, y: 2000 });
  });

  it("snaps an off-grid position onto the grid and reports the snapped position", () => {
    useSchematicStore.setState({ nodes: [roomNode("room-1", 160, 160)], edges: [] });
    const res = handlers.move_room({ roomId: "room-1", x: 485, y: 323 }) as {
      position: { x: number; y: number };
    };
    expect(res.position).toEqual({ x: 480, y: 320 }); // GRID_SIZE 16
    expect(node("room-1").position).toEqual({ x: 480, y: 320 });
  });

  it("absorbs a top-level device that falls inside the moved room's new bounds, and reports it", () => {
    useSchematicStore.setState({
      nodes: [roomNode("room-1", 0, 0), device("device-2", 560, 400)],
      edges: [],
    });
    // Center of a size-less device is position + (72, 24) (reparentAllDevices defaults):
    // (632, 424) — outside the room at (0,0), inside after the move to (480,320).
    const res = handlers.move_room({ roomId: "room-1", x: 480, y: 320 }) as {
      absorbedDeviceIds: string[];
    };
    expect(res.absorbedDeviceIds).toEqual(["device-2"]);
    expect(node("device-2").parentId).toBe("room-1");
    expect(node("device-2").position).toEqual({ x: 80, y: 80 }); // abs (560,400) − room (480,320)
  });

  it("refuses a locked room (the editor makes locked rooms non-draggable)", () => {
    useSchematicStore.setState({
      nodes: [roomNode("room-1", 160, 160, 400, 300, { locked: true })],
      edges: [],
    });
    const snapshot = JSON.stringify(nodes());
    expect(() => handlers.move_room({ roomId: "room-1", x: 480, y: 320 })).toThrow(/locked/i);
    expect(JSON.stringify(nodes())).toBe(snapshot); // nothing changed
  });

  it("refuses unknown room ids and non-room ids", () => {
    expect(() => handlers.move_room({ roomId: "room-404", x: 0, y: 0 })).toThrow(/No room found with id "room-404"/);
    expect(() => handlers.move_room({ roomId: "device-1", x: 0, y: 0 })).toThrow(/"device-1" is not a room/);
  });

  it("rejects non-finite positions", () => {
    useSchematicStore.setState({ nodes: [roomNode("room-1", 160, 160)], edges: [] });
    expect(() => handlers.move_room({ roomId: "room-1", x: NaN, y: 320 })).toThrow(/finite/);
  });

  it("is undoable in one step (including the absorbed device)", () => {
    useSchematicStore.setState({
      nodes: [roomNode("room-1", 160, 160), device("device-2", 560, 400)],
      edges: [],
    });
    handlers.move_room({ roomId: "room-1", x: 480, y: 320 });
    useSchematicStore.getState().undo();
    expect(node("room-1").position).toEqual({ x: 160, y: 160 });
    expect(node("device-2").parentId).toBeUndefined();
    expect(node("device-2").position).toEqual({ x: 560, y: 400 });
  });
});

// ---------------------------------------------------------------------------
// resize_room
// ---------------------------------------------------------------------------
describe("resize_room handler", () => {
  it("resizes a room and reports children pushed out as detached warnings", () => {
    // Room origin on-grid (96,96) so the detached child's absolute position is too.
    useSchematicStore.setState({
      nodes: [roomNode("room-1", 96, 96, 600, 400), childDevice("device-1", "room-1", 416, 288)],
      edges: [],
    });
    // device-1 abs (512, 384), center (584, 408) — inside 600x400, outside 320x208.
    const res = handlers.resize_room({ roomId: "room-1", width: 320, height: 208 }) as {
      roomId: string;
      size: { width: number; height: number };
      detachedDeviceIds: string[];
    };
    expect(res.roomId).toBe("room-1");
    expect(res.size).toEqual({ width: 320, height: 208 });
    expect(res.detachedDeviceIds).toEqual(["device-1"]);
    expect(node("room-1").style).toMatchObject({ width: 320, height: 208 });
    expect(node("device-1").parentId).toBeUndefined();
    expect(node("device-1").position).toEqual({ x: 512, y: 384 }); // released at absolute position
  });

  it("keeps a child that still fits, with no detach warnings", () => {
    useSchematicStore.setState({
      nodes: [roomNode("room-1", 96, 96, 600, 400), childDevice("device-1", "room-1", 32, 32)],
      edges: [],
    });
    const res = handlers.resize_room({ roomId: "room-1", width: 320, height: 208 }) as {
      detachedDeviceIds: string[];
    };
    expect(res.detachedDeviceIds).toEqual([]);
    expect(node("device-1").parentId).toBe("room-1");
    expect(node("device-1").position).toEqual({ x: 32, y: 32 });
  });

  it("requires both width and height (a resize always sets both)", () => {
    useSchematicStore.setState({ nodes: [roomNode("room-1", 96, 96)], edges: [] });
    expect(() =>
      handlers.resize_room({ roomId: "room-1", width: 320 } as Record<string, unknown>),
    ).toThrow(/width and height are both required/i);
    expect(() =>
      handlers.resize_room({ roomId: "room-1", height: 208 } as Record<string, unknown>),
    ).toThrow(/width and height are both required/i);
  });

  it("enforces the 200x150 editor minimums", () => {
    useSchematicStore.setState({ nodes: [roomNode("room-1", 96, 96)], edges: [] });
    expect(() => handlers.resize_room({ roomId: "room-1", width: 199, height: 300 })).toThrow(/minimum|too small/i);
    expect(() => handlers.resize_room({ roomId: "room-1", width: 400, height: 149 })).toThrow(/minimum|too small/i);
  });

  it("refuses a locked room (the editor hides the resizer on locked rooms)", () => {
    useSchematicStore.setState({
      nodes: [roomNode("room-1", 96, 96, 400, 300, { locked: true })],
      edges: [],
    });
    const snapshot = JSON.stringify(nodes());
    expect(() => handlers.resize_room({ roomId: "room-1", width: 600, height: 400 })).toThrow(/locked/i);
    expect(JSON.stringify(nodes())).toBe(snapshot);
  });

  it("refuses unknown room ids", () => {
    expect(() => handlers.resize_room({ roomId: "room-404", width: 600, height: 400 })).toThrow(
      /No room found with id "room-404"/,
    );
  });

  it("is undoable in one step (size and detached child restored)", () => {
    useSchematicStore.setState({
      nodes: [roomNode("room-1", 96, 96, 600, 400), childDevice("device-1", "room-1", 416, 288)],
      edges: [],
    });
    handlers.resize_room({ roomId: "room-1", width: 320, height: 208 });
    useSchematicStore.getState().undo();
    expect(node("room-1").style).toMatchObject({ width: 600, height: 400 });
    expect(node("device-1").parentId).toBe("room-1");
    expect(node("device-1").position).toEqual({ x: 416, y: 288 });
  });

  it("updates the room's measured size too (React Flow does not re-measure external style writes)", () => {
    // Found live (Nov 30 2026): the rendered DOM follows the new style, but React Flow
    // leaves node.measured at the OLD size, so roomSummary (get_schematic), absRect
    // and the reparent containment math all keep seeing the pre-resize room. The
    // first resize of a fresh room looks correct only because measured is absent.
    useSchematicStore.setState({
      nodes: [
        { ...roomNode("room-1", 96, 96, 208, 160), measured: { width: 208, height: 160 } } as SchematicNode,
      ],
      edges: [],
    });
    const res = handlers.resize_room({ roomId: "room-1", width: 320, height: 208 }) as {
      size: { width: number; height: number };
    };
    expect(res.size).toEqual({ width: 320, height: 208 });
    const room = node("room-1");
    expect(room.style).toMatchObject({ width: 320, height: 208 });
    expect(room.measured).toMatchObject({ width: 320, height: 208 }); // no longer stale
  });
});

// ---------------------------------------------------------------------------
// delete_room
// ---------------------------------------------------------------------------
describe("delete_room handler", () => {
  it("keep-children deletes only the room; children are released at absolute positions (the UI's Delete Room)", () => {
    useSchematicStore.setState({
      nodes: [roomNode("room-1", 100, 100), childDevice("device-1", "room-1", 20, 30), device("device-2", 900, 900)],
      edges: [edge("edge-1", "device-1", "device-2")],
    });
    const res = handlers.delete_room({ roomId: "room-1", mode: "keep-children" }) as {
      deleted: boolean;
      roomId: string;
      mode: string;
      releasedIds: string[];
    };
    expect(res).toMatchObject({ deleted: true, roomId: "room-1", mode: "keep-children" });
    expect(res.releasedIds).toEqual(["device-1"]);
    expect(nodes().some((n) => n.id === "room-1")).toBe(false);
    expect(node("device-1").parentId).toBeUndefined();
    expect(node("device-1").position).toEqual({ x: 120, y: 130 }); // room origin + relative
    // The connection between two surviving devices survives with them.
    expect(useSchematicStore.getState().edges.some((e) => e.id === "edge-1")).toBe(true);
  });

  it("with-children deletes the room and every nested descendant (the UI's Delete Room & Contents)", () => {
    useSchematicStore.setState({
      nodes: [
        roomNode("room-1", 0, 0),
        childDevice("device-1", "room-1", 16, 16),
        { ...roomNode("room-2", 48, 48, 200, 150), parentId: "room-1" } as SchematicNode,
        childDevice("device-2", "room-2", 16, 16),
      ],
      edges: [],
    });
    const res = handlers.delete_room({ roomId: "room-1", mode: "with-children" }) as {
      deleted: boolean;
      deletedIds: string[];
    };
    expect(res.deleted).toBe(true);
    expect([...res.deletedIds].sort()).toEqual(["device-1", "device-2", "room-1", "room-2"]);
    expect(nodes().map((n) => n.id)).toEqual([]);
  });

  it("mode is required and must be one of the two UI menu semantics", () => {
    useSchematicStore.setState({ nodes: [roomNode("room-1", 0, 0)], edges: [] });
    expect(() => handlers.delete_room({ roomId: "room-1" } as Record<string, unknown>)).toThrow(/mode/i);
    expect(() =>
      handlers.delete_room({ roomId: "room-1", mode: "nuke" } as Record<string, unknown>),
    ).toThrow(/mode/i);
  });

  it("refuses a locked room in both modes (stricter than the editor: locked = hands off)", () => {
    useSchematicStore.setState({
      nodes: [roomNode("room-1", 0, 0, 400, 300, { locked: true }), childDevice("device-1", "room-1", 16, 16)],
      edges: [],
    });
    const snapshot = JSON.stringify(nodes());
    expect(() => handlers.delete_room({ roomId: "room-1", mode: "keep-children" })).toThrow(/locked/i);
    expect(() => handlers.delete_room({ roomId: "room-1", mode: "with-children" })).toThrow(/locked/i);
    expect(JSON.stringify(nodes())).toBe(snapshot);
  });

  it("with-children refuses when a locked room is nested inside; keep-children still works", () => {
    useSchematicStore.setState({
      nodes: [
        roomNode("room-1", 0, 0),
        { ...roomNode("room-2", 48, 48, 200, 150, { locked: true }), parentId: "room-1" } as SchematicNode,
      ],
      edges: [],
    });
    const snapshot = JSON.stringify(nodes());
    expect(() => handlers.delete_room({ roomId: "room-1", mode: "with-children" })).toThrow(/locked room "room-2"/);
    expect(JSON.stringify(nodes())).toBe(snapshot);
    const res = handlers.delete_room({ roomId: "room-1", mode: "keep-children" }) as { releasedIds: string[] };
    expect(res.releasedIds).toEqual(["room-2"]);
    expect(node("room-2").parentId).toBeUndefined();
  });

  it("refuses unknown room ids", () => {
    expect(() => handlers.delete_room({ roomId: "room-404", mode: "keep-children" })).toThrow(
      /No room found with id "room-404"/,
    );
  });
});

// ---------------------------------------------------------------------------
// rename_room
// ---------------------------------------------------------------------------
describe("rename_room handler", () => {
  it("renames a room, trimming the label on the way in", () => {
    useSchematicStore.setState({ nodes: [roomNode("room-1", 0, 0)], edges: [] });
    const res = handlers.rename_room({ roomId: "room-1", label: "  Stage Left  " }) as {
      roomId: string;
      label: string;
      changed: boolean;
    };
    expect(res).toEqual({ roomId: "room-1", label: "Stage Left", changed: true });
    expect((node("room-1").data as { label: string }).label).toBe("Stage Left");
  });

  it("reports changed:false with no empty undo step when the label is the same (the in-editor rename ignores it)", () => {
    useSchematicStore.setState({ nodes: [roomNode("Stage Left", 0, 0)], edges: [] });
    const undoBefore = useSchematicStore.getState().undoSize;
    const res = handlers.rename_room({ roomId: "Stage Left", label: "Stage Left" }) as { changed: boolean };
    expect(res.changed).toBe(false);
    expect(useSchematicStore.getState().undoSize).toBe(undoBefore);
  });

  it("refuses empty and whitespace-only labels", () => {
    useSchematicStore.setState({ nodes: [roomNode("room-1", 0, 0)], edges: [] });
    expect(() => handlers.rename_room({ roomId: "room-1", label: "   " })).toThrow(/label is required/i);
    expect(() => handlers.rename_room({ roomId: "room-1", label: "" })).toThrow(/label is required/i);
  });

  it("renames a locked room (the in-editor double-click rename has no lock gate)", () => {
    useSchematicStore.setState({
      nodes: [roomNode("room-1", 0, 0, 400, 300, { locked: true })],
      edges: [],
    });
    const res = handlers.rename_room({ roomId: "room-1", label: "Amp Room" }) as { changed: boolean };
    expect(res.changed).toBe(true);
    expect((node("room-1").data as { label: string }).label).toBe("Amp Room");
  });

  it("refuses unknown room ids and non-room ids", () => {
    expect(() => handlers.rename_room({ roomId: "room-404", label: "X" })).toThrow(/No room found with id "room-404"/);
    expect(() => handlers.rename_room({ roomId: "device-1", label: "X" })).toThrow(/"device-1" is not a room/);
  });
});
