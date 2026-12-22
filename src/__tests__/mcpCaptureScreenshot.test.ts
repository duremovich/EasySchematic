/**
 * Handler-level tests for the capture_screenshot MCP tool. The actual rendering needs a
 * real browser (html-to-image + canvas), so these cover argument validation and the
 * "canvas not ready" path; rendering is verified end-to-end against the live app.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import fixture from "../testSchematic/schematic.json";
import type { ConnectionEdge, SchematicFile, SchematicNode } from "../types";

class MemStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  key() { return null; }
  get length() { return this.m.size; }
}

const captureFlowRegion = vi.fn();
vi.mock("../exportUtils", async (original) => ({
  ...(await original<typeof import("../exportUtils")>()),
  captureFlowRegion: (...a: unknown[]) => captureFlowRegion(...a),
}));

let useSchematicStore: typeof import("../store")["useSchematicStore"];
let handlers: typeof import("../mcpBridge")["handlers"];
let setFlowInstance: typeof import("../mcpBridge")["setFlowInstance"];

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  if (!globalThis.crypto?.randomUUID) {
    (globalThis as { crypto?: unknown }).crypto = {
      randomUUID: () => "test-" + Math.random().toString(36).slice(2),
    };
  }
  ({ useSchematicStore } = await import("../store"));
  ({ handlers, setFlowInstance } = await import("../mcpBridge"));
});

const file = fixture as unknown as SchematicFile;
const capture = (params: Record<string, unknown>) => handlers.capture_screenshot(params) as Promise<unknown>;

beforeEach(() => {
  useSchematicStore.setState({
    nodes: structuredClone(file.nodes) as SchematicNode[],
    edges: structuredClone(file.edges) as ConnectionEdge[],
    activePage: "schematic",
  });
});

describe("capture_screenshot", () => {
  it("rejects an unknown scope", async () => {
    await expect(capture({ scope: "page" })).rejects.toThrow(/scope must be/);
  });

  it("rejects maxSize outside the allowed range", async () => {
    await expect(capture({ maxSize: 10 })).rejects.toThrow(/maxSize must be between/);
    await expect(capture({ maxSize: 99999 })).rejects.toThrow(/maxSize must be between/);
    await expect(capture({ maxSize: "big" })).rejects.toThrow(/maxSize must be between/);
  });

  it("needs nodeIds for scope nodes", async () => {
    await expect(capture({ scope: "nodes" })).rejects.toThrow(/non-empty nodeIds/);
    await expect(capture({ scope: "nodes", nodeIds: [] })).rejects.toThrow(/non-empty nodeIds/);
  });

  it("names unknown node ids", async () => {
    const real = file.nodes[0].id;
    await expect(capture({ scope: "nodes", nodeIds: [real, "nope-1"] })).rejects.toThrow(/nope-1/);
  });

  it("reports a not-ready canvas instead of hanging (no React Flow instance outside the app)", async () => {
    await expect(capture({})).rejects.toThrow(/isn't ready/);
  });

  it("serialises captures: a failed one does not block the next", async () => {
    await expect(capture({ scope: "bad" })).rejects.toThrow();
    await expect(capture({ maxSize: 1 })).rejects.toThrow(/maxSize/);
  });

  it("restores the page the user was on", async () => {
    const pageId = "some-rack-page";
    useSchematicStore.setState({ activePage: pageId });
    await expect(capture({})).rejects.toThrow(/isn't ready/);
    expect(useSchematicStore.getState().activePage).toBe(pageId);
  }, 10000);
});

describe("capture_screenshot with a canvas", () => {
  const rack = { id: "rack-1", label: "R", type: "rack-elevation", racks: [], placements: [], accessories: [] };
  const other = { ...rack, id: "rack-2" };
  const shot = { blob: new Blob(["png"]), width: 100, height: 100, pixelRatio: 1 };
  let measured = true;

  beforeEach(() => {
    vi.useFakeTimers();
    measured = true;
    captureFlowRegion.mockReset().mockResolvedValue(shot);
    vi.stubGlobal("document", { querySelector: () => ({}) });
    vi.stubGlobal("FileReader", class {
      result = "data:image/png;base64,QUJD";
      onload?: () => void;
      readAsDataURL() { queueMicrotask(() => this.onload?.()); }
    });
    setFlowInstance({
      getNodes: () => [{ id: "a" }, { id: "b", hidden: true }],
      getInternalNode: (id: string) => ({ internals: { handleBounds: measured && id === "a" ? {} : undefined } }),
      getNodesBounds: () => ({ x: 0, y: 0, width: 100, height: 100 }),
    } as never);
    useSchematicStore.setState({ pages: [rack, other] as never, activePage: "rack-1", patchTracedEdgeId: "edge-1" });
  });
  afterEach(() => {
    setFlowInstance(null);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const page = () => useSchematicStore.getState().activePage;

  it("shows the schematic for the capture, then goes back", async () => {
    captureFlowRegion.mockImplementation(async () => { expect(page()).toBe("schematic"); return shot; });
    const r = capture({});
    await vi.advanceTimersByTimeAsync(500);
    expect(await r).toMatchObject({ image: { data: "QUJD" }, width: 100 });
    expect(page()).toBe("rack-1");
    expect(useSchematicStore.getState().patchTracedEdgeId).toBe("edge-1");
  });

  it("answers before the server's timeout when the capture is stuck, goes back, and frees the next one", async () => {
    captureFlowRegion.mockImplementationOnce(() => new Promise(() => {}));
    const stuck = capture({});
    const failed = expect(stuck).rejects.toThrow(/took too long/);
    await vi.advanceTimersByTimeAsync(55_000);
    await failed;
    expect(page()).toBe("rack-1");
    const next = capture({});
    await vi.advanceTimersByTimeAsync(500);
    expect(await next).toMatchObject({ width: 100 });
  });

  it("leaves the user on the page they moved to meanwhile", async () => {
    captureFlowRegion.mockImplementation(async () => { useSchematicStore.getState().setActivePage("rack-2"); return shot; });
    const r = expect(capture({})).rejects.toThrow(/switched to another page/);
    await vi.advanceTimersByTimeAsync(500);
    await r;
    expect(page()).toBe("rack-2");
  });

  it("says so, rather than returning a picture without connections, when the page never finishes loading", async () => {
    measured = false;
    const r = expect(capture({})).rejects.toThrow(/didn't finish loading/);
    await vi.advanceTimersByTimeAsync(7000);
    await r;
    expect(captureFlowRegion).not.toHaveBeenCalled();
    expect(page()).toBe("rack-1");
  });
});
