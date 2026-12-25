/**
 * #399 — routing handles on a bundle's shared trunk belong to the bundle.
 *
 * The store reads editor preferences from localStorage at import time, so a minimal
 * in-memory localStorage is installed before the store is imported.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import fixture from "../testSchematic/schematic.json";
import {
  addTrunkHandle, bundleJunctionsFor, freezeTrunk, isOnTrunk, reconcileBundleNodes, withoutTrunkHandles,
} from "../bundles";
import { connectionMenuModel } from "../connectionMenu";
import { routeFixture } from "../routingHarness/route";
import type { ConnectionEdge, SchematicFile } from "../types";

const store = new Map<string, string>();
let useSchematicStore: typeof import("../store").useSchematicStore;
const S = () => useSchematicStore.getState();

beforeAll(async () => {
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  });
  ({ useSchematicStore } = await import("../store"));
});
afterAll(() => { vi.unstubAllGlobals(); });

type Pt = { x: number; y: number };
const MEMBERS = ["edge-13", "edge-14", "edge-15"];
let bid = "";
const meta = () => S().bundles[bid];
const trunkHandles = () => S().nodes.filter((n) => n.type === "waypoint" && n.data.bundleId === bid);
const route = () => routeFixture(S().nodes, S().edges, { bundles: S().bundles }).routes;
const passes = (path: Pt[], p: Pt) => path.some((a, i) => {
  const b = path[i + 1];
  return b && Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y);
});
/** What a finished mouse drag of one handle does to the store. */
const drag = (id: string, position: Pt) => {
  S().setPendingUndoSnapshot();
  S().onNodesChange([{ id, type: "position", position: { x: position.x + 16, y: position.y }, dragging: true }]);
  S().onNodesChange([{ id, type: "position", position, dragging: false }]);
  S().flushPendingSnapshot();
};
/** Bundle three connections and put one handle in the middle of the drawn trunk. */
function routedTrunk(): Pt {
  const drawn = route()[`bundle:${bid}`].waypoints;
  const mid = { x: (drawn[0].x + drawn[drawn.length - 1].x) / 2, y: drawn[0].y };
  S().setBundleTrunkWaypoints(bid, addTrunkHandle(drawn, meta().trunkWaypoints, mid)!);
  return trunkHandles()[0].position;
}

beforeEach(() => {
  store.clear();
  const f = structuredClone(fixture) as unknown as SchematicFile;
  for (const n of f.nodes) if (["device-28", "device-29", "device-30"].includes(n.id)) n.position.x = 900;
  useSchematicStore.setState({ routedEdges: {} }); // not the last test's
  S().importFromJSON(f);
  S().createBundle(MEMBERS);
  bid = Object.keys(S().bundles)[0];
});

