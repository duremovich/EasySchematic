/**
 * Bundling cables keeps them on the path they were already taking. Bundling five monitor feeds
 * that ran under the rooms used to send each one out along its own handles, back to the router,
 * and across on a new trunk.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildComplexSchematic } from "../testSchematic/complex";
import { routeFixture } from "../routingHarness/route";
import { makeFixture } from "../routingHarness/fixtures";
import type { SchematicFile } from "../types";

const storage = new Map<string, string>();
let useSchematicStore: typeof import("../store").useSchematicStore;
beforeAll(async () => {
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, String(v)),
    removeItem: (k: string) => void storage.delete(k),
  });
  ({ useSchematicStore } = await import("../store"));
});
afterAll(() => { vi.unstubAllGlobals(); });

type Pt = { x: number; y: number };
const S = () => useSchematicStore.getState();
const FEEDS = [0, 1, 2, 3, 4].map((i) => `mon-sdi-2-${i}`);
const len = (w: Pt[]) => w.slice(1).reduce((d, p, i) => d + Math.abs(p.x - w[i].x) + Math.abs(p.y - w[i].y), 0);
/** Length of path walked over again: any grid step taken twice by the same cable. */
const doubledBack = (w: Pt[]) => {
  const seen = new Set<string>();
  let twice = 0;
  for (let i = 1; i < w.length; i++) {
    const [a, b] = [w[i - 1], w[i]];
    const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / 8;
    for (let k = 0; k < n; k++) {
      const m = `${a.x + ((b.x - a.x) * (k + 0.5)) / n},${a.y + ((b.y - a.y) * (k + 0.5)) / n}`;
      if (seen.has(m)) twice += 8;
      seen.add(m);
    }
  }
  return twice;
};
function route() {
  const f = makeFixture("t", S().nodes, S().edges, S().bundles);
  const { routes } = routeFixture(f.nodes, f.edges, { bundles: S().bundles });
  useSchematicStore.setState({ routedEdges: routes });
  return routes;
}
const edge = (id: string) => S().edges.find((e) => e.id === id)!;
const newBundle = () => edge(FEEDS[0]).data!.bundleId!;
const handleNodes = (id: string) => S().nodes.filter((n) => n.type === "waypoint" && n.data.edgeId === id);

/** The complex drawing with every device, but only the five feeds connected unless `all` is set. */
function load(change: (f: SchematicFile) => void = () => {}, all = false) {
  const f = buildComplexSchematic();
  if (!all) {
    f.edges = f.edges.filter((e) => FEEDS.includes(e.id));
    f.bundles = {};
  }
  change(f);
  S().importFromJSON(f);
  return route();
}

beforeEach(() => { useSchematicStore.setState({ autoRoute: true }); });

