/** "Export Room as PDF" (#498): what goes on the sheet, and how it is framed. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { collectRoomContents, exportRoomPdf, fitRoomPage, redrawJumps, runStaysInside } from "../roomExport";
import { exportPdf, sheetFilter, type PartialSheet } from "../pdfExport";
import { usePortAddressPlan } from "../portAddressStore";
import { useSchematicStore } from "../store";
import { PAGE_MARGIN_IN, getPaperSize } from "../printConfig";
import type { RoutedEdge } from "../edgeRouter";
import type { ConnectionEdge, SchematicNode } from "../types";

vi.mock("../pdfExport", async (original) => ({ ...(await original<typeof import("../pdfExport")>()), exportPdf: vi.fn() }));

const at = (id: string, type: string, [x, y, w, h]: number[], parentId?: string, data = {}) =>
  ({ id, type, parentId, position: { x, y }, measured: { width: w, height: h }, data }) as unknown as SchematicNode;
const edge = (id: string, source: string, target: string) => ({ id, source, target, data: {} }) as unknown as ConnectionEdge;
const none = new Set<string>();
const collect = (room: string, nodes: SchematicNode[], edges: ConnectionEdge[] = [], hidden: Set<string> = none) => {
  const got = collectRoomContents(room, nodes, edges, hidden);
  return { nodes: [...got.nodeIds].sort(), edges: [...got.edgeIds].sort() };
};

describe("collectRoomContents", () => {
  // outer (0..1000) holds inner (500..900); other sits well to the right.
  const nodes = [
    at("outer", "room", [0, 0, 1000, 600]), at("inner", "room", [500, 100, 400, 400], "outer"), at("other", "room", [2000, 0, 1000, 600]),
    at("a", "device", [50, 50, 144, 64], "outer"), at("b", "device", [50, 50, 144, 64], "inner"), at("memo", "note", [50, 200, 100, 50], "inner"),
    at("x", "device", [50, 50, 144, 64], "other"), at("y", "device", [500, 50, 144, 64], "other"),
  ];
  const edges = [edge("a-b", "a", "b"), edge("b-x", "b", "x"), edge("x-y", "x", "y")];

  it("takes nested rooms with their parent, and cables with an end in the room", () => {
    expect(collect("outer", nodes, edges)).toEqual({ nodes: ["a", "b", "inner", "memo", "outer"], edges: ["a-b", "b-x"] });
  });

  it("leaves the surrounding room out of a nested room's export", () => {
    expect(collect("inner", nodes, edges)).toEqual({ nodes: ["b", "inner", "memo"], edges: ["a-b", "b-x"] });
  });

  it("finds a room added over existing devices, which has taken them but has no parent itself", () => {
    const added = [
      at("late", "room", [100, 100, 300, 300]), at("later", "room", [150, 150, 200, 200]),
      ...nodes, at("c", "device", [20, 20, 144, 64], "late"),
      // Hangs well outside both rooms' centres of mass but belongs to the innermost one.
      at("d", "device", [60, 60, 100, 48], "later"),
    ];
    expect(collect("outer", added).nodes).toEqual(["a", "b", "c", "d", "inner", "late", "later", "memo", "outer"]);
    // ...and the unparented room's own export doesn't drag the big one in with it.
    expect(collect("late", added).nodes).toEqual(["c", "d", "late", "later"]);
  });

  it("finds shapes, notes, devices and tags that were never dragged into the room", () => {
    const loose = [
      ...nodes, at("shape", "annotation", [200, 300, 200, 100]), at("note", "note", [300, 400, 100, 50]),
      at("dev", "device", [300, 200, 144, 64]), at("tag", "stub-label", [300, 500, 80, 16]), at("text", "text-stub", [100, 500, 80, 16], undefined, { anchorNodeId: "x" }),
    ];
    expect(collect("outer", loose, [edge("leg", "x", "tag")])).toEqual({
      nodes: ["a", "b", "dev", "inner", "memo", "note", "outer", "shape", "tag", "text"], edges: ["leg"],
    });
  });

  it("leaves out neighbours that only overlap the edge, and rooms or shapes around it", () => {
    const around = [
      ...nodes, at("next", "room", [900, 0, 400, 600]), at("in-next", "device", [200, 50, 144, 64], "next"),
      at("poking", "device", [950, 300, 144, 64]), at("site", "room", [-500, -500, 2000, 1600]), at("zone", "annotation", [-100, -100, 1200, 800]),
    ];
    expect(collect("outer", around).nodes).toEqual(["a", "b", "inner", "memo", "outer"]);
  });

  it("keeps a device assigned to the room even when it overhangs", () => {
    expect(collect("outer", [...nodes, at("over", "device", [980, 300, 144, 64], "outer")]).nodes).toContain("over");
  });

  it("takes the tags of its devices from outside the room", () => {
    const tags = [at("tag-b", "stub-label", [50, 500, 80, 16], "other"), at("text-b", "text-stub", [1500, 0, 80, 16], undefined, { anchorNodeId: "b" })];
    expect(collect("inner", [...nodes, ...tags], [edge("leg1", "b", "tag-b")])).toEqual({ nodes: ["b", "inner", "memo", "tag-b", "text-b"], edges: ["leg1"] });
  });

  it("skips what the canvas doesn't draw", () => {
    const unseen = [at("panel", "device", [100, 300, 144, 64], undefined, { offCanvas: true }), at("handle", "waypoint", [100, 300, 1, 1]), at("ad", "device", [100, 300, 32, 32], "outer")];
    expect(collect("outer", [...nodes, ...unseen], [], new Set(["ad"])).nodes).toEqual(["a", "b", "inner", "memo", "outer"]);
  });

  it("follows a run through a hidden adapter from either end", () => {
    const run = [...nodes, at("ad", "device", [300, 300, 32, 32], "other")];
    const legs = [edge("in", "x", "ad"), edge("out", "ad", "b")];
    expect(collect("inner", run, legs, new Set(["ad"])).edges).toEqual(["in", "out"]);
    // Shown, the adapter is an ordinary device: only its own cable into the room counts.
    expect(collect("inner", run, legs).edges).toEqual(["out"]);
  });

  it("ignores a hidden adapter in the room when neither end of its run is", () => {
    const run = [...nodes, at("ad", "device", [100, 100, 32, 32], "inner")];
    expect(collect("inner", run, [edge("in", "x", "ad"), edge("out", "ad", "y")], new Set(["ad"])).edges).toEqual([]);
  });
});

describe("runStaysInside", () => {
  const legs = [edge("in", "a", "ad"), edge("out", "ad", "b"), edge("away", "a", "x")];
  it("looks past a hidden adapter to the real ends", () => {
    const inside = (e: ConnectionEdge, ids: string[]) => runStaysInside(e, new Set(ids), legs, new Set(["ad"]));
    expect(inside(legs[0], ["a", "b"])).toBe(true);
    expect(inside(legs[0], ["a"])).toBe(false);
    expect(inside(legs[2], ["a", "b"])).toBe(false);
  });
});

describe("fitRoomPage", () => {
  const bounds = { x: 300, y: -200, width: 1200, height: 800 };
  const base = { paperSize: getPaperSize("letter"), orientation: "landscape" as const, titleBlockHeightIn: 1 };
  /** The room's rectangle on paper, in inches from the drawing border. */
  const onPaper = ({ page, scale }: NonNullable<ReturnType<typeof fitRoomPage>>) => {
    const inch = (px: number) => (px * scale) / 96;
    return {
      left: inch(bounds.x - page.contentX), top: inch(bounds.y - page.contentY),
      right: inch(bounds.x + bounds.width - page.contentX), bottom: inch(bounds.y + bounds.height - page.contentY),
    };
  };

  it.each(["landscape", "portrait"] as const)("fits the room above the title block, %s", (orientation) => {
    const fit = fitRoomPage(bounds, { ...base, orientation })!;
    const r = onPaper(fit);
    const [w, h] = orientation === "landscape" ? [11, 8.5] : [8.5, 11];
    expect(r.left).toBeGreaterThan(0);
    expect(r.top).toBeGreaterThan(0);
    expect(r.right).toBeLessThan(w - 2 * PAGE_MARGIN_IN);
    expect(r.bottom).toBeLessThan(h - 2 * PAGE_MARGIN_IN - 1);
    expect((fit.page.widthPx * fit.scale) / 96).toBeCloseTo(w);
    expect((fit.page.heightPx * fit.scale) / 96).toBeCloseTo(h);
  });

  it("grows a small room to at most double size, in the middle of the sheet", () => {
    const small = { ...bounds, width: 200, height: 150 };
    const { page, scale } = fitRoomPage(small, base)!;
    expect(scale).toBe(2);
    expect(small.x + small.width / 2).toBeCloseTo(page.x + page.widthPx / 2);
    expect(small.y + small.height / 2).toBeCloseTo(page.y + page.heightPx / 2);
  });

  it("shrinks a big one", () => {
    expect(fitRoomPage({ ...bounds, width: 9000, height: 9000 }, base)!.scale).toBeLessThan(0.25);
  });

  it.each(["top-left", "top-right", "bottom-left", "bottom-right"] as const)("keeps the room off a %s signal key", (corner) => {
    const key = { width: 1, height: 3, corner };
    const r = onPaper(fitRoomPage(bounds, { ...base, colorKey: key })!);
    const w = 11 - 2 * PAGE_MARGIN_IN;
    const h = 8.5 - 2 * PAGE_MARGIN_IN;
    const beside = corner.endsWith("left") ? r.left >= key.width : r.right <= w - key.width;
    const clear = corner.startsWith("top") ? r.top >= key.height : r.bottom <= h - key.height;
    expect(beside || clear).toBe(true);
  });

  it("gives up on paper with no space for a drawing", () => {
    expect(fitRoomPage(bounds, { ...base, paperSize: getPaperSize("custom", 1, 1) })).toBeNull();
  });
});

