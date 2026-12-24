/** A cable-schedule import lands clear of what is already on the schematic (#338). */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "../testSchematic/schematic.json";
import { useSchematicStore } from "../store";
import { buildImportResult, detectColumns, extractConnections, matchDevices, parseCsv } from "../csvImport";
import { contentBounds } from "../importPlacement";
import { GRID_SIZE } from "../gridConstants";
import type { RoutedEdge } from "../edgeRouter";
import type { ConnectionEdge, SchematicFile, SchematicNode } from "../types";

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

const csv = readFileSync(
  fileURLToPath(new URL("../../docs/public/examples/cable-schedule-sample.csv", import.meta.url)), "utf8");
const build = () => {
  const { headers, rows } = parseCsv(csv);
  const conns = extractConnections(rows, detectColumns(headers));
  return buildImportResult(conns, matchDevices(conns, []));
};
const st = () => useSchematicStore.getState();
const pick = (ids: Set<string>, inside: boolean) => st().nodes.filter((n) => ids.has(n.id) === inside);

describe("importCsvData placement", () => {
  beforeEach(() => st().newSchematic());

  it("lands to the right of everything, as one block, on the grid", () => {
    st().importFromJSON(structuredClone(fixture) as unknown as SchematicFile);
    const oldNodes = structuredClone(st().nodes);
    const { nodes, edges } = build();
    const before = structuredClone(nodes);
    const ids = new Set(nodes.map((n) => n.id));
    st().importCsvData(nodes, edges);

    const existing = contentBounds(pick(ids, false), st().edges, st().routedEdges)!;
    const block = contentBounds(pick(ids, true))!;
    expect(block.left).toBeGreaterThan(existing.right);
    expect(Math.abs(block.top - existing.top)).toBeLessThanOrEqual(GRID_SIZE);

    // One shift for every top-level item; anything in an imported room keeps its place in it.
    const snap = (v: number) => Math.round(v / GRID_SIZE) * GRID_SIZE;
    const shifts = new Set<string>();
    for (const n of before) {
      const now = st().nodes.find((m) => m.id === n.id)!;
      const d = `${now.position.x - snap(n.position.x)},${now.position.y - snap(n.position.y)}`;
      if (n.parentId) expect(d).toBe("0,0");
      else shifts.add(d);
      expect(Math.abs(now.position.x % GRID_SIZE) + Math.abs(now.position.y % GRID_SIZE)).toBe(0);
    }
    expect(shifts.size).toBe(1);

    // What was already there has not moved.
    for (const o of oldNodes) expect(st().nodes.find((n) => n.id === o.id)!.position).toEqual(o.position);
  });

  it("clears cables that reach past the devices", () => {
    const note = { id: "note-1", type: "note", position: { x: 0, y: 0 }, style: { width: 200, height: 100 }, data: { html: "" } } as unknown as SchematicNode;
    const edge = { id: "e1", source: "a", target: "b", data: { signalType: "sdi", manualWaypoints: [{ x: 900, y: 40 }] } } as unknown as ConnectionEdge;
    const routed = { e1: { segments: [{ x1: 1500, y1: 0, x2: 1200, y2: 0, axis: "h" }] } } as unknown as Record<string, RoutedEdge>;
    expect(contentBounds([note], [edge])!.right).toBe(900);
    useSchematicStore.setState({ nodes: [note], edges: [edge], routedEdges: routed });
    const { nodes, edges } = build();
    const ids = new Set(nodes.map((n) => n.id));
    st().importCsvData(nodes, edges);
    expect(contentBounds(pick(ids, true))!.left).toBeGreaterThan(1500);
  });

  it("arrives selected, alone, and asks the canvas to show it; one undo removes it", () => {
    st().importFromJSON(structuredClone(fixture) as unknown as SchematicFile);
    useSchematicStore.setState((s) => ({
      activePage: "rackpage-1",
      nodes: s.nodes.map((n) => ({ ...n, selected: true }) as SchematicNode),
    }));
    const count = st().nodes.length;
    const { nodes, edges } = build();
    const ids = nodes.map((n) => n.id).sort();
    st().importCsvData(nodes, edges);
    expect(st().nodes.filter((n) => n.selected).map((n) => n.id).sort()).toEqual(ids);
    expect([...st().focusNodeIds!].sort()).toEqual(ids);
    expect(st().activePage).toBe("schematic");
    st().undo();
    expect(st().nodes).toHaveLength(count);
  });

  it("an empty schematic gets the import where it always did", () => {
    useSchematicStore.setState({ focusNodeIds: null });
    const { nodes, edges } = build();
    const before = structuredClone(nodes);
    st().importCsvData(nodes, edges);
    const snap = (v: number) => Math.round(v / GRID_SIZE) * GRID_SIZE;
    for (const n of before) {
      expect(st().nodes.find((m) => m.id === n.id)!.position).toEqual({ x: snap(n.position.x), y: snap(n.position.y) });
    }
    expect(st().nodes.some((n) => n.selected)).toBe(false);
    expect(st().focusNodeIds).toBeNull();
  });
});
