/**
 * Locked rooms are hands-off for the assistant (#488): every tool that would change a locked
 * room, its contents, or a connection reaching into it refuses and leaves the schematic
 * exactly as it was, until the user turns on "Let the assistant change locked rooms".
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionEdge, DeviceData, SchematicNode } from "../types";

const storage = new Map<string, string>();
let useSchematicStore: typeof import("../store")["useSchematicStore"];
let handlers: typeof import("../mcpBridge")["handlers"];
beforeAll(async () => {
  // Offline, so the device library is the bundled one.
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  };
  ({ useSchematicStore } = await import("../store"));
  ({ handlers } = await import("../mcpBridge"));
});
const st = () => useSchematicStore.getState();

const port = (id: string, direction: string) => ({ id, label: id, signalType: "hdmi", direction });
const device = (id: string, x: number, y: number, parentId?: string, extra: Partial<DeviceData> = {}) => ({
  id, type: "device", position: { x, y }, parentId, measured: { width: 144, height: 80 },
  data: { label: id, deviceType: "test", ports: [port("in", "input"), port("in2", "input"), port("out", "output"), port("out2", "output")], ...extra },
}) as unknown as SchematicNode;
const room = (id: string, x: number, y: number, locked: boolean, parentId?: string, w = 400, h = 300) => ({
  id, type: "room", position: { x, y }, parentId, style: { width: w, height: h }, data: { label: id, ...(locked ? { locked } : {}) },
}) as unknown as SchematicNode;
const note = (id: string, x: number, y: number, parentId?: string) => ({
  id, type: "note", position: { x, y }, parentId, style: { width: 200, height: 100 }, data: { html: "old" },
}) as unknown as SchematicNode;
const edge = (id: string, source: string, target: string, data = {}) => ({
  id, source, sourceHandle: "out", target, targetHandle: "in", data: { signalType: "hdmi", ...data },
}) as unknown as ConnectionEdge;

// "locked" (0,0) holds inA and inner room "nested" (with deep); "open" (1000,0) holds free1.
beforeEach(() => {
  useSchematicStore.setState({
    nodes: [
      room("locked", 0, 0, true), room("nested", 200, 100, false, "locked", 190, 190), room("open", 1000, 0, false),
      device("inA", 16, 16, "locked"), device("deep", 16, 16, "nested"),
      device("free1", 16, 16, "open", {
        slots: [{ slotId: "s1", label: "S1", slotFamily: "f", cardTemplateId: "c", cardLabel: "C", portIds: ["out"] }],
      } as Partial<DeviceData>),
      device("free2", 1016, 600), device("loose", 100, 200),
      note("noteIn", 16, 180, "locked"), note("noteOut", 1016, 800),
    ],
    edges: [edge("cross", "free1", "inA"), edge("plain", "free2", "free1")],
    pages: [], cableIdMap: {}, hiddenAdapterNodeIds: new Set(), mcpEditLockedRooms: false,
  });
});

const run = async (tool: keyof typeof handlers, params: Record<string, unknown>) => handlers[tool](params);
const LOCKED = /locked.*Ask the user to unlock it.*Let the assistant change locked rooms/;

const refused: [string, keyof typeof handlers, Record<string, unknown>][] = [
  ["set a property", "set_device_property", { nodeId: "inA", properties: { label: "x" } }],
  ["...on a device in a room nested in it", "set_device_property", { nodeId: "deep", properties: { label: "x" } }],
  ["...on a device lying in it without belonging to it", "set_device_property", { nodeId: "loose", properties: { label: "x" } }],
  ["move a device in it", "move_device", { nodeId: "inA", x: 32, y: 32 }],
  ["move a device onto it", "move_device", { nodeId: "free2", x: 100, y: 100 }],
  ["move a device onto it from another room", "move_device", { nodeId: "free1", x: -900, y: 100 }],
  ["delete a device in it", "delete_device", { nodeId: "inA" }],
  ["delete a device wired into it", "delete_device", { nodeId: "free1" }],
  ["connect to it", "connect_devices", { sourceNodeId: "free2", sourcePortId: "out2", targetNodeId: "inA", targetPortId: "in2" }],
  ["connect from it", "connect_devices", { sourceNodeId: "inA", sourcePortId: "out", targetNodeId: "free2", targetPortId: "in" }],
  ["delete a connection into it", "delete_connection", { connectionId: "cross" }],
  ["place a device in it", "place_device_in_room", { deviceId: "free2", roomId: "locked", x: 16, y: 16 }],
  ["place a device in a room nested in it", "place_device_in_room", { deviceId: "free2", roomId: "nested", x: 16, y: 16 }],
  ["take a device out of it", "place_device_in_room", { deviceId: "inA", roomId: "open", x: 16, y: 150 }],
  ["create a room over it", "create_room", { label: "r", x: 300, y: 200 }],
  ["move a room over it", "move_room", { roomId: "open", x: 200, y: 0 }],
  ["grow a room over it", "resize_room", { roomId: "nested", width: 300, height: 300 }],
  ["rename it", "rename_room", { roomId: "locked", label: "x" }],
  ["rename a room nested in it", "rename_room", { roomId: "nested", label: "x" }],
  ["delete a room with a device wired into it", "delete_room", { roomId: "open", mode: "with-children" }],
  ["remove a card wired into it", "remove_card", { deviceId: "free1", slotId: "s1" }],
  ["add a note on it", "add_note", { text: "hi", x: 50, y: 50 }],
  ["edit a note in it", "update_note", { noteId: "noteIn", text: "new" }],
  ["delete a note in it", "delete_note", { noteId: "noteIn" }],
  ["renumber cables", "renumber_cable_ids", {}],
];

describe("a locked room", () => {
  it.each(refused)("can't be changed: %s", async (_what, tool, params) => {
    const { nodes, edges } = st();
    await expect(run(tool, params)).rejects.toThrow(LOCKED);
    expect(st().nodes).toBe(nodes);
    expect(st().edges).toBe(edges);
  });

  it.each(refused)("can be once the user allows it: %s", async (_what, tool, params) => {
    st().setMcpEditLockedRooms(true);
    const { nodes, edges } = st();
    if (tool === "renumber_cable_ids") st().recomputeCableIds();
    await run(tool, params);
    if (tool !== "renumber_cable_ids") expect(st().nodes !== nodes || st().edges !== edges).toBe(true);
    st().setMcpEditLockedRooms(false);
  });

  it("refuses new devices in it, one by one in a batch", async () => {
    const [template] = (await import("../templateApi")).getBundledTemplates();
    const templateId = template.id ?? template.deviceType;
    await expect(run("add_device", { templateId, x: 100, y: 100 })).rejects.toThrow(LOCKED);
    const r = await run("add_devices", { devices: [{ templateId, x: 100, y: 100 }, { templateId, x: 3000, y: 100 }] });
    expect(r).toMatchObject({ succeeded: 1, failed: 1 });
  });

  it("is protected through a hidden adapter, and through a stub", async () => {
    useSchematicStore.setState({
      nodes: [...st().nodes, device("adapter", 1500, 900)],
      edges: [edge("legA", "free2", "adapter"), edge("legB", "adapter", "inA"),
        edge("s-src", "free1", "free2", { linkedConnectionId: "L" }), edge("s-tgt", "free2", "deep", { linkedConnectionId: "L" })],
      hiddenAdapterNodeIds: new Set(["adapter"]),
    });
    await expect(run("delete_connection", { connectionId: "legA" })).rejects.toThrow(LOCKED);
    await expect(run("set_connection_properties", { updates: [{ connectionId: "s-src", properties: { label: "x" } }] }))
      .resolves.toMatchObject({ failed: 1 });
  });

  it("leaves everything outside it, and reading, alone", async () => {
    expect(await run("get_schematic", {})).toMatchObject({ canEditLockedRooms: false });
    const rooms = ((await run("get_schematic", {})) as { rooms: { roomId: string; locked?: boolean }[] }).rooms;
    expect(rooms.filter((r) => r.locked).map((r) => r.roomId)).toEqual(["locked"]);
    await run("get_device", { nodeId: "inA" });
    await run("move_device", { nodeId: "free1", x: 32, y: 32 });
    await run("connect_devices", { sourceNodeId: "free1", sourcePortId: "out2", targetNodeId: "free2", targetPortId: "in" });
    await run("delete_connection", { connectionId: "plain" });
    await run("delete_device", { nodeId: "free2" });
    await run("create_room", { label: "beside", x: 400, y: 0 }); // shares an edge, not an area
    await run("update_note", { noteId: "noteOut", text: "new" });
  });

  it("stays put, with everything in it, when the room around it changes", async () => {
    useSchematicStore.setState({
      nodes: [room("outer", 0, 0, false, undefined, 960, 720), room("in", 32, 32, true, "outer", 608, 512), device("d", 16, 16, "in")],
      edges: [],
    });
    const inside = () => st().nodes.filter((n) => n.id === "in" || n.id === "d").map((n) => [n.id, n.parentId, n.position]);
    const before = inside();
    await expect(run("move_room", { roomId: "outer", x: 160, y: 160 })).rejects.toThrow(LOCKED);
    // Now the smaller of the two, so the device's centre counts as in "outer".
    await run("resize_room", { roomId: "outer", width: 400, height: 304 });
    expect(inside()).toEqual(before);
    await expect(run("delete_device", { nodeId: "d" })).rejects.toThrow(LOCKED);
  });

  it("neither loses nor gains devices when a room elsewhere changes", async () => {
    useSchematicStore.setState({ nodes: [...st().nodes, device("overhang", 390, 16, "locked")] });
    const membership = () => st().nodes.filter((n) => ["overhang", "loose", "inA", "deep"].includes(n.id)).map((n) => [n.id, n.parentId, n.position]);
    const before = membership();
    await run("create_room", { label: "far", x: 3008, y: 0 });
    await run("move_room", { roomId: "open", x: 1200, y: 0 });
    await run("resize_room", { roomId: "open", width: 480, height: 320 });
    expect(membership()).toEqual(before);
  });

  it("lets an overlapping room shrink", async () => {
    useSchematicStore.setState({ nodes: [...st().nodes, room("over", 300, 0, false, undefined, 500, 300)] });
    await run("resize_room", { roomId: "over", width: 400, height: 300 });
    await expect(run("resize_room", { roomId: "over", width: 416, height: 300 })).rejects.toThrow(LOCKED);
  });

  it("keeps its connections' patching when a panel elsewhere would go", async () => {
    useSchematicStore.setState({
      nodes: [...st().nodes, device("panel", 1016, 1000)],
      edges: [edge("patched", "inA", "deep", { patchHops: [{ panelNodeId: "panel", portId: "in" }] })],
    });
    await expect(run("delete_device", { nodeId: "panel" })).rejects.toThrow(LOCKED);
  });

  it("doesn't claim an adapter that only lies over it", async () => {
    useSchematicStore.setState({
      nodes: [...st().nodes, device("ad", 100, 120, undefined, { deviceType: "adapter", ports: [port("in", "input"), port("out", "output")] } as unknown as Partial<DeviceData>)],
      edges: [edge("a1", "free2", "ad"), edge("a2", "ad", "free1")],
    });
    await run("delete_connection", { connectionId: "a1" });
    expect(st().edges.some((e) => e.id === "a1")).toBe(false);
  });
});

describe("set_room_lock", () => {
  const isLocked = (id: string) => Boolean((st().nodes.find((n) => n.id === id)!.data as { locked?: boolean }).locked);

  it("is refused, both ways, until the user allows it", async () => {
    await expect(run("set_room_lock", { roomId: "locked", locked: false })).rejects.toThrow(/may not lock or unlock/);
    await expect(run("set_room_lock", { roomId: "open", locked: true })).rejects.toThrow(/may not lock or unlock/);
    expect([isLocked("locked"), isLocked("open")]).toEqual([true, false]);
  });

  it("locks and unlocks in one undo step, and reports no change", async () => {
    st().setMcpEditLockedRooms(true);
    expect(await run("set_room_lock", { roomId: "locked", locked: false })).toEqual({ roomId: "locked", locked: false, changed: true });
    expect(isLocked("locked")).toBe(false);
    st().undo();
    expect(isLocked("locked")).toBe(true);
    const { nodes } = st();
    expect(await run("set_room_lock", { roomId: "locked", locked: true })).toMatchObject({ changed: false });
    expect(st().nodes).toBe(nodes);
    await expect(run("set_room_lock", { roomId: "open", locked: "no" })).rejects.toThrow(/true or false/);
  });
});

it("the preference is saved in the browser, never in the schematic", () => {
  st().setMcpEditLockedRooms(true);
  expect(storage.get("easyschematic-mcp-edit-locked-rooms")).toBe("1");
  expect(JSON.stringify(st().exportToJSON())).not.toMatch(/editLockedRooms/i);
  expect([...storage].filter(([k, v]) => /editLockedRooms/i.test(v) && k)).toEqual([]);
});
