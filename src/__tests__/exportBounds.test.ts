/** Image exports frame the cables and their labels, not only the devices (#491). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { measureCables, unionRects } from "../exportUtils";

afterEach(() => vi.unstubAllGlobals());

const devices = { x: 0, y: 0, width: 1000, height: 500 };

describe("unionRects", () => {
  it("leaves the size alone when everything sits inside the devices", () => {
    expect(unionRects(devices, [{ x: 10, y: 10, width: 980, height: 480 }])).toEqual(devices);
    expect(unionRects(devices, [])).toEqual(devices);
  });

  it("grows on each side a cable runs past", () => {
    expect(unionRects(devices, [
      { x: 100, y: -200, width: 50, height: 300 },
      { x: -60, y: 100, width: 70, height: 10 },
      { x: 900, y: 400, width: 300, height: 250 },
    ])).toEqual({ x: -60, y: -200, width: 1260, height: 850 });
  });
});

describe("measureCables", () => {
  it("reads paths in canvas units and labels back through the pan and zoom", () => {
    const path = (x: number, y: number, width: number, height: number) => ({ getBBox: () => ({ x, y, width, height }) });
    const label = { getBoundingClientRect: () => ({ left: 200, top: 50, width: 40, height: 10 }) };
    const viewport = {
      getBoundingClientRect: () => ({ left: 100, top: 100 }),
      querySelectorAll: (sel: string) =>
        sel === ".react-flow__edge-path" ? [path(5, -100, 200, 0), path(7, 7, 0, 0)] : [label],
    };
    vi.stubGlobal("getComputedStyle", (el: unknown) => (el === viewport ? { transform: "m" } : { strokeWidth: "4px" }));
    vi.stubGlobal("DOMMatrixReadOnly", class { a = 0.5; });

    expect(measureCables(viewport as unknown as HTMLElement)).toEqual([
      { x: 3, y: -102, width: 204, height: 4 }, // the unrouted zero-size path is skipped
      { x: 200, y: -100, width: 80, height: 20 },
    ]);
  });
});
