/** The off-page boxes can carry the short name, on screen and in the PDF alike (#400). */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RoutedEdge } from "../edgeRouter";
import type { ConnectionEdge, SchematicNode } from "../types";
import { getPaperSize } from "../printConfig";
import { computePageGrid } from "../printPageGrid";

class MemStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

let useSchematicStore: typeof import("../store")["useSchematicStore"];
let computePdfCrossingLabels: typeof import("../pdfExport")["computePdfCrossingLabels"];
let crossing: typeof import("../crossingLabels");

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  ({ useSchematicStore } = await import("../store"));
  ({ computePdfCrossingLabels } = await import("../pdfExport"));
  crossing = await import("../crossingLabels");
});
beforeEach(() => useSchematicStore.getState().newSchematic());

const device = (id: string, y: number, data: Record<string, unknown>) => ({
  id, type: "device", position: { x: 100, y }, measured: { width: 144, height: 64 },
  data: { ports: [], ...data },
}) as unknown as SchematicNode;

const nodes = [
  device("a", 100, { label: "Long Camera Name 2", baseLabel: "Long Camera Name", shortName: " CAM " }),
  device("b", 1500, { label: "Switcher", modelNumber: "SW-1" }),
];
const edges = [{ id: "e", source: "a", target: "b", data: { signalType: "sdi" } }] as unknown as ConnectionEdge[];
const routes = {
  e: { segments: [{ x1: 170, y1: 164, x2: 170, y2: 1500, axis: "v" }], waypoints: [] },
} as unknown as Record<string, RoutedEdge>;
const texts = (labels: { text: string }[]) => [...new Set(labels.map((l) => l.text))].sort();

describe("off-page box names", () => {
  it.each([
    ["device", ["Long Camera Name 2", "Switcher"]],
    // Keeps the auto-number; no short name means the device name, not the model number.
    ["short", ["CAM 2", "Switcher"]],
  ] as const)("%s name matches on screen and in the PDF", (mode, expected) => {
    useSchematicStore.getState().setPrintContinuationName(mode);
    const pages = computePageGrid(getPaperSize("letter"), "portrait", 1, nodes, 1, 0, 0);
    const screen = crossing.computeCrossingLabels(pages, routes, edges, nodes, undefined, (l) => l ?? "", undefined, mode);
    const pdf = pages.flatMap((p) => computePdfCrossingLabels(p, pages, routes, edges, nodes, 1));
    expect(texts(screen)).toEqual(expected);
    expect(texts(pdf)).toEqual(expected);
  });
});

describe("printContinuationName persistence", () => {
  const value = () => useSchematicStore.getState().printContinuationName;

  it("round-trips through file save and open, and resets on New", () => {
    useSchematicStore.getState().setPrintContinuationName("short");
    const saved = structuredClone(useSchematicStore.getState().exportToJSON());
    expect(saved.printContinuationName).toBe("short");
    useSchematicStore.getState().newSchematic();
    expect(value()).toBe("device");
    useSchematicStore.getState().importFromJSON(saved);
    expect(value()).toBe("short");
  });

  it("stays out of files at its default, and files without it open as device name", () => {
    const saved = structuredClone(useSchematicStore.getState().exportToJSON());
    expect(saved.printContinuationName).toBeUndefined();
    useSchematicStore.setState({ printContinuationName: "short" });
    useSchematicStore.getState().importFromJSON(saved);
    expect(value()).toBe("device");
  });

  it("survives autosave and reload", () => {
    useSchematicStore.getState().setPrintContinuationName("short");
    useSchematicStore.setState({ printContinuationName: "device" });
    expect(useSchematicStore.getState().loadFromLocalStorage()).toBe(true);
    expect(value()).toBe("short");
  });
});