describe("bundling hand-routed cables", () => {
  it("runs the trunk along the path the cables were on", () => {
    const before = load(undefined, true);
    S().createBundle(FEEDS);
    const after = route();
    const trunk = after[`bundle:${newBundle()}`].waypoints;
    // Under the rooms, where the cables ran, and not over the top of them.
    expect(Math.min(...trunk.map((p) => p.y))).toBeGreaterThan(200);
    expect(trunk.some((p, i) => i > 0 && p.y === trunk[i - 1].y && p.y >= 1344 && p.y <= 1408
      && Math.abs(p.x - trunk[i - 1].x) > 2500)).toBe(true);
    for (const id of FEEDS) {
      expect(doubledBack(after[id].waypoints)).toBe(0);
      expect(len(after[id].waypoints)).toBeLessThan(len(before[id].waypoints) + 800);
    }
  });

  it("gives the handles back when the bundle is dissolved, and undo puts everything back", () => {
    load();
    const own = FEEDS.map((id) => edge(id).data!.manualWaypoints);
    S().createBundle(FEEDS);
    expect(FEEDS.every((id) => !edge(id).data!.manualWaypoints && handleNodes(id).length === 0)).toBe(true);
    route();
    S().dissolveBundle(newBundle());
    expect(FEEDS.map((id) => edge(id).data!.manualWaypoints)).toEqual(own);
    expect(FEEDS.every((id) => handleNodes(id).length === 2 && !edge(id).data!.unbundledHandles)).toBe(true);
    S().undo();
    S().undo();
    expect(FEEDS.map((id) => edge(id).data!.manualWaypoints)).toEqual(own);
    expect(FEEDS.every((id) => !edge(id).data!.bundleId)).toBe(true);
  });

  it("gives them back to one cable taken out, and to the last one left", () => {
    load();
    const own = edge(FEEDS[0]).data!.manualWaypoints;
    S().createBundle(FEEDS.slice(0, 2));
    route();
    S().removeFromBundle([FEEDS[1]]);
    expect(edge(FEEDS[0]).data!.manualWaypoints).toEqual(own);
    expect(handleNodes(FEEDS[0])).toHaveLength(2);
    expect(S().nodes.some((n) => n.type === "bundle-junction")).toBe(false);
  });

  it("drops them when only one end has moved since", () => {
    load();
    S().createBundle(FEEDS);
    useSchematicStore.setState({
      nodes: S().nodes.map((n) => n.id === "mon-2-0" ? { ...n, position: { x: n.position.x, y: n.position.y + 64 } } : n),
    });
    route();
    S().dissolveBundle(newBundle());
    expect(edge(FEEDS[0]).data!.manualWaypoints).toBeUndefined();
    expect(edge(FEEDS[1]).data!.manualWaypoints).toHaveLength(2);
  });

  it("puts the handles of a cable added later aside too", () => {
    load();
    S().createBundle(FEEDS.slice(0, 4));
    route();
    S().addToBundle(newBundle(), [FEEDS[4]]);
    expect(edge(FEEDS[4]).data!.manualWaypoints).toBeUndefined();
    expect(doubledBack(route()[FEEDS[4]].waypoints)).toBe(0);
  });

  it("survives saving and opening", () => {
    load();
    S().createBundle(FEEDS);
    const drawn = route()[FEEDS[2]].waypoints;
    S().importFromJSON(structuredClone(S().exportToJSON()));
    expect(route()[FEEDS[2]].waypoints).toEqual(drawn);
    expect(edge(FEEDS[2]).data!.unbundledHandles!.points).toHaveLength(2);
  });
});

