/**
 * Flyout level bookkeeping (#441). The cable colour swatch sits in the stub tag's
 * Connection flyout; its native picker takes the pointer out of the menu, so while it is
 * in use it holds every enclosing flyout open. MenuSubmenu skips its hover-out close
 * while its children's level is held.
 */
import { describe, expect, it } from "vitest";
import { SubmenuLevel } from "../submenuLevel";

describe("SubmenuLevel holds", () => {
  it("a hold inside a nested flyout holds every enclosing level, and releases them all", () => {
    const top = new SubmenuLevel();
    const connection = new SubmenuLevel(top); // children of Connection ▸
    const lineStyle = new SubmenuLevel(connection); // children of Line Style ▸
    lineStyle.holdOpen();
    expect([top.held, connection.held, lineStyle.held]).toEqual([true, true, true]);
    lineStyle.releaseHold();
    expect([top.held, connection.held, lineStyle.held]).toEqual([false, false, false]);
  });

  it("holds stack and a stray release never goes negative", () => {
    const top = new SubmenuLevel();
    const level = new SubmenuLevel(top);
    level.holdOpen();
    level.holdOpen();
    level.releaseHold();
    expect(level.held).toBe(true);
    level.releaseHold();
    level.releaseHold();
    expect(level.held).toBe(false);
    level.holdOpen();
    expect(level.held).toBe(true);
  });

  it("a hold doesn't reach sibling or child levels", () => {
    const top = new SubmenuLevel();
    const a = new SubmenuLevel(top);
    const b = new SubmenuLevel(top);
    const aChild = new SubmenuLevel(a);
    a.holdOpen();
    expect(b.held).toBe(false);
    expect(aChild.held).toBe(false);
  });

  it("opening a sibling flyout closes the open one; a released slot is free", () => {
    const level = new SubmenuLevel();
    let closed = 0;
    const one = { close: () => { closed++; } };
    const two = { close: () => {} };
    level.claim(one);
    expect(level.isFree(two)).toBe(false);
    level.claim(two);
    expect(closed).toBe(1);
    level.release(two);
    expect(level.isFree(one)).toBe(true);
  });
});
