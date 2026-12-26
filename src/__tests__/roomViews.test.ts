import { beforeEach, describe, expect, it } from "vitest";
import {
  edgesForRoomView, existingPage, filterRoomTree, isCanvasPage, leavingCableLabel, nodesForRoomView, OUTSIDE_VIEW_CLASS,
  roomOfPage, roomPageId, roomPath, roomTree, roomView, shiftIntoFrame,
} from "../roomViews";
import { useSchematicStore } from "../store";
import type { ConnectionEdge, SchematicNode } from "../types";

const room = (id: string, x = 0, extra: object = {}, parentId?: string) =>
  ({ id, type: "room", parentId, position: { x, y: 0 }, style: { width: 400, height: 400 }, data: { label: id.toUpperCase(), ...extra } }) as unknown as SchematicNode;
const port = (id: string, direction: string) => ({ id, label: id, signalType: "sdi", direction });
const device = (id: string, parentId?: string, at = { x: 32, y: 32 }) =>
  ({
    id, type: "device", parentId, position: at, measured: { width: 192, height: 96 },
    data: { label: id, deviceType: "custom", ports: [port("in", "input"), port("out", "output")] },
  }) as unknown as SchematicNode;
const cable = (id: string, source: string, target: string, data: object = {}) =>
  ({ id, source, sourceHandle: "out", target, targetHandle: "in", data: { signalType: "sdi", ...data } }) as unknown as ConnectionEdge;
const none = new Set<string>();
const ids = (s?: ReadonlySet<string>) => [...(s ?? [])].sort();

describe("pages", () => {
  it("tells room tabs from the other pages", () => {
    expect(roomOfPage(roomPageId("a"))).toBe("a");
    expect(roomOfPage("schematic")).toBeNull();
    expect([isCanvasPage("schematic"), isCanvasPage("room:a"), isCanvasPage("rack-1")]).toEqual([true, true, false]);
  });

  it("falls back to the schematic when the page is gone", () => {
    expect(existingPage("room:a", [], [room("a")])).toBe("room:a");
    expect(existingPage("room:a", [], [])).toBe("schematic");
    expect(existingPage("room:d", [], [device("d")])).toBe("schematic");
    expect(existingPage("rack-1", [], [])).toBe("schematic");
  });

});

describe("roomTree", () => {
  const nodes = [
    room("f2", 0, { label: "Floor 10" }, "site"), room("site", 0, { label: "Site" }), room("f1", 0, { label: "Floor 2" }, "site"),
    room("hall", 0, { label: "Hall" }, "f1"), device("d1", "hall"), device("d2", "f1"), device("d3"),
  ];

  it("nests rooms, sorts them by name and counts the devices inside", () => {
    const [site] = roomTree(nodes);
    expect(site).toMatchObject({ label: "Site", devices: 2 });
    expect(site.rooms.map((r) => [r.label, r.devices])).toEqual([["Floor 2", 2], ["Floor 10", 0]]);
    expect(site.rooms[0].rooms.map((r) => r.id)).toEqual(["hall"]);
  });

  it("finds a room and keeps the way to it", () => {
    const found = filterRoomTree(roomTree(nodes), "hAll");
    expect(found.map((r) => r.id)).toEqual(["site"]);
    expect(found[0].rooms.map((r) => r.id)).toEqual(["f1"]);
    expect(filterRoomTree(roomTree(nodes), "nowhere")).toEqual([]);
  });

  it("gives the path from the outermost room", () => {
    expect(roomPath("hall", nodes).map((r) => r.label)).toEqual(["Site", "Floor 2", "Hall"]);
    expect(roomPath("d1", nodes)).toEqual([]);
  });
});