describe("bundles and handles, found in review", () => {
  const trunkRunsUnderTheRooms = () =>
    S().bundles[newBundle()].trunkWaypoints!.some((p) => p.y >= 1344 && p.y <= 1408);

  it("adding a cable to a shaped bundle by bundling again keeps its trunk", () => {
    load();
    S().createBundle(FEEDS.slice(0, 4));
    route();
    S().createBundle(FEEDS);
    expect(Object.keys(S().bundles)).toHaveLength(1);
    expect(trunkRunsUnderTheRooms()).toBe(true);
    const after = route();
    for (const id of FEEDS) expect(doubledBack(after[id].waypoints)).toBe(0);
    S().dissolveBundle(newBundle());
    expect(FEEDS.every((id) => edge(id).data!.manualWaypoints?.length === 2)).toBe(true);
  });

  it("auto-route off with 'revert' leaves cables that joined or left a bundle since alone", () => {
    load();
    S().confirmAutoRouteOff(true);
    S().createBundle(FEEDS);
    S().toggleAutoRoute();
    route();
    S().dissolveBundle(newBundle());
    const own = FEEDS.map((id) => edge(id).data!.manualWaypoints);
    expect(own.every((w) => w?.length === 2)).toBe(true);
    route();
    S().confirmAutoRouteOff(false);
    expect(FEEDS.map((id) => edge(id).data!.manualWaypoints)).toEqual(own);
    // And the other way round: bundled while on.
    S().toggleAutoRoute();
    route();
    S().createBundle(FEEDS);
    route();
    S().confirmAutoRouteOff(false);
    const after = route();
    for (const id of FEEDS) expect(doubledBack(after[id].waypoints)).toBe(0);
  });

  it("cables that aren't drawn (hidden signal type) get their handles back too", () => {
    load();
    const own = edge(FEEDS[0]).data!.manualWaypoints;
    S().createBundle(FEEDS);
    useSchematicStore.setState({ routedEdges: {} });
    S().dissolveBundle(newBundle());
    expect(edge(FEEDS[0]).data!.manualWaypoints).toEqual(own);
  });

  it("disconnecting one of two after a port edit frees the other", () => {
    load();
    const own = edge(FEEDS[0]).data!.manualWaypoints;
    for (const all of [false, true]) {
      S().createBundle(FEEDS.slice(0, 2));
      useSchematicStore.setState({ pendingPortEditConflicts: [{ edgeId: FEEDS[1] }] as never });
      if (all) S().resolveAllPortEditConflicts("disconnect");
      else S().resolvePortEditConflict(FEEDS[1], "disconnect");
      expect(S().bundles).toEqual({});
      expect(edge(FEEDS[0]).data!.manualWaypoints).toEqual(own);
      expect(edge(FEEDS[0]).data!.bundleId).toBeUndefined();
      S().undo();
      S().undo();
      route();
    }
  });

  it("a pasted cable keeps its handles only if they still fit", () => {
    load();
    const own = edge(FEEDS[0]).data!.manualWaypoints!;
    S().createBundle(FEEDS);
    const pasteOne = () => {
      const before = new Set(S().edges.map((e) => e.id));
      useSchematicStore.setState({
        nodes: S().nodes.map((n) => ({ ...n, selected: n.id === "router" || n.id === "mon-2-0" })),
      });
      S().copySelected();
      S().pasteClipboard();
      return S().edges.find((e) => !before.has(e.id))!.data!;
    };
    const fits = pasteOne();
    expect(fits.bundleId).toBeUndefined();
    expect(fits.manualWaypoints!.map((p) => p.x)).toEqual(own.map((p) => p.x));
    expect(new Set(fits.manualWaypoints!.map((p, i) => p.y - own[i].y)).size).toBe(1);
    useSchematicStore.setState({
      nodes: S().nodes.map((n) => n.id === "mon-2-0" ? { ...n, position: { x: n.position.x, y: n.position.y + 640 } } : n),
    });
    expect(pasteOne().manualWaypoints).toBeUndefined();
  });
});

describe("bundling auto-routed cables", () => {
  it("keeps the trunk near the path they were on, with no handles", () => {
    const before = load((f) => { for (const e of f.edges) if (FEEDS.includes(e.id)) delete e.data!.manualWaypoints; });
    S().createBundle(FEEDS);
    const after = route();
    expect(S().bundles[newBundle()].trunkWaypoints).toBeUndefined();
    const mean = (r: typeof before) => FEEDS.reduce((d, id) => d + len(r[id].waypoints), 0) / FEEDS.length;
    for (const id of FEEDS) expect(doubledBack(after[id].waypoints)).toBe(0);
    expect(mean(after)).toBeLessThan(mean(before) * 1.1);
  });
});

describe("with auto-route off", () => {
  it("a bundle made from frozen cables follows them, and auto-routes again when it comes back on", () => {
    load((f) => { for (const e of f.edges) if (FEEDS.includes(e.id)) delete e.data!.manualWaypoints; });
    S().confirmAutoRouteOff(true);
    expect(edge(FEEDS[0]).data!.autoRouteWaypoints).toBe(true);
    S().createBundle(FEEDS);
    expect(S().bundles[newBundle()].trunkWaypoints!.length).toBeGreaterThan(2);
    S().toggleAutoRoute();
    expect(S().bundles[newBundle()].trunkWaypoints).toBeUndefined();
    route();
    S().dissolveBundle(newBundle());
    expect(edge(FEEDS[0]).data!.manualWaypoints).toBeUndefined();
  });
});
