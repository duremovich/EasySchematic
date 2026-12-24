/** Setting a racked device's U height from the rack view, and the no-height count (#267). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "../testSchematic/schematic.json";
import { useSchematicStore } from "../store";
import { computeRackStats } from "../rackStats";
import { inferRackHeightU } from "../rackUtils";
import type { DeviceData, RackElevationPage, SchematicFile } from "../types";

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

const PAGE = "rackpage-1";
const AMP = "device-6"; // rp-2, U3-4; U5 is free, U6 left is a half-rack device
const st = () => useSchematicStore.getState();
const data = (id: string) => st().nodes.find((n) => n.id === id)!.data as DeviceData;
const page = () => st().pages.find((p) => p.id === PAGE) as RackElevationPage;

beforeEach(() => {
  st().importFromJSON(structuredClone(fixture) as unknown as SchematicFile);
});

describe("setRackedDeviceHeight", () => {
  it("writes the device's real height, in one undo step", () => {
    const before = st().undoSize;
    expect(st().setRackedDeviceHeight(PAGE, "rp-2", 3)).toEqual({ ok: true });
    expect(data(AMP).heightMm).toBe(133.35);
    expect(inferRackHeightU(data(AMP))).toBe(3);
    expect(st().undoSize).toBe(before + 1);
    st().undo();
    expect(data(AMP).heightMm).toBe(88.9);
  });

  it("refuses to grow into the device above, and changes nothing", () => {
    const before = st().undoSize;
    const r = st().setRackedDeviceHeight(PAGE, "rp-2", 4);
    expect(r).toEqual({ ok: false, message: "Can't make Amp 4U: U6 is already taken in BOH Rack A" });
    expect(data(AMP).heightMm).toBe(88.9);
    expect(st().undoSize).toBe(before);
  });

  it("refuses to grow past the top of the rack", () => {
    st().updateRackPlacement(PAGE, "rp-2", { uPosition: 23 });
    expect(st().setRackedDeviceHeight(PAGE, "rp-2", 3)).toEqual({
      ok: false, message: "Can't make Amp 3U: it would go past the top in BOH Rack A",
    });
  });

  it("refuses to grow into a shelf", () => {
    // UK Media Player, U6 left: U7 is free, the shelf is at U8.
    expect(st().setRackedDeviceHeight(PAGE, "rp-3", 2).ok).toBe(true);
    expect(st().setRackedDeviceHeight(PAGE, "rp-3", 3).ok).toBe(false);
  });

  it("lets half-rack devices side by side differ in height", () => {
    st().patchDeviceData("device-14", { heightMm: 44.45, widthMm: 215 });
    st().addRackPlacement(PAGE, { rackId: "rack-1", deviceNodeId: "device-14", uPosition: 7, face: "front", halfRackSide: "right" });
    expect(st().setRackedDeviceHeight(PAGE, "rp-3", 2).ok).toBe(true);
  });

  it("checks the other racks the same device is mounted in", () => {
    const copyId = st().duplicateRackPage(PAGE);
    st().removeRackPlacement(PAGE, "rp-3"); // clear U6 on the original page only
    const r = st().setRackedDeviceHeight(PAGE, "rp-2", 4);
    expect(r.ok).toBe(false);
    const copy = st().pages.find((p) => p.id === copyId)!;
    expect(!r.ok && r.message).toContain(copy.label);
  });

  it("can always shrink, and rejects heights that aren't whole U", () => {
    expect(st().setRackedDeviceHeight(PAGE, "rp-2", 1).ok).toBe(true);
    expect(data(AMP).heightMm).toBe(44.45);
    for (const bad of [0, -1, 1.5, NaN]) expect(st().setRackedDeviceHeight(PAGE, "rp-2", bad).ok).toBe(false);
    expect(data(AMP).heightMm).toBe(44.45);
  });

  it("keeps an exact height that already rounds to the requested U", () => {
    st().patchDeviceData(AMP, { heightMm: 87 });
    expect(st().setRackedDeviceHeight(PAGE, "rp-2", 2)).toEqual({ ok: true });
    expect(data(AMP).heightMm).toBe(87);
  });

  it("confirming the guessed height of a device with no data records it", () => {
    const id = st().addRackPlacement(PAGE, { rackId: "rack-1", deviceNodeId: "device-12", uPosition: 14, face: "front" });
    const guess = inferRackHeightU(data("device-12"));
    const count = () => {
      const p = page();
      const map = new Map(st().nodes.map((n) => [n.id, n.data as DeviceData]));
      return computeRackStats(p.racks[0], p.placements, p.accessories, map).unknownHeightCount;
    };
    expect(count()).toBe(1);
    expect(st().setRackedDeviceHeight(PAGE, id, guess).ok).toBe(true);
    expect(data("device-12").heightMm).toBeCloseTo(guess * 44.45, 1);
    expect(count()).toBe(0);
  });

  it("survives save and load", () => {
    st().setRackedDeviceHeight(PAGE, "rp-2", 3);
    const saved = JSON.parse(JSON.stringify(st().exportToJSON())) as SchematicFile;
    st().importFromJSON(saved);
    expect(data(AMP).heightMm).toBe(133.35);
  });
});