describe("trunk handles", () => {
  it("adding one leaves every member and the trunk drawn where they were", () => {
    const before = route();
    routedTrunk();
    const after = route();
    for (const id of [...MEMBERS, `bundle:${bid}`]) expect(after[id].waypoints).toEqual(before[id].waypoints);
    expect(trunkHandles()).toHaveLength(1);
    expect(S().edges.every((e) => !e.data?.manualWaypoints)).toBe(true);
  });

  it("the menu opened on a handle offers to remove it, not to add another there", () => {
    const at = routedTrunk();
    const state = { ...S(), routedEdges: route() } as Parameters<typeof connectionMenuModel>[0];
    const menu = (p: Pt) => {
      const m = connectionMenuModel(state, "edge-13", p)!;
      return [m.offerAddHandle, m.offerRemoveHandle];
    };
    expect(menu(at)).toEqual([false, true]);
    expect(menu(meta().trunkWaypoints![0])).toEqual([false, false]);
    expect(menu({ x: at.x + 64, y: at.y })[0]).toBe(true);
  });

  it("dragging one moves the trunk for every member, in one undo step", () => {
    const at = routedTrunk();
    const to = { x: at.x, y: at.y + 160 };
    const undoBefore = S().undoSize;
    drag(trunkHandles()[0].id, to);
    expect(S().undoSize).toBe(undoBefore + 1);
    expect(meta().trunkWaypoints![1]).toEqual(to);
    const moved = route();
    for (const id of [...MEMBERS, `bundle:${bid}`]) expect(passes(moved[id].waypoints, to)).toBe(true);
    S().undo();
    expect(meta().trunkWaypoints![1]).toEqual(at);
    expect(trunkHandles()[0].position).toEqual(at);
    S().redo();
    expect(meta().trunkWaypoints![1]).toEqual(to);
  });

  it("keeps a member's own handle on that member only", () => {
    routedTrunk();
    const { out } = bundleJunctionsFor(S().nodes, bid);
    const before = route();
    const own = { x: out!.position.x + 32, y: out!.position.y + 48 };
    S().setManualWaypoints("edge-13", [own]);
    const after = route();
    expect(passes(after["edge-13"].waypoints, own)).toBe(true);
    for (const id of ["edge-14", "edge-15", `bundle:${bid}`]) expect(after[id].waypoints).toEqual(before[id].waypoints);
    expect(trunkHandles()).toHaveLength(1);
  });

  it("dragging the break-in still reshapes a trunk that has handles", () => {
    routedTrunk();
    const { in: jin } = bundleJunctionsFor(S().nodes, bid);
    const to = { x: jin!.position.x, y: jin!.position.y + 48 };
    drag(jin!.id, to);
    expect(meta().trunkWaypoints![0]).toEqual(to);
    expect(route()[`bundle:${bid}`].waypoints[0]).toEqual(to);
  });

  it("survives file save and open, and the autosave", () => {
    const at = routedTrunk();
    drag(trunkHandles()[0].id, { x: at.x, y: at.y + 160 });
    const before = { routes: route(), trunk: meta().trunkWaypoints };
    const saved = JSON.parse(JSON.stringify(S().exportToJSON()));
    S().importFromJSON(saved);
    expect(meta().trunkWaypoints).toEqual(before.trunk);
    expect(trunkHandles()).toHaveLength(1);
    expect(route()).toEqual(before.routes);
    S().saveToLocalStorage();
    S().loadFromLocalStorage();
    expect(meta().trunkWaypoints).toEqual(before.trunk);
    expect(trunkHandles()).toHaveLength(1);
    expect(route()).toEqual(before.routes);
  });

  it("deleting the handle, or resetting, puts the trunk back on auto-routing", () => {
    const auto = route()[`bundle:${bid}`].waypoints;
    const at = routedTrunk();
    const id = trunkHandles()[0].id;
    drag(id, { x: at.x, y: at.y + 160 });
    useSchematicStore.setState({ nodes: S().nodes.map((n) => ({ ...n, selected: n.id === id })) });
    S().removeSelected();
    expect(meta().trunkWaypoints).toBeUndefined();
    expect(trunkHandles()).toHaveLength(0);
    expect(route()[`bundle:${bid}`].waypoints).toEqual(auto);
    S().undo();
    expect(trunkHandles()).toHaveLength(1);
    S().clearAllManualWaypoints();
    expect(meta().trunkWaypoints).toBeUndefined();
    expect(trunkHandles()).toHaveLength(0);
  });

  it("a pasted copy gets its own trunk, handle and anchors, moved with it", () => {
    routedTrunk();
    const ids = ["device-27", "device-28", "device-29", "device-30"];
    useSchematicStore.setState({ nodes: S().nodes.map((n) => ({ ...n, selected: ids.includes(n.id) })) });
    const original = meta().trunkWaypoints!;
    S().copySelected();
    S().pasteClipboard();
    const copy = Object.values(S().bundles).find((b) => b.id !== bid)!;
    const dy = copy.trunkWaypoints![0].y - original[0].y;
    expect(dy).toBeGreaterThan(0);
    const dx = copy.trunkWaypoints![0].x - original[0].x;
    expect(copy.trunkWaypoints).toEqual(original.map((p) => ({ x: p.x + dx, y: p.y + dy })));
    expect(S().nodes.filter((n) => n.type === "waypoint" && n.data.bundleId === copy.id).map((n) => n.position))
      .toEqual([copy.trunkWaypoints![1]]);
    expect(bundleJunctionsFor(S().nodes, copy.id).in!.position).toEqual(copy.trunkWaypoints![0]);
    expect(meta().trunkWaypoints).toEqual(original);
  });

  it("goes away with the bundle", () => {
    routedTrunk();
    S().dissolveBundle(bid);
    expect(S().nodes.some((n) => n.type === "waypoint" || n.type === "bundle-junction")).toBe(false);
  });

  it("is untouched by another connection's handles being placed and cleared", () => {
    const at = routedTrunk();
    S().setManualWaypoints("edge-17", [{ x: 5500, y: 700 }]);
    S().clearManualWaypoints("edge-17");
    expect(trunkHandles().map((n) => n.position)).toEqual([at]);
  });

  it("turning auto-route off keeps the drawn trunk and gives members no copy of it", () => {
    const at = routedTrunk();
    drag(trunkHandles()[0].id, { x: at.x, y: at.y + 160 });
    const routes = route();
    useSchematicStore.setState({ autoRoute: true, routedEdges: routes });
    S().confirmAutoRouteOff(true);
    const trunk = routes[`bundle:${bid}`].waypoints;
    expect(meta().trunkWaypoints).toEqual(trunk);
    for (const id of MEMBERS) {
      const own = S().edges.find((e) => e.id === id)!.data?.manualWaypoints ?? [];
      expect(own.some((p) => passes(trunk, p))).toBe(false);
    }
  });
});