describe("roomView", () => {
  const nodes = [room("a"), room("inner", 0, {}, "a"), room("b", 800), device("a1", "a"), device("a2", "inner"), device("b1", "b")];

  it("shows nested rooms, whole cables inside, and one end of a cable that leaves", () => {
    const view = roomView("a", nodes, [cable("in", "a1", "a2"), cable("gone", "a2", "b1")], none)!;
    expect(ids(view.nodeIds)).toEqual(["a", "a1", "a2", "inner"]);
    expect(ids(view.edgeIds)).toEqual(["in"]);
    expect(view.leaving).toEqual([{ edgeId: "gone", nodeId: "a2", handleId: "out", farNodeId: "b1", farHandleId: "in" }]);
  });

  it("ignores cables between other rooms, and a room that is gone", () => {
    const view = roomView("a", [...nodes, device("b2", "b")], [cable("other", "b1", "b2")], none)!;
    expect(view.edgeIds.size + view.leaving.length).toBe(0);
    expect(roomView("nope", nodes, [], none)).toBeNull();
    expect(roomView("a1", nodes, [], none)).toBeNull();
  });

  it("takes a cable's handles with the cable", () => {
    const handle = (id: string, edgeId: string) =>
      ({ id, type: "waypoint", position: { x: 0, y: 0 }, data: { edgeId } }) as unknown as SchematicNode;
    const view = roomView("a", [...nodes, handle("w1", "in"), handle("w2", "gone")], [cable("in", "a1", "a2"), cable("gone", "a2", "b1")], none)!;
    expect(view.nodeIds.has("w1")).toBe(true);
    expect(view.nodeIds.has("w2")).toBe(false);
  });

  it("names the far device, its port and its room", () => {
    const view = roomView("a", nodes, [cable("gone", "a2", "b1")], none)!;
    const text = leavingCableLabel(view.leaving[0], true, new Map(nodes.map((n) => [n.id, n])), { showArrow: true, showPort: true });
    for (const part of ["→", "b1", "in", "B"]) expect(text).toContain(part);
  });

  it("keeps everything on the canvas, hides what is outside, and keeps identities", () => {
    const edges = [cable("in", "a1", "a2"), cable("gone", "a2", "b1")];
    const view = roomView("a", nodes, edges, none)!;
    const drawn = nodesForRoomView(nodes, "a", view);
    expect(drawn.map((n) => n.id)).toEqual(nodes.map((n) => n.id));
    expect(drawn.filter((n) => n.className?.includes(OUTSIDE_VIEW_CLASS)).map((n) => n.id)).toEqual(["b", "b1"]);
    expect(drawn[3]).toBe(nodes[3]);
    const lines = edgesForRoomView(edges, view);
    expect(lines.map((e) => !!e.hidden)).toEqual([false, true]);

    // A second pane on another room must not make the first one redraw everything.
    nodesForRoomView(nodes, "b", roomView("b", nodes, edges, none)!);
    nodesForRoomView(nodes, "a", view).forEach((n, i) => expect(n).toBe(drawn[i]));
  });
});

describe("shiftIntoFrame", () => {
  const frame = { left: 0, top: 0, right: 400, bottom: 400 };
  const box = (left: number, top: number, size = 100) => ({ left, top, right: left + size, bottom: top + size });

  it("moves only as far as needed, on the grid", () => {
    expect(shiftIntoFrame([box(10, 10)], frame, 16)).toEqual({ dx: 0, dy: 0 });
    expect(shiftIntoFrame([box(350, -20)], frame, 16)).toEqual({ dx: -64, dy: 32 });
    expect(shiftIntoFrame([], frame, 16)).toEqual({ dx: 0, dy: 0 });
  });

  it("lines up something too large with the top left corner", () => {
    expect(shiftIntoFrame([box(160, 160, 800)], frame, 16)).toEqual({ dx: -160, dy: -160 });
  });
});

describe("store", () => {
  const get = () => useSchematicStore.getState();
  const node = (id: string) => get().nodes.find((n) => n.id === id)!;
  beforeEach(() => {
    useSchematicStore.setState({
      nodes: [room("a"), room("b", 800), device("a1", "a"), device("b1", "b")],
      edges: [cable("gone", "a1", "b1")],
      activePage: "schematic", pages: [], undoStack: [], redoStack: [], hiddenAdapterNodeIds: new Set(),
    } as never);
  });

  it("puts what landed outside back in the room, and leaves the rest alone", () => {
    const before = node("a1");
    useSchematicStore.setState({ nodes: [...get().nodes, device("new", undefined, { x: 2000, y: 40 })] });
    get().keepInRoom(["new"], "a");
    get().keepInRoom(["a1"], "a");
    expect(node("new").parentId).toBe("a");
    expect(node("new").position.x + 192).toBeLessThanOrEqual(400);

    expect(node("a1")).toBe(before);
  });

  it("selects only what the tab shows, and drops the selection on leaving it", () => {
    get().setActivePage("room:a");
    get().selectAll();
    expect(get().nodes.filter((n) => n.selected).map((n) => n.id)).toEqual(["a1"]);
    expect(get().edges.some((e) => e.selected)).toBe(false);
    get().setActivePage("schematic");
    expect(get().nodes.some((n) => n.selected)).toBe(false);
  });
});
