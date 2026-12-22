/**
 * Handler-level tests for the capture_screenshot MCP tool. The actual rendering needs a
 * real browser (html-to-image + canvas), so these cover argument validation and the
 * "canvas not ready" path; rendering is verified end-to-end against the live app.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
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

let useSchematicStore: typeof import("../store")["useSchematicStore"];
let handlers: typeof import("../mcpBridge")["handlers"];

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  if (!globalThis.crypto?.randomUUID) {
    (globalThis as { crypto?: unknown }).crypto = {
      randomUUID: () => "test-" + Math.random().toString(36).slice(2),
    };
  }
  ({ useSchematicStore } = await import("../store"));
  ({ handlers } = await import("../mcpBridge"));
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
