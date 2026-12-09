/**
 * A connection from a device back to itself asks first (#380).
 *
 * Two freely-compatible ports on one ordinary device — the fixture Core Switch's Port 3
 * and Port 4 — used to connect silently into a self-loop. Loopbacks are sometimes
 * deliberate (test loops), so the canvas now asks "Connect <device> to itself?" instead
 * of refusing. Only the interactive release paths ask (connectOrExplain, and
 * reconnectOrConfirm for a re-routed end); onConnect itself never does, so the
 * assistant's tools and every other programmatic caller are never held by a prompt.
 *
 * The store reads editor preferences from localStorage at import time, so a minimal
 * in-memory localStorage is installed before the store is imported.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { Connection, Edge } from "@xyflow/react";
import fixture from "../testSchematic/schematic.json";
import type { DeviceData, SchematicFile } from "../types";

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

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  if (!globalThis.crypto?.randomUUID) {
    (globalThis as { crypto?: unknown }).crypto = {
      randomUUID: () => "test-" + Math.random().toString(36).slice(2),
    };
  }
  ({ useSchematicStore } = await import("../store"));
});

const SWITCH = "device-9"; // Core Switch 48-Port: sw-port-3/-4 free, sw-port-1 → probe (edge-4)
const DECK = "device-17"; // Playback Deck: deck-trs-out-r (TRS) free, deck-xlr-in-1 (XLR) free
const PP02 = "device-26"; // PP-02, unwired

const LOOP: Connection = { source: SWITCH, sourceHandle: "sw-port-3-out", target: SWITCH, targetHandle: "sw-port-4-out" };

const st = () => useSchematicStore.getState();
const loopEdges = () => st().edges.filter((e) => e.source === e.target);

beforeEach(() => {
  st().importFromJSON(structuredClone(fixture) as unknown as SchematicFile);
  useSchematicStore.setState({ toasts: [], pendingIncompatibleConnection: null, pendingSelfConnection: null, customTemplates: [] });
});

describe("drawing a connection from a device to itself (#380)", () => {
  it("passes the connection rules — the loop is valid, so the canvas asks rather than refuses", () => {
    expect(st().explainConnectionRefusal(LOOP)).toBeNull();
    expect(st().needsSelfConnectionConfirm(LOOP)).toBe(true);
  });

  it("asks first and connects nothing until confirmed", () => {
    const edgesBefore = st().edges;
    st().connectOrExplain(LOOP);
    expect(st().pendingSelfConnection).toEqual({ connection: LOOP });
    expect(st().edges).toBe(edgesBefore);
    expect(st().toasts).toEqual([]);
  });

  it("Connect makes the loop as one undo step", () => {
    const undoBefore = st().undoSize;
    st().connectOrExplain(LOOP);
    st().confirmSelfConnection();
    expect(st().pendingSelfConnection).toBeNull();
    expect(loopEdges().map((e) => [e.sourceHandle, e.targetHandle])).toEqual([["sw-port-3-out", "sw-port-4-out"]]);
    expect(st().undoSize).toBe(undoBefore + 1);
    st().undo();
    expect(loopEdges()).toEqual([]);
  });

  it("Cancel leaves the schematic and the undo history untouched", () => {
    const edgesBefore = st().edges;
    const undoBefore = st().undoSize;
    st().connectOrExplain(LOOP);
    st().dismissSelfConnection();
    expect(st().pendingSelfConnection).toBeNull();
    expect(st().edges).toBe(edgesBefore);
    expect(st().undoSize).toBe(undoBefore);
  });

  it("a loop that also needs an adapter asks first, then runs the adapter flow", () => {
    const loop: Connection = { source: DECK, sourceHandle: "deck-trs-out-r", target: DECK, targetHandle: "deck-xlr-in-1" };
    st().connectOrExplain(loop);
    expect(st().pendingSelfConnection).not.toBeNull();
    expect(st().pendingIncompatibleConnection).toBeNull();
    const nodesBefore = st().nodes.length;
    st().confirmSelfConnection();
    // TRS → XLR on one device: the bundled TRS → XLR adapter auto-inserts, or the picker opens.
    const adapted = st().nodes.length === nodesBefore + 1 || st().pendingIncompatibleConnection !== null;
    expect(adapted).toBe(true);
  });

  it("never asks about a patch panel's own front-to-front patch cable", () => {
    // Same connector both ends, so it connects outright.
    const patch: Connection = { source: PP02, sourceHandle: "pp2-3-front", target: PP02, targetHandle: "pp2-3-front" };
    expect(st().needsSelfConnectionConfirm(patch)).toBe(false);
    const between: Connection = { source: "device-8", sourceHandle: "pp-6-front", target: "device-8", targetHandle: "pp-7-front" };
    expect(st().needsSelfConnectionConfirm(between)).toBe(false);
  });

  it("does not ask about a connection the rules refuse anyway", () => {
    const twoInputs: Connection = { source: DECK, sourceHandle: "deck-power", target: DECK, targetHandle: "deck-xlr-in-1" };
    expect(st().needsSelfConnectionConfirm(twoInputs)).toBe(false);
  });

  it("onConnect — the programmatic path the assistant's tools use — makes the loop without asking", () => {
    st().onConnect(LOOP);
    expect(st().pendingSelfConnection).toBeNull();
    expect(loopEdges()).toHaveLength(1);
  });
});

describe("re-routing a connection's end onto its own device (#380)", () => {
  const edge4 = () => st().edges.find((e) => e.id === "edge-4")! as Edge;

  it("asks before turning a connection into a loop, and Connect re-routes it", () => {
    const old = edge4();
    const to: Connection = { source: SWITCH, sourceHandle: "sw-port-1-out", target: SWITCH, targetHandle: "sw-port-4-in" };
    expect(st().reconnectOrConfirm(old, to)).toBe("pending");
    expect(edge4().target).toBe("device-20");
    st().confirmSelfConnection();
    expect(edge4()).toMatchObject({ source: SWITCH, target: SWITCH, targetHandle: "sw-port-4-in" });
  });

  it("Cancel keeps the connection where it was", () => {
    const old = edge4();
    st().reconnectOrConfirm(old, { source: SWITCH, sourceHandle: "sw-port-1-out", target: SWITCH, targetHandle: "sw-port-4-in" });
    st().dismissSelfConnection();
    expect(edge4()).toMatchObject({ target: "device-20", targetHandle: "probe-lan-in" });
  });

  it("re-routes an ordinary end without asking", () => {
    const old = edge4();
    const to: Connection = { source: SWITCH, sourceHandle: "sw-port-3-out", target: "device-20", targetHandle: "probe-lan-in" };
    expect(st().reconnectOrConfirm(old, to)).toBe("reconnected");
    expect(st().pendingSelfConnection).toBeNull();
  });

  it("moving one end of a loop the user already accepted doesn't ask again", () => {
    st().onConnect(LOOP);
    const loop = loopEdges()[0] as Edge;
    const to: Connection = { source: SWITCH, sourceHandle: "sw-port-2-out", target: SWITCH, targetHandle: "sw-port-4-out" };
    // sw-port-2 is wired to PP-01, so free it first.
    useSchematicStore.setState({ edges: st().edges.filter((e) => e.id !== "edge-5") });
    expect(st().reconnectOrConfirm(loop, to)).toBe("reconnected");
    expect(st().pendingSelfConnection).toBeNull();
  });
});

it("the prompt names the device", () => {
  st().connectOrExplain(LOOP);
  const id = st().pendingSelfConnection!.connection.source;
  expect((st().nodes.find((n) => n.id === id)!.data as DeviceData).label).toBe("Core Switch 48-Port");
});