describe("redrawJumps", () => {
  const route = (axis: "h" | "v", at: number) => {
    const [a, b] = axis === "h" ? [{ x: 0, y: at }, { x: 400, y: at }] : [{ x: at, y: 0 }, { x: at, y: 400 }];
    return {
      waypoints: [a, b], segments: [{ x1: a.x, y1: a.y, x2: b.x, y2: b.y, axis }],
      svgPath: "plain", svgPathWithHops: "with jumps",
    } as unknown as RoutedEdge;
  };
  const routes = { down: route("v", 200), over: route("h", 100), gone: route("h", 300) };

  it("closes the gap left by a cable that isn't shown", () => {
    expect(redrawJumps(routes, new Set(["down"])).get("down")).toBe("plain");
  });

  it("keeps jumps between cables that are", () => {
    const paths = redrawJumps(routes, new Set(["down", "over"]));
    expect(paths.get("over")).toMatch(/A/);
    expect(paths.get("down")!.match(/M/g)).toHaveLength(2); // one gap, not two
  });
});

describe("exportRoomPdf", () => {
  afterEach(() => {
    useSchematicStore.setState({ nodes: [], showPortAddresses: false });
    usePortAddressPlan.setState({ addresses: [] });
  });

  it("makes the page wide enough for port addresses reaching out of the room (#494)", async () => {
    const nodes = [at("room", "room", [0, 0, 2000, 300]), at("d", "device", [0, 50, 144, 64], "room"), at("out", "device", [-900, 50, 144, 64])];
    const rf = { getNodes: () => nodes, getNodesBounds: () => ({ x: 0, y: 0, width: 2000, height: 300 }) } as unknown as Parameters<typeof exportRoomPdf>[0];
    const address = { handleId: "p", x: 0, y: 80, dir: -1 as const, text: "2001:db8::1", fontPx: 7 };
    usePortAddressPlan.setState({ addresses: [{ ...address, nodeId: "d", end: 200 }, { ...address, nodeId: "out", end: 900 }] });
    const leftEdge = async (showPortAddresses: boolean) => {
      useSchematicStore.setState({ nodes, edges: [], showPortAddresses, printPaperId: "letter", printOrientation: "landscape" });
      await exportRoomPdf(rf, "room");
      return vi.mocked(exportPdf).mock.lastCall![6]!.page.contentX;
    };
    const off = await leftEdge(false);
    const on = await leftEdge(true);
    expect(off).toBeGreaterThan(-200);
    expect(on).toBeLessThan(-200);
    expect(on).toBeGreaterThan(-400); // the device outside the room doesn't count
  });
});

describe("sheetFilter", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the labels of the sheet's cables and the port addresses of its devices (#494)", () => {
    class FakeElement {
      classList = { contains: () => false };
      parentElement = { classList: { contains: (c: string) => c === "react-flow__edgelabel-renderer" } };
      attrs: Record<string, string>;
      constructor(attrs: Record<string, string>) { this.attrs = attrs; }
      getAttribute(name: string) { return this.attrs[name] ?? null; }
      querySelector() { return null; }
    }
    vi.stubGlobal("Element", FakeElement);
    const keep = sheetFilter({ nodeIds: new Set(["in"]), edgeIds: new Set(["cable"]) } as unknown as PartialSheet);
    const kept = (attrs: Record<string, string>) => keep(new FakeElement(attrs) as unknown as Node);
    expect(kept({ "data-port-address-device": "in" })).toBe(true);
    expect(kept({ "data-port-address-device": "out" })).toBe(false);
    expect(kept({ "data-cable-label": "cable" })).toBe(true);
    expect(kept({ "data-cable-label": "other" })).toBe(false);
  });
});
