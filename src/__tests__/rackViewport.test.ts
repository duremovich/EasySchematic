import { describe, expect, it } from "vitest";
import { centerOn, fitViewport, unionRects, zoomAboutCenter, RACK_MAX_ZOOM, RACK_MIN_ZOOM } from "../rackViewport";

const size = { width: 800, height: 600 };

describe("rack viewport", () => {
  it("unions rack rects, and has no bounds without racks", () => {
    expect(unionRects([])).toBeNull();
    expect(unionRects([
      { x: 0, y: 50, width: 100, height: 100 },
      { x: 300, y: 0, width: 100, height: 100 },
    ])).toEqual({ x: 0, y: 0, width: 400, height: 150 });
  });

  it("keeps the middle of the view still while zooming", () => {
    const view = { x: 40, y: 40, zoom: 1 };
    const next = zoomAboutCenter(view, size, 2);
    expect((400 - next.x) / next.zoom).toBe((400 - view.x) / view.zoom);
    expect((300 - next.y) / next.zoom).toBe((300 - view.y) / view.zoom);
  });

  it("clamps zoom, without moving the view once at a limit", () => {
    const max = { x: 10, y: 20, zoom: RACK_MAX_ZOOM };
    expect(zoomAboutCenter(max, size, 1.2)).toEqual(max);
    expect(zoomAboutCenter({ x: 0, y: 0, zoom: RACK_MIN_ZOOM }, size, 0.5).zoom).toBe(RACK_MIN_ZOOM);
  });

  it("fits a wide row of racks and centers it", () => {
    const view = fitViewport({ x: 0, y: 0, width: 4000, height: 1000 }, size, 0);
    expect(view).toEqual({ x: 0, y: 200, zoom: 0.2 });
  });

  it("does not magnify a single small rack when fitting", () => {
    expect(fitViewport({ x: 0, y: 0, width: 100, height: 100 }, size).zoom).toBe(1);
  });

  it("centers a point at the current zoom", () => {
    expect(centerOn({ x: 0, y: 0, zoom: 2 }, size, { x: 100, y: 100 })).toEqual({ x: 200, y: 100, zoom: 2 });
  });
});
