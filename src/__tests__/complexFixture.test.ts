import { describe, expect, it } from "vitest";
import { buildComplexSchematic } from "../testSchematic/complex";
import { migrateSchematic } from "../migrations";
import type { DeviceData, SchematicFile, TextStubData } from "../types";

/** Guards for `?fixture=complex`, the drawing for checking real-file features at size. */
describe("complex fixture", () => {
  const file = buildComplexSchematic();
  const portIds = (id: string) => (file.nodes.find((n) => n.id === id)?.data as DeviceData).ports.map((p) => p.id);

  it("has the things test passes keep needing", () => {
    expect(file.nodes.filter((n) => n.type === "device").length).toBeGreaterThanOrEqual(50);
    expect(file.edges.filter((e) => e.data?.manualWaypoints?.length)).toHaveLength(25);
    expect(Object.keys(file.bundles ?? {})).toHaveLength(5);
    expect(file.nodes.filter((n) => n.type === "text-stub").length).toBeGreaterThanOrEqual(10);
    const addressed = file.nodes.flatMap((n) => (n.type === "device" ? (n.data as DeviceData).ports : [])).filter((p) => p.networkConfig?.ip || p.networkConfig?.dhcp);
    expect(addressed.length).toBeGreaterThanOrEqual(50);
  });

  it("joins only ports that exist, one cable each", () => {
    const used = new Set<string>();
    for (const e of file.edges) {
      for (const [node, handle] of [[e.source, e.sourceHandle!], [e.target, e.targetHandle!]]) {
        const ids = portIds(node);
        expect(ids.includes(handle) || ids.includes(handle.replace(/-(in|out)$/, "")), `${e.id} ${handle}`).toBe(true);
        expect(used.has(`${node} ${handle}`), `${node} ${handle} used twice`).toBe(false);
        used.add(`${node} ${handle}`);
      }
    }
    for (const n of file.nodes) {
      if (n.type !== "text-stub") continue;
      const d = n.data as TextStubData;
      expect(portIds(d.anchorNodeId)).toContain(d.anchorPortId);
    }
  });

  it("is the same every time, and opening it moves no handle", () => {
    expect(buildComplexSchematic()).toEqual(file);
    const opened = migrateSchematic(structuredClone(file)) as SchematicFile;
    expect(opened.edges.map((e) => e.data?.manualWaypoints)).toEqual(file.edges.map((e) => e.data?.manualWaypoints));
  });
});
