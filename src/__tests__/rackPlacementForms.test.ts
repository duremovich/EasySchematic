/** Place in Rack and Auto-Populate follow a device's Rack Form, as dragging it in does (#276). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "../testSchematic/schematic.json";
import { useSchematicStore } from "../store";
import { describeProposal, findRackSlot, noRackSpaceMessage, proposeRackPlacements, rackSlotAt } from "../rackLink";
import { inferRackForm, inferRackHeightU } from "../rackUtils";
import type { DeviceData, RackAccessory, RackData, RackDevicePlacement, RackElevationPage, SchematicFile, SchematicNode } from "../types";

// The store reads and writes localStorage, which these tests' environment doesn't provide.
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() { return m.size; },
  };
});

const U = 44.45;
const dev = (id: string, data: Partial<DeviceData>) =>
  ({ id, type: "device", position: { x: 0, y: 0 }, data: { label: id, deviceType: "x", ports: [], ...data } }) as unknown as SchematicNode;
const full = (id: string, u = 1) => dev(id, { heightMm: u * U, widthMm: 482 });
const half = (id: string, u = 1) => dev(id, { heightMm: u * U, widthMm: 215 });
const small = (id: string, heightMm = 30) => dev(id, { heightMm, widthMm: 120 });
const rackOf = (heightU: number) => ({ id: "r", label: "R", rackType: "floor-19", heightU, depthMm: 600, widthClass: "19in", position: { x: 0, y: 0 } }) as RackData;
const run = (heightU: number, nodes: SchematicNode[], placed: RackDevicePlacement[] = [], acc: RackAccessory[] = []) =>
  proposeRackPlacements(rackOf(heightU), nodes, placed, nodes, acc);
const where = (r: ReturnType<typeof run>) => r.placements.map((p) => [p.deviceNodeId, p.uPosition, p.halfRackSide ?? ""]);

describe("Auto-Populate by Rack Form", () => {
  it("puts two half-rack devices in one U", () => {
    expect(where(run(4, [half("a"), full("b"), half("c")]))).toEqual([["a", 1, "left"], ["b", 2, ""], ["c", 1, "right"]]);
  });

  it("fills the open bay beside a half-rack device already there", () => {
    const placed = [{ id: "p", rackId: "r", deviceNodeId: "a", uPosition: 3, face: "front", halfRackSide: "right" }] as RackDevicePlacement[];
    expect(where(run(4, [half("a"), half("b")], placed))).toEqual([["b", 3, "left"]]);
  });

  it("honours a Rack Form set by hand", () => {
    const nodes = [dev("a", { heightMm: U, widthMm: 482, rackForm: "half" }), dev("b", { heightMm: U, rackForm: "half" })];
    expect(where(run(1, nodes))).toEqual([["a", 1, "left"], ["b", 1, "right"]]);
  });

  it("leaves room above a new shelf for what stands on it", () => {
    // "a" is 60 mm tall, which rounds to 1U, but on a 1U shelf it reaches into U2.
    expect(where(run(4, [small("a", 60), full("b")]))).toEqual([["a", 1, ""], ["b", 3, ""]]);
  });

  it("gives the reason that fits the device", () => {
    const wide = dev("w", { heightMm: 300, widthMm: 900 });
    expect(describeProposal(run(1, [full("a"), full("b"), half("c"), wide])))
      .toBe("Placed 1 · 1 skipped (no full-width space left on the front) · 1 skipped (no half-width space left on the front) · 1 skipped (too wide for a rack)");
  });
});

describe("no space for a device that goes on a shelf", () => {
  const data = (n: SchematicNode) => n.data as DeviceData;

  it("Place in Rack states the U the shelf and device need together", () => {
    const tall = data(small("a", 60));
    expect(findRackSlot({ placements: [], accessories: [] }, rackOf(1), tall, () => undefined)).toBeUndefined();
    expect(findRackSlot({ placements: [], accessories: [] }, rackOf(2), tall, () => undefined)?.uPosition).toBe(1);
    expect(noRackSpaceMessage(rackOf(1), tall)).toBe("No space in R: a needs 2U, a shelf plus the space above it");
    expect(noRackSpaceMessage(rackOf(1), data(small("b", 95)))).toContain("needs 3U");
    expect(noRackSpaceMessage(rackOf(1), data(small("c")))).toBe("No space in R: c needs 1U, for a shelf");
    expect(noRackSpaceMessage(rackOf(1), data(full("d", 2)))).toBe("No space in R for 2U device");
  });

  it("Auto-Populate doesn't claim a visibly free 1U is taken", () => {
    expect(describeProposal(run(1, [small("a", 60)])))
      .toBe("Placed 0 · 1 skipped (no space on the front for a shelf and the device on it)");
  });
});

/** Which device or accessory holds each U and bay; throws when two want the same one. */
function occupancy(rack: RackData, placements: RackDevicePlacement[], accessories: RackAccessory[], data: Map<string, DeviceData>) {
  const cells = new Map<string, string>();
  const claim = (owner: string, from: number, rows: number, bays: string[]) => {
    for (let u = from; u < from + rows; u++) for (const bay of bays) {
      const held = cells.get(`${u}${bay}`);
      if (held || u > rack.heightU) throw new Error(`${owner} at U${u} ${bay}: ${held ?? "outside the rack"}`);
      cells.set(`${u}${bay}`, owner);
    }
  };
  for (const a of accessories) if (a.face === "front") claim(a.id, a.uPosition, a.heightU, ["left", "right"]);
  for (const p of placements) {
    if (p.face !== "front") continue;
    const d = data.get(p.deviceNodeId)!;
    if (!p.mountedOnShelfId) claim(p.id, p.uPosition, inferRackHeightU(d), p.halfRackSide ? [p.halfRackSide] : ["left", "right"]);
    else {
      const extra = Math.ceil((d.heightMm ?? U) / U - 0.1) - 1; // what stands above the shelf's own U
      if (extra > 0) claim(p.id, p.uPosition + 1, extra, ["left", "right"]);
    }
  }
  return cells;
}

