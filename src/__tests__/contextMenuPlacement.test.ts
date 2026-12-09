/**
 * Context-menu and flyout placement (#446, #441).
 *
 * The connection menu used to measure ~1065px wide in a 1280px viewport because its rows
 * were inline-block and laid out side by side under shrink-to-fit sizing; with block rows
 * it measures as its longest row, and from there the placement maths below decides where
 * it lands. The flyout half is what positions the nested Connection ▸ Line Style ▸ panels
 * opened from a stub tag's menu.
 */
import { describe, expect, it } from "vitest";
import { placeContextMenu, placeSubmenu, VIEWPORT_MARGIN as M } from "../contextMenuPlacement";

const VW = 1280;
const VH = 800;
const MENU = { width: 200, height: 500 };

describe("placeContextMenu", () => {
  it("opens at the click point when it fits", () => {
    expect(placeContextMenu(237, 100, MENU, VW, VH)).toEqual({ x: 237, y: 100, maxHeight: undefined });
  });

  it("slides left to stay on screen near the right edge, keeping the margin", () => {
    const p = placeContextMenu(1200, 100, MENU, VW, VH);
    expect(p.x).toBe(VW - MENU.width - M);
    expect(p.x + MENU.width).toBeLessThanOrEqual(VW - M);
  });

  it("opens upward when the space below is too short but above is enough", () => {
    const p = placeContextMenu(237, 700, MENU, VW, VH);
    expect(p.y).toBe(700 - MENU.height);
    expect(p.maxHeight).toBeUndefined();
  });

  it("pins to the top and scrolls when it fits neither below nor above", () => {
    const p = placeContextMenu(237, 400, { width: 200, height: 900 }, VW, VH);
    expect(p).toEqual({ x: 237, y: M, maxHeight: VH - 2 * M });
  });

  it("pins to the left margin when wider than the viewport", () => {
    expect(placeContextMenu(300, 10, { width: 2000, height: 50 }, VW, VH).x).toBe(M);
  });
});

describe("placeSubmenu", () => {
  const trigger = { left: 400, right: 600, top: 300, bottom: 326 };

  it("opens to the right of its trigger, top-aligned", () => {
    expect(placeSubmenu(trigger, { width: 180, height: 120 }, VW, VH)).toEqual({ x: 600, y: 300, maxHeight: undefined, side: "right" });
  });

  it("flips to the trigger's left when the right side has no room", () => {
    const near = { left: 1000, right: 1200, top: 300, bottom: 326 };
    expect(placeSubmenu(near, { width: 180, height: 120 }, VW, VH)).toMatchObject({ x: 1000 - 180, side: "left" });
  });

  it("a nested flyout off a flipped flyout keeps flipping left (Connection ▸ Line Style ▸ near the right edge)", () => {
    // The Connection flyout flipped to sit left of the tag menu; its Line Style row
    // spans that flyout.
    const connectionFlyout = placeSubmenu({ left: 1000, right: 1200, top: 300, bottom: 326 }, { width: 220, height: 400 }, VW, VH);
    expect(connectionFlyout.side).toBe("left");
    const lineStyleRow = { left: connectionFlyout.x, right: connectionFlyout.x + 220, top: 600, bottom: 626 };
    // Right of the row there is room, but it would land back over the tag menu.
    expect(lineStyleRow.right + 180 + M).toBeLessThanOrEqual(VW);
    const lineStyle = placeSubmenu(lineStyleRow, { width: 180, height: 120 }, VW, VH, connectionFlyout.side);
    expect(lineStyle.x + 180).toBeLessThanOrEqual(lineStyleRow.left);
    expect(lineStyle.x).toBeGreaterThanOrEqual(M);
  });

  it("a left-preferring flyout still opens right when the left has no room", () => {
    const nearLeft = { left: 50, right: 250, top: 300, bottom: 326 };
    expect(placeSubmenu(nearLeft, { width: 180, height: 120 }, VW, VH, "left")).toMatchObject({ x: 250, side: "right" });
  });

  it("clamps into the viewport when neither side has room", () => {
    const wide = { left: 100, right: 1180, top: 300, bottom: 326 };
    expect(placeSubmenu(wide, { width: 180, height: 120 }, VW, VH).x).toBe(VW - 180 - M);
  });

  it("bottom-aligns with the trigger near the bottom edge", () => {
    const low = { left: 400, right: 600, top: 700, bottom: 726 };
    expect(placeSubmenu(low, { width: 180, height: 400 }, VW, VH)).toEqual({ x: 600, y: 726 - 400, maxHeight: undefined, side: "right" });
  });

  it("pins to the top and scrolls when taller than the room either way", () => {
    expect(placeSubmenu(trigger, { width: 180, height: 900 }, VW, VH)).toEqual({ x: 600, y: M, maxHeight: VH - 2 * M, side: "right" });
  });
});
