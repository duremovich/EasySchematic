/**
 * #490 — hand-placed handles are never removed when a schematic is opened.
 *
 * Opening used to drop every handle on a connection when any one of them was more than
 * 250 px outside its two devices, or inside another device's box. A route deliberately
 * drawn around equipment does both.
 *
 * The store reads editor preferences from localStorage at import time, so a minimal
 * in-memory localStorage is installed before the store is imported.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import fixture from "../testSchematic/schematic.json";
import type { SchematicFile } from "../types";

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

const file = () => structuredClone(fixture) as unknown as SchematicFile;
const handlesOf = (id: string) => S().edges.find((e) => e.id === id)?.data?.manualWaypoints;
const handleNodes = (id: string) =>
  S().nodes.filter((n) => n.type === "waypoint" && n.data.edgeId === id).map((n) => n.position);

// edge-13 runs between two devices in PoE Bench; edge-14 is its neighbour.
const FAR = [{ x: 5104, y: 2400 }, { x: 5200, y: 2400 }];
/** Inside device-19 (0,1152, 144x128), which neither connection touches. */
const INSIDE_A_DEVICE = [{ x: 64, y: 1200 }];

function drawnFile(): SchematicFile {
  S().importFromJSON(file());
  S().setManualWaypoints("edge-13", FAR);
  S().setManualWaypoints("edge-14", INSIDE_A_DEVICE);
  return JSON.parse(JSON.stringify(S().exportToJSON()));
}

function expectKept() {
  expect(handlesOf("edge-13")).toEqual(FAR);
  expect(handlesOf("edge-14")).toEqual(INSIDE_A_DEVICE);
  expect(handleNodes("edge-13")).toEqual(FAR);
  expect(handleNodes("edge-14")).toEqual(INSIDE_A_DEVICE);
}

describe("hand-placed handles survive opening a schematic (#490)", () => {
  beforeEach(() => store.clear());

  it("file open", () => {
    const saved = drawnFile();
    S().importFromJSON(file());
    expect(handlesOf("edge-13")).toBeUndefined();
    S().importFromJSON(saved);
    expectKept();
  });

  it("reopening the browser tab (autosave)", () => {
    drawnFile();
    S().saveToLocalStorage();
    const blob = new Map(store);
    S().importFromJSON(file());
    store.clear();
    for (const [k, v] of blob) store.set(k, v);
    S().loadFromLocalStorage();
    expectKept();
  });

  it("Reset Route still clears one cable, and Reset All Routes every cable", () => {
    S().importFromJSON(drawnFile());
    S().clearManualWaypoints("edge-13");
    expect(handlesOf("edge-13")).toBeUndefined();
    expect(handleNodes("edge-13")).toEqual([]);
    expect(handlesOf("edge-14")).toEqual(INSIDE_A_DEVICE);
    S().clearAllManualWaypoints();
    expect(handlesOf("edge-14")).toBeUndefined();
  });
});