describe("a trunk across auto-route off and on", () => {
  /** One handle dragged to a spot that gives the drawn trunk extra bends. */
  function bent() {
    const at = routedTrunk();
    drag(trunkHandles()[0].id, { x: at.x, y: at.y + 160 });
    useSchematicStore.setState({ autoRoute: true, _edgeWaypointStash: null, _bundleStash: null });
    return meta().trunkWaypoints!;
  }
  const off = (keep = true) => {
    useSchematicStore.setState({ routedEdges: route() });
    S().confirmAutoRouteOff(keep);
  };

  it("comes back to the user's own handles, however often it is toggled", () => {
    const own = bent();
    for (let i = 0; i < 2; i++) {
      off();
      expect(trunkHandles().length).toBeGreaterThan(1);
      S().toggleAutoRoute();
      expect(S().autoRoute).toBe(true);
      expect(meta()).toEqual({ id: bid, trunkWaypoints: own });
      expect(trunkHandles()).toHaveLength(1);
    }
  });

  it("also after saving and reopening while auto-route is off", () => {
    const own = bent();
    off();
    S().importFromJSON(JSON.parse(JSON.stringify(S().exportToJSON())));
    S().toggleAutoRoute();
    expect(meta()).toEqual({ id: bid, trunkWaypoints: own });
  });

  it("keeps handles the user moved in the meantime, as a connection does", () => {
    bent();
    off();
    const h = trunkHandles()[1];
    drag(h.id, { x: h.position.x, y: h.position.y + 32 });
    const edited = meta().trunkWaypoints;
    S().toggleAutoRoute();
    expect(meta().trunkWaypoints).toEqual(edited);
  });

  it("moving only the break-in still unfreezes, from the new break-in", () => {
    const own = bent();
    off();
    const { in: jin } = bundleJunctionsFor(S().nodes, bid);
    const to = { x: jin!.position.x, y: jin!.position.y + 32 };
    drag(jin!.id, to);
    S().toggleAutoRoute();
    expect(meta().trunkWaypoints).toEqual([to, ...own.slice(1)]);
  });

  it("'restore previous' puts the frozen trunk back as it was", () => {
    bent();
    off();
    const frozen = meta();
    S().toggleAutoRoute();
    off(false);
    expect(meta()).toEqual(frozen);
    S().toggleAutoRoute();
    expect(trunkHandles()).toHaveLength(1);
  });

  it("a copy pasted while auto-route is off unfreezes in its own place", () => {
    const own = bent();
    off();
    const ids = ["device-27", "device-28", "device-29", "device-30"];
    useSchematicStore.setState({ nodes: S().nodes.map((n) => ({ ...n, selected: ids.includes(n.id) })) });
    S().copySelected();
    S().pasteClipboard();
    S().toggleAutoRoute();
    const copy = Object.values(S().bundles).find((b) => b.id !== bid)!;
    const dy = copy.trunkWaypoints![0].y - own[0].y;
    const dx = copy.trunkWaypoints![0].x - own[0].x;
    expect(dy).toBeGreaterThan(0);
    expect(copy.trunkWaypoints).toEqual(own.map((p) => ({ x: p.x + dx, y: p.y + dy })));
  });
});

