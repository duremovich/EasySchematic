/**
 * captureFlowRegion's bookkeeping: it must finish in a tab that draws no frames, give up
 * when told to, and always put the page back. html-to-image itself needs a real browser,
 * so it is stood in for by the one thing that matters here: it waits for a frame.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toBlob = vi.fn();
vi.mock("html-to-image", () => ({ toBlob: (...a: unknown[]) => toBlob(...a), toSvg: vi.fn() }));
vi.mock("../freezeSvgColors", () => ({ freezeSvgColors: () => restored }));
vi.mock("../exportCapturePrep", () => ({ scrubXmlIllegalDom: () => restored, describeExportError: String }));
const addToast = vi.fn();
vi.mock("../store", () => ({ useSchematicStore: { getState: () => ({ addToast }) } }));

const restored = vi.fn();
const attributes = new Set<string>();
const nativeGet = () => "";
class Style { getPropertyValue = nativeGet; }
const noFrames = () => 1;
const cancelFrame = () => {};

const { captureFlowRegion: captureNow, exportImage } = await import("../exportUtils");
const { runExclusiveCapture, EXPORT_STALL_SECONDS } = await import("../captureGuards");
const captureFlowRegion = (...args: Parameters<typeof captureNow>) => runExclusiveCapture(() => captureNow(...args));
const bounds = { x: 0, y: 0, width: 100, height: 100 };
const opts = { pixelRatio: 1, format: "png" as const, backgroundColor: "#fff" };
const waitsForFrame = () =>
  new Promise((r) => requestAnimationFrame(() => r("blob")));

beforeEach(() => {
  vi.useFakeTimers();
  restored.mockClear();
  attributes.clear();
  toBlob.mockReset().mockImplementation(waitsForFrame);
  (Style.prototype as unknown as { getPropertyValue: unknown }).getPropertyValue = nativeGet;
  vi.stubGlobal("CSSStyleDeclaration", Style);
  vi.stubGlobal("requestAnimationFrame", noFrames);
  vi.stubGlobal("cancelAnimationFrame", cancelFrame);
  vi.stubGlobal("document", {
    visibilityState: "visible",
    querySelector: () => ({ querySelectorAll: () => [] }),
    documentElement: {
      setAttribute: (n: string) => attributes.add(n),
      removeAttribute: (n: string) => attributes.delete(n),
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function expectPageRestored() {
  expect(attributes.size).toBe(0);
  expect(restored).toHaveBeenCalledTimes(2);
  expect(requestAnimationFrame).toBe(noFrames);
  expect(cancelAnimationFrame).toBe(cancelFrame);
  expect(Style.prototype.getPropertyValue).toBe(nativeGet);
}

describe("captureFlowRegion", () => {
  it.each(["visible", "hidden"])("finishes without animation frames when asked to (tab %s)", async (visibilityState) => {
    (document as unknown as { visibilityState: string }).visibilityState = visibilityState;
    const shot = captureFlowRegion(bounds, { ...opts, worksHidden: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect((await shot).blob).toBe("blob");
    expectPageRestored();
  });

  it("gives up on abort, puts the page back, and lets the next capture run", async () => {
    toBlob.mockImplementationOnce(() => new Promise(() => {}));
    const abort = new AbortController();
    const stuck = captureFlowRegion(bounds, { ...opts, worksHidden: true, signal: abort.signal });
    const failed = expect(stuck).rejects.toThrow("too slow");
    await vi.advanceTimersByTimeAsync(1000);
    expect(attributes.size).toBe(1);
    abort.abort(new Error("too slow"));
    await failed;
    expectPageRestored();

    const next = captureFlowRegion(bounds, { ...opts, worksHidden: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect((await next).blob).toBe("blob");
  });

  it("runs one capture at a time, so neither strips the other's styling", async () => {
    const first = captureFlowRegion(bounds, { ...opts, worksHidden: true });
    const second = captureFlowRegion(bounds, { ...opts, worksHidden: true });
    let running = 0;
    let most = 0;
    toBlob.mockImplementation(async () => {
      most = Math.max(most, ++running);
      expect(attributes.size).toBe(1);
      await waitsForFrame();
      running--;
      return "blob";
    });
    await vi.advanceTimersByTimeAsync(5000);
    await Promise.all([first, second]);
    expect(most).toBe(1);
  });

  it("a normal export still waits for real frames and leaves them alone", async () => {
    const frames: FrameRequestCallback[] = [];
    const raf = (cb: FrameRequestCallback) => frames.push(cb);
    vi.stubGlobal("requestAnimationFrame", raf);
    const shot = captureFlowRegion(bounds, opts);
    await vi.advanceTimersByTimeAsync(5000);
    expect(toBlob).not.toHaveBeenCalled();
    expect(requestAnimationFrame).toBe(raf);
    for (let i = 0; i < 3; i++) {
      frames.shift()!(0);
      await vi.advanceTimersByTimeAsync(0);
    }
    expect((await shot).blob).toBe("blob");
  });

  it("a stuck export gives up, says so, and lets the next capture run", async () => {
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16));
    vi.spyOn(console, "error").mockImplementation(() => {});
    addToast.mockClear();
    toBlob.mockImplementationOnce(() => new Promise(() => {}));
    const rf = { getNodes: () => [{}], getNodesBounds: () => bounds } as unknown as Parameters<typeof exportImage>[0];
    const stuck = exportImage(rf);
    const next = captureFlowRegion(bounds, opts);

    // Time in a background tab doesn't count.
    const doc = document as unknown as { visibilityState: string };
    doc.visibilityState = "hidden";
    await vi.advanceTimersByTimeAsync(EXPORT_STALL_SECONDS * 5000);
    doc.visibilityState = "visible";
    await vi.advanceTimersByTimeAsync((EXPORT_STALL_SECONDS - 5) * 1000);
    expect(addToast).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10_000);
    await stuck;
    expect(addToast).toHaveBeenCalledWith(expect.stringContaining("PNG export failed"), "error");
    expect((await next).blob).toBe("blob");
    expect(attributes.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
