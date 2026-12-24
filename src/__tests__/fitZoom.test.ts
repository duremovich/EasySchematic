import { describe, expect, it } from "vitest";
import { getViewportForBounds } from "@xyflow/react";
import { minZoomToFit } from "../fitZoom";
import type { SchematicNode } from "../types";

const box = (id: string, x: number, y: number, width: number, height: number, extra: object = {}) =>
  ({ id, type: "room", position: { x, y }, measured: { width, height }, data: { label: id }, ...extra }) as unknown as SchematicNode;

describe("minZoomToFit (#456)", () => {
  // Fit to view clamps to the minimum zoom, so the fit is complete only if the minimum is lower.
  const cases: [string, number, number, number, number][] = [
    ["wide content, both sidebars open", 4900, 1400, 1120, 832],
    ["wide content, narrow canvas", 4900, 1400, 580, 532],
    ["tall content", 900, 9000, 1380, 932],
    ["enormous content", 60000, 2000, 1120, 832],
  ];
  it.each(cases)("%s: the fit is not clamped", (_name, w, h, cw, ch) => {
    const min = minZoomToFit([box("a", 200, 100, w, h)], cw, ch);
    const vp = getViewportForBounds({ x: 200, y: 100, width: w, height: h }, cw, ch, min, 2, 0.1);
    expect(vp.zoom).toBeGreaterThan(min);
    expect(vp.x + 200 * vp.zoom).toBeGreaterThanOrEqual(0);
    expect(vp.x + (200 + w) * vp.zoom).toBeLessThanOrEqual(cw);
    expect(vp.y + 100 * vp.zoom).toBeGreaterThanOrEqual(0);
    expect(vp.y + (100 + h) * vp.zoom).toBeLessThanOrEqual(ch);
  });

  it("measures items in a room from where they really are", () => {
    const room = box("r", 5000, 5000, 400, 300);
    const child = box("c", 10, 10, 100, 50, { type: "note", parentId: "r" });
    expect(minZoomToFit([room, child], 1000, 800)).toBe(minZoomToFit([room], 1000, 800));
  });

  it("does not clamp before the canvas has a size", () => {
    expect(minZoomToFit([box("a", 0, 0, 5000, 500)], 0, 0)).toBe(0.01);
  });

  it("ignores hidden devices and copes with an empty schematic", () => {
    expect(minZoomToFit([], 1000, 800)).toBe(0.1);
    expect(minZoomToFit([box("a", 0, 0, 5000, 500, { hidden: true })], 1000, 800)).toBe(0.1);
  });
});