describe("existing bundles", () => {
  it("one without a routed trunk gets no handles, and its anchors stay put", () => {
    const nodes = S().nodes;
    expect(reconcileBundleNodes(nodes, S().edges, S().bundles)).toBe(nodes);
    const saved = JSON.parse(JSON.stringify(S().exportToJSON()));
    const before = route();
    S().importFromJSON(saved);
    expect(route()).toEqual(before);
    expect(trunkHandles()).toHaveLength(0);
  });

  it("members' own handles open as they were, even along the trunk", () => {
    const own = [{ x: 5200, y: 208 }];
    S().setManualWaypoints("edge-13", own);
    const before = route();
    S().importFromJSON(JSON.parse(JSON.stringify(S().exportToJSON())));
    expect(S().edges.find((e) => e.id === "edge-13")!.data!.manualWaypoints).toEqual(own);
    expect(meta().trunkWaypoints).toBeUndefined();
    expect(route()).toEqual(before);
  });
});

describe("picking the trunk", () => {
  const trunk = [{ x: 200, y: 100 }, { x: 800, y: 100 }];
  const member = [{ x: 100, y: 40 }, { x: 200, y: 40 }, ...trunk, { x: 800, y: 300 }, { x: 900, y: 300 }];

  it("tells the shared section from a member's own ends", () => {
    expect(isOnTrunk({ x: 500, y: 104 }, member, trunk)).toBe(true);
    expect(isOnTrunk({ x: 802, y: 200 }, member, trunk)).toBe(false);
    expect(isOnTrunk({ x: 150, y: 41 }, member, trunk)).toBe(false);
    expect(isOnTrunk({ x: 500, y: 104 }, member, undefined)).toBe(false);
  });

  it("the menu offers the bundle's handle on the trunk and the cable's own elsewhere", () => {
    const state = {
      nodes: S().nodes, edges: S().edges, hideAdapters: false, cableIdLabelMode: "endpoint" as const,
      bundles: { [bid]: { id: bid, trunkWaypoints: [trunk[0], { x: 400, y: 100 }, trunk[1]] } },
      routedEdges: { "edge-13": { waypoints: member }, [`bundle:${bid}`]: { waypoints: trunk } },
    };
    expect(connectionMenuModel(state, "edge-13", { x: 600, y: 100 })).toMatchObject({
      onTrunk: true, trunkHandleIndex: null, hasTrunkRoute: true, offerRemoveHandle: false,
    });
    expect(connectionMenuModel(state, "edge-13", { x: 410, y: 100 })).toMatchObject({ trunkHandleIndex: 0, offerRemoveHandle: true });
    expect(connectionMenuModel(state, "edge-13", { x: 850, y: 300 })).toMatchObject({ onTrunk: false });
    // A member's own handle nearer the pick wins over the trunk's.
    const edges = state.edges.map((e): ConnectionEdge => e.id === "edge-13" ? { ...e, data: { ...e.data!, manualWaypoints: [{ x: 415, y: 100 }] } } : e);
    expect(connectionMenuModel({ ...state, edges }, "edge-13", { x: 414, y: 100 })).toMatchObject({ trunkHandleIndex: null, offerRemoveHandle: true });
  });

  it("inserts handles in order along the trunk, even two on one straight run", () => {
    const one = addTrunkHandle(trunk, undefined, { x: 500, y: 103 })!;
    expect(one).toEqual([trunk[0], { x: 496, y: 100 }, trunk[1]]);
    const two = addTrunkHandle(trunk, one, { x: 640, y: 100 })!;
    expect(two.map((p) => p.x)).toEqual([200, 496, 640, 800]);
    expect(addTrunkHandle(trunk, two, { x: 300, y: 100 })!.map((p) => p.x)).toEqual([200, 304, 496, 640, 800]);
    expect(addTrunkHandle(trunk, two, { x: 497, y: 100 })).toBeNull();
    expect(withoutTrunkHandles(two, new Set([0]))!.map((p) => p.x)).toEqual([200, 640, 800]);
    expect(withoutTrunkHandles(one, new Set([0]))).toBeUndefined();
  });

  it("freezing leaves a trunk alone when the drawn route is not the one its handles made", () => {
    const pts = [trunk[0], { x: 400, y: 300 }, trunk[1]];
    expect(freezeTrunk(pts, trunk)).toBe(pts);
  });
});