describe("in the store", () => {
  const st = () => useSchematicStore.getState();
  const page = () => st().pages.find((p) => p.type === "rack-elevation") as RackElevationPage;
  const load = (rack: RackData, nodes: SchematicNode[], placements: RackDevicePlacement[], accessories: RackAccessory[]) => {
    useSchematicStore.setState({
      nodes, edges: [],
      pages: [{ id: "pg", label: "Racks", type: "rack-elevation", racks: [rack], placements, accessories }],
    });
  };
  beforeEach(() => st().importFromJSON(structuredClone(fixture) as unknown as SchematicFile));

  it("one undo takes back a whole Auto-Populate, shelves included", () => {
    const nodes = [full("a"), half("b"), half("c"), small("d")];
    load(rackOf(6), nodes, [], []);
    const before = st().undoSize;
    st().placeDevicesInRack("pg", proposeRackPlacements(page().racks[0], nodes, [], nodes, []).placements);
    expect(page().placements).toHaveLength(4);
    expect(page().accessories).toHaveLength(1);
    expect(page().placements.find((p) => p.deviceNodeId === "d")!.mountedOnShelfId).toBe(page().accessories[0].id);
    expect(st().undoSize).toBe(before + 1);
    st().undo();
    expect([page().placements.length, page().accessories.length]).toEqual([0, 0]);
  });

  it("holds in random racks of mixed forms: no overlaps, honest skips, nothing already there moves", () => {
    let seed = 276;
    const rnd = (n: number) => { // high bits: the low ones of this generator repeat
      seed = (seed * 48271) % 2147483647;
      return Math.floor((seed / 2147483647) * n);
    };
    const seen = { full: 0, half: 0, "shelf-only": 0, skipped: 0, shared: 0 };
    for (let i = 0; i < 400; i++) {
      const rack = rackOf(4 + rnd(11));
      const make = (id: string) => {
        const u = 1 + rnd(3);
        switch (rnd(7)) {
          case 0: case 1: return full(id, u);
          case 2: case 3: return half(id, u);
          case 4: return small(id, 10 + rnd(120));
          case 5: return dev(id, { heightMm: u * U, rackForm: (["full", "half", "shelf-only"] as const)[rnd(3)] });
          default: return dev(id, { heightMm: u * U });
        }
      };
      const nodes = Array.from({ length: 3 + rnd(10) }, (_, k) => make(`d${k}`));
      const data = new Map(nodes.map((n) => [n.id, n.data as DeviceData]));
      load(rack, nodes, [], []);
      // A few aimed at random U first, kept only where they don't already overlap.
      for (const n of nodes.slice(0, 3)) {
        const d = data.get(n.id)!;
        const face = rnd(4) === 0 ? "rear" as const : "front" as const;
        const slot = rackSlotAt(d, rack, 1 + rnd(rack.heightU), inferRackHeightU(d), rnd(2) ? "left" : "right",
          (u, h, side) => st().isRackSlotAvailable("pg", "r", u, h, face, side));
        if (!slot.valid) continue;
        const was = page();
        st().addPlacementSmart("pg", "r", n.id, slot.uPosition, face, slot.halfRackSide);
        try { occupancy(rack, page().placements, page().accessories, data); } catch { useSchematicStore.setState({ pages: [was] }); }
      }
      const start = structuredClone(page());

      const r = proposeRackPlacements(rack, nodes, start.placements, nodes, start.accessories);
      expect(r.placements.length + r.noSpace.length + r.noHeight.length + r.tooWide.length).toBe(nodes.length - start.placements.length);
      st().placeDevicesInRack("pg", r.placements);
      const end = page();
      expect(end.placements.slice(0, start.placements.length)).toEqual(start.placements);
      expect(end.placements).toHaveLength(start.placements.length + r.placements.length);
      const cells = occupancy(rack, end.placements, end.accessories, data); // throws on an overlap

      for (const p of end.placements.slice(start.placements.length)) {
        const form = inferRackForm(data.get(p.deviceNodeId)!);
        expect(!!p.halfRackSide).toBe(form === "half");
        expect(!!p.mountedOnShelfId).toBe(form === "shelf-only");
        seen[form === "unknown" ? "full" : form as "half"]++;
      }
      for (let u = 1; u <= rack.heightU; u++) {
        const [l, rgt] = [cells.get(`${u}left`), cells.get(`${u}right`)];
        if (l && rgt && l !== rgt) seen.shared++;
      }
      // Skipped for space means there really is no slot for it, even in the finished rack.
      for (const n of r.noSpace) {
        seen.skipped++;
        const d = data.get(n.id)!;
        const form = inferRackForm(d);
        const rows = form === "shelf-only" ? Math.max(1, Math.ceil(d.heightMm! / U - 0.1)) : inferRackHeightU(d);
        const free = (u: number, bays: string[]) => Array.from({ length: rows }, (_, k) => u + k)
          .every((x) => x <= rack.heightU && bays.every((b) => !cells.has(`${x}${b}`)));
        for (let u = 1; u <= rack.heightU; u++) {
          const fits = form === "half" ? free(u, ["left"]) || free(u, ["right"]) : free(u, ["left", "right"]);
          expect(fits, `${n.id} fits at U${u}`).toBe(false);
        }
        expect(findRackSlot(end, rack, d, (id) => data.get(id))).toBeUndefined();
      }
    }
    for (const [k, n] of Object.entries(seen)) expect(n, k).toBeGreaterThan(50);
  });
});
