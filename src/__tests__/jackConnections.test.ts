/**
 * Connecting to pass-through jacks (#462, #468) and click-to-connect onto a device's body
 * (#467): one occupancy rule for every jack face, each jack judged by the connector on the
 * face being connected to, and one connection per click.
 *
 * Driven through the store over the seeded fixture (#307). The store reads editor
 * preferences from localStorage at import time, so a minimal in-memory localStorage is
 * installed before the store is imported.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import type { Connection } from "@xyflow/react";
import fixture from "../testSchematic/schematic.json";
import type { ConnectionEdge, DeviceData, DeviceNode, DeviceTemplate, Port, SchematicFile } from "../types";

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
let setReconnectingEdgeId: typeof import("../store")["setReconnectingEdgeId"];

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  if (!globalThis.crypto?.randomUUID) {
    (globalThis as { crypto?: unknown }).crypto = {
      randomUUID: () => "test-" + Math.random().toString(36).slice(2),
    };
  }
  ({ useSchematicStore, setReconnectingEdgeId } = await import("../store"));
});

const PP01 = "device-8"; // PP-01: pp-2 is etherCON rear / RJ45 front, pp-6 and pp-7 are TRS
const PP02 = "device-26"; // PP-02, unwired: pp2-1 Cat6, pp2-2 BNC, pp2-3 XLR-3
const COMBO = "device-16"; // Combo Jack Box: combo-xlr-out (XLR-3 analog out)
const DECK = "device-17"; // Playback Deck: deck-xlr-in-1 (XLR-3 analog in)
const SWITCH = "device-9"; // Core Switch: sw-port-3/-4 free, RJ45

const st = () => useSchematicStore.getState();
const conn = (source: string, sourceHandle: string, target: string, targetHandle: string): Connection =>
  ({ source, sourceHandle, target, targetHandle });
const cable = (id: string, c: Connection, data: object = {}) =>
  ({ id, ...c, data: { signalType: "analog-audio", ...data } }) as ConnectionEdge;
const addEdges = (...edges: ConnectionEdge[]) => useSchematicStore.setState({ edges: [...st().edges, ...edges] });
const adapters = () => st().nodes.filter((n) => n.type === "device" && (n.data as DeviceData).deviceType === "adapter");
const editPort = (nodeId: string, portId: string, patch: Partial<Port>) =>
  useSchematicStore.setState({
    nodes: st().nodes.map((n) => n.id !== nodeId ? n : {
      ...n, data: { ...n.data, ports: (n as DeviceNode).data.ports.map((p) => (p.id === portId ? { ...p, ...patch } : p)) },
    } as DeviceNode),
  });
/** Strip PP-01's wiring so any of its jacks is free. */
const unwirePP01 = () => useSchematicStore.setState({ edges: st().edges.filter((e) => e.source !== PP01 && e.target !== PP01) });

beforeEach(() => {
  st().importFromJSON(structuredClone(fixture) as unknown as SchematicFile);
  useSchematicStore.setState({ customTemplates: [], toasts: [], pendingIncompatibleConnection: null, pendingSelfConnection: null, pendingPortEditConflicts: null });
});
afterEach(() => setReconnectingEdgeId(null));

function expectOccupied(c: Connection) {
  const before = st().edges;
  expect(st().explainConnectionRefusal(c)?.code).toBe("occupied");
  st().connectOrExplain(c);
  expect(st().edges).toBe(before);
  expect(st().pendingIncompatibleConnection).toBeNull();
  expect(st().toasts.map((t) => t.message)).toEqual([expect.stringContaining("already has a connection")]);
}

describe("a jack face that already has a cable refuses a second one, connectors matching (#462)", () => {
  const PATCH = conn(PP02, "pp2-3-front", DECK, "deck-xlr-in-1");

  it("patched out of, then connected into", () => {
    addEdges(cable("e-a", PATCH));
    expectOccupied(conn(COMBO, "combo-xlr-out", PP02, "pp2-3-front"));
  });

  it("connected into, then patched out of", () => {
    addEdges(cable("e-a", conn(COMBO, "combo-xlr-out", PP02, "pp2-3-front")));
    expectOccupied(PATCH);
  });

  it("jack to jack, whichever end is taken", () => {
    unwirePP01();
    addEdges(cable("e-a", conn(PP01, "pp-6-front", PP02, "pp2-3-rear")));
    expectOccupied(conn(PP01, "pp-7-front", PP01, "pp-6-front"));
  });

  it("a jack patched through in the Patch Bay", () => {
    const edge = st().edges.find((e) => e.data && !e.data.patchHops && !e.data.linkedConnectionId)!;
    expect(st().addEdgePatchHop(edge.id, { panelNodeId: PP02, portId: "pp2-3" })).toBe(true);
    for (const face of ["rear", "front"]) {
      const c = conn(COMBO, "combo-xlr-out", PP02, `pp2-3-${face}`);
      expect(st().explainConnectionRefusal(c)).toEqual({
        code: "occupied",
        message: '"3 — XLR-3" on PP-02 is in use: a connection is patched through it in the Patch Bay. Unpatch it there first.',
      });
    }
  });

  it("an occupied network jack never opens the adapter dialog for another network signal", () => {
    editPort(PP02, "pp2-1", { inheritsSignal: undefined, signalType: "dante" });
    addEdges(cable("e-a", conn(SWITCH, "sw-port-4-out", PP02, "pp2-1-rear"), { signalType: "ethernet" }));
    expectOccupied(conn(SWITCH, "sw-port-3-out", PP02, "pp2-1-rear"));
  });

  it("the jack's other face stays free", () => {
    addEdges(cable("e-a", PATCH));
    expect(st().isValidConnection(conn(COMBO, "combo-xlr-out", PP02, "pp2-3-rear"))).toBe(true);
  });

  it("a multi-connect jack still takes more than one", () => {
    editPort(PP02, "pp2-3", { multiConnect: true });
    addEdges(cable("e-a", PATCH));
    expect(st().isValidConnection(conn(COMBO, "combo-xlr-out", PP02, "pp2-3-front"))).toBe(true);
  });

  it("re-routing a connection's other end leaves it on its own jack", () => {
    addEdges(cable("e-a", conn(COMBO, "combo-xlr-out", PP02, "pp2-3-front")));
    setReconnectingEdgeId("e-a");
    expect(st().isValidConnection(PATCH)).toBe(true);
    expect(st().isValidConnection(conn(COMBO, "combo-xlr-out", PP02, "pp2-3-front"))).toBe(true);
  });
});

describe("a jack is judged by the connector on the face being connected to (#468)", () => {
  /** What drawing `c` led to, on a panel with nothing else wired. */
  const outcome = (c: Connection) => {
    const before = st().edges;
    st().connectOrExplain(c);
    return st().pendingIncompatibleConnection ? "dialog"
      : adapters().some((a) => st().edges.some((e) => !before.includes(e) && e.source === a.id)) ? "adapter"
      : st().edges !== before ? "connected" : "refused";
  };
  beforeEach(unwirePP01);

  it("XLR output into a TRS jack takes the adapter flow, from either end, on both faces", () => {
    for (const face of ["rear", "front"]) {
      for (const drag of ["output", "jack"]) {
        st().importFromJSON(structuredClone(fixture) as unknown as SchematicFile);
        unwirePP01();
        const c = drag === "output"
          ? conn(COMBO, "combo-xlr-out", PP01, `pp-6-${face}`)
          : conn(PP01, `pp-6-${face}`, COMBO, "combo-xlr-out");
        expect(st().isValidConnection(c)).toBe(true);
        const before = st().edges;
        expect(outcome(c), `${drag} ${face}`).toBe("adapter");
        const legs = st().edges.filter((e) => !before.includes(e));
        expect(legs.map((e) => [e.source, e.target])).toEqual([[COMBO, legs[0].target], [legs[0].target, PP01]]);
        expect(legs[1].targetHandle).toBe(`pp-6-${face}`);
        expect(legs.every((e) => e.data?.signalType === "analog-audio" && !e.data.connectorMismatch)).toBe(true);
      }
    }
  });

  it("uses the rear connector for the rear face and the front one for the front", () => {
    // XLR rear, RJ45 front; the port's own connector is the front one.
    editPort(PP01, "pp-2", { rearConnectorType: "xlr-3" });
    expect(outcome(conn(COMBO, "combo-xlr-out", PP01, "pp-2-rear"))).toBe("connected");
    expect(st().edges.at(-1)!.data?.connectorMismatch).toBeUndefined();
    expect(outcome(conn(SWITCH, "sw-port-3-out", PP02, "pp2-1-front"))).toBe("connected");
  });

  it("falls back to the port's connector when a side has none set", () => {
    editPort(PP01, "pp-6", { rearConnectorType: undefined });
    expect(outcome(conn(COMBO, "combo-xlr-out", PP01, "pp-6-rear"))).toBe("adapter");
  });

  it("an existing XLR → TRS jack connection stays as it is on load, on a move and when re-routed", () => {
    const old = cable("e-old", conn(COMBO, "combo-xlr-out", PP01, "pp-6-rear"));
    addEdges(old);
    st().importFromJSON(structuredClone(st().exportToJSON()));
    st().moveDevice(COMBO, { x: 32, y: 32 });
    const now = st().edges.find((e) => e.id === "e-old")!;
    expect(now).toMatchObject({ source: COMBO, target: PP01, targetHandle: "pp-6-rear" });
    expect(now.data?.connectorMismatch).toBeUndefined();
    expect(st().pendingPortEditConflicts).toBeNull();
    expect(st().pendingIncompatibleConnection).toBeNull();
    expect(adapters().some((a) => st().edges.some((e) => e.source === a.id && e.target === PP01))).toBe(false);
  });

  it("a device input passed as the source into a jack is turned round, so it can be drawn", () => {
    st().onConnect(conn(DECK, "deck-xlr-in-1", PP02, "pp2-3-front"));
    expect(st().edges.at(-1)).toMatchObject({ source: PP02, sourceHandle: "pp2-3-front", target: DECK, targetHandle: "deck-xlr-in-1" });

    st().undo();
    st().onConnect(conn(DECK, "deck-xlr-in-1", PP02, "pp2-2-front"));
    expect(st().pendingIncompatibleConnection).toMatchObject({
      connection: { source: PP02, target: DECK },
      sourcePort: { connectorType: "bnc" },
      targetPort: { connectorType: "xlr-3" },
    });
  });
});

describe("a drag that ends on its own device says something (#468)", () => {
  // The fixture feeds the amp's input; free it so only the signal mismatch is left.
  beforeEach(() => useSchematicStore.setState({ edges: st().edges.filter((e) => e.targetHandle !== "amp-xlr-in-1") }));
  const amp = () => st().nodes.find((n) => n.type === "device" && (n as DeviceNode).data.ports.some((p) => p.id === "amp-spk-out-1"))!.id;

  it("a signal mismatch asks about the self-connection before the adapter dialog", () => {
    const c = conn(amp(), "amp-spk-out-1", amp(), "amp-xlr-in-1");
    const before = st().edges;
    st().connectOrExplain(c);
    expect(st().pendingSelfConnection).toEqual({ connection: c });
    expect(st().pendingIncompatibleConnection).toBeNull();
    expect(st().edges).toBe(before);
    st().confirmSelfConnection();
    expect(st().pendingSelfConnection).toBeNull();
    expect(st().pendingIncompatibleConnection !== null || st().edges !== before).toBe(true);
  });

  it("an occupied input is refused outright: no prompt, no adapter dialog", () => {
    addEdges(cable("e-in", conn("device-15", "foh-xlr-out-9", amp(), "amp-xlr-in-1")));
    expectOccupied(conn(amp(), "amp-spk-out-2", amp(), "amp-xlr-in-1"));
    expect(st().pendingSelfConnection).toBeNull();
  });

  it("two of a device's inputs are refused with the reason, no prompt", () => {
    st().connectOrExplain(conn(DECK, "deck-power", DECK, "deck-xlr-in-1"));
    expect(st().pendingSelfConnection).toBeNull();
    expect(st().toasts.map((t) => t.message)).toEqual([expect.stringContaining("Both ports are inputs")]);
  });

  it("a re-route onto its own device is explained, never prompted, and keeps its cable", () => {
    addEdges(cable("e-run", conn(amp(), "amp-spk-out-1", DECK, "deck-xlr-in-1")));
    setReconnectingEdgeId("e-run");
    const before = st().edges;
    st().connectOrExplain(conn(amp(), "amp-spk-out-1", amp(), "amp-xlr-in-1"), { rerouting: true });
    expect(st().pendingSelfConnection).toBeNull();
    expect(st().pendingIncompatibleConnection).toBeNull();
    expect(st().edges).toBe(before);
    expect(st().toasts.map((t) => t.message)).toEqual([expect.stringMatching(/^Can't re-route to that port\. Signal mismatch/)]);
  });
});

describe("click-to-connect onto a device's body makes one connection (#467)", () => {
  const balun = {
    id: "test-balun", label: "Balun", deviceType: "adapter",
    ports: [
      { id: "a-in", label: "XLR In", signalType: "analog-audio", direction: "input", connectorType: "xlr-3" },
      { id: "a-out", label: "RJ45 Out", signalType: "analog-audio", direction: "output", connectorType: "rj45" },
    ],
  } as DeviceTemplate;
  const toPanel = (...jacks: string[]) => jacks.map((j) => conn(COMBO, "combo-xlr-out", PP02, j));

  it("stops at the first adapter it inserts, from a multi-connect port", () => {
    useSchematicStore.setState({ customTemplates: [balun] });
    editPort(COMBO, "combo-xlr-out", { multiConnect: true });
    const [edges, undo, count] = [st().edges.length, st().undoSize, adapters().length];
    st().connectToFirstPort(PP02, toPanel("pp2-1-rear", "pp2-1-front", "pp2-2-rear"));
    expect(adapters()).toHaveLength(count + 1);
    expect(st().edges).toHaveLength(edges + 2);
    expect(st().undoSize).toBe(undo + 1);
    expect(st().pendingIncompatibleConnection).toBeNull();
    expect(st().toasts).toEqual([]);
  });

  it("still prefers a port that fits over an earlier one needing an adapter", () => {
    st().connectToFirstPort(PP02, toPanel("pp2-1-rear", "pp2-3-rear"));
    expect(st().edges.at(-1)).toMatchObject({ source: COMBO, target: PP02, targetHandle: "pp2-3-rear" });
    expect(st().pendingIncompatibleConnection).toBeNull();
  });

  it("says so when nothing on the device takes it", () => {
    st().connectToFirstPort(SWITCH, []);
    expect(st().toasts.map((t) => t.message)).toEqual([expect.stringContaining("No free port on Core Switch")]);
  });
});

/** Before #462 a jack face could be cabled twice (patched out of, then connected into), or
 *  cabled and patched in the Patch Bay. Files like that must lose nothing. */
describe("a jack an old file already uses twice", () => {
  const FREE_OUT = conn("device-21", "device-21-2", "", ""); // BMD's analog output
  const reroute = (id: string, c: Connection) => {
    setReconnectingEdgeId(id);
    const ok = st().isValidConnection(c);
    setReconnectingEdgeId(null);
    return ok;
  };
  const endsOf = (e: ConnectionEdge) => conn(e.source, e.sourceHandle!, e.target, e.targetHandle!);

  describe.each(["front", "rear"])("%s face", (face) => {
    const jack = `pp2-3-${face}`;
    const doubled = () => addEdges(
      cable("old-a", conn(PP02, jack, DECK, "deck-xlr-in-1")),
      cable("old-b", conn(COMBO, "combo-xlr-out", PP02, jack)),
    );
    const patched = () => {
      addEdges(cable("old-b", conn(COMBO, "combo-xlr-out", PP02, jack)));
      useSchematicStore.setState({
        edges: st().edges.map((e) => e.id === "edge-1" ? { ...e, data: { ...e.data!, patchHops: [{ panelNodeId: PP02, portId: "pp2-3" }] } } : e),
      });
    };

    for (const [state, setup] of [["cabled twice", doubled], ["cabled and patched", patched]] as const) {
      it(`${state}: either end can be put back or re-routed`, () => {
        setup();
        expect(reroute("old-b", conn(COMBO, "combo-xlr-out", PP02, jack))).toBe(true);
        expect(reroute("old-b", conn(FREE_OUT.source, FREE_OUT.sourceHandle!, PP02, jack))).toBe(true);
        // A cable arriving there from elsewhere is still refused.
        expect(st().explainConnectionRefusal(conn(FREE_OUT.source, FREE_OUT.sourceHandle!, PP02, jack))?.code).toBe("occupied");
      });

      it(`${state}: a stubbed cable's legs too`, () => {
        setup();
        st().convertEdgeToStubs("old-b");
        const legs = st().edges.filter((e) => e.data?.linkedConnectionId && (e.source === COMBO || e.target === PP02));
        expect(legs).toHaveLength(2);
        for (const l of legs) expect(reroute(l.id, endsOf(l))).toBe(true);
        const srcLeg = legs.find((l) => l.source === COMBO)!;
        expect(reroute(srcLeg.id, { ...endsOf(srcLeg), source: FREE_OUT.source, sourceHandle: FREE_OUT.sourceHandle })).toBe(true);
      });

      it(`${state}: a bundled cable keeps its bundle when re-routed`, () => {
        setup();
        st().createBundle(["old-b", "edge-1"]);
        const bundleId = st().edges.find((e) => e.id === "old-b")!.data!.bundleId;
        expect(bundleId).toBeDefined();
        const to = conn(FREE_OUT.source, FREE_OUT.sourceHandle!, PP02, jack);
        expect(reroute("old-b", to)).toBe(true);
        expect(st().reconnectConnectionEnd(st().edges.find((e) => e.id === "old-b")!, to)).toBe("reconnected");
        expect(st().edges.find((e) => e.id === "old-b")).toMatchObject({ source: FREE_OUT.source, data: { bundleId } });
      });

      it(`${state}: port edits list none of it, on the jack, at the far device, or on redo`, () => {
        setup();
        const edit = (nodeId: string, portId: string, patch: Partial<Port>) => {
          const n = st().nodes.find((x) => x.id === nodeId) as DeviceNode;
          st().updateDevice(nodeId, { ...n.data, ports: n.data.ports.map((p) => (p.id === portId ? { ...p, ...patch } : p)) });
        };
        edit(PP02, "pp2-3", { inheritsSignal: false, signalType: "analog-audio" });
        expect(st().pendingPortEditConflicts).toBeNull();
        edit(COMBO, "combo-xlr-out", { multiConnect: true });
        edit(DECK, "deck-xlr-in-1", { multiConnect: true });
        expect(st().pendingPortEditConflicts).toBeNull();
        st().undo(); st().undo(); st().undo();
        st().redo(); st().redo(); st().redo();
        expect(st().pendingPortEditConflicts).toBeNull();
      });

      it(`${state}: a template sync lists none of it`, () => {
        setup();
        const panel = (st().nodes.find((n) => n.id === PP02) as DeviceNode).data;
        const template = {
          id: "t-pp", label: "PP", deviceType: "patch-panel",
          ports: panel.ports.map((p) => ({ ...p, id: `t-${p.id}` })),
        } as DeviceTemplate;
        useSchematicStore.setState({
          nodes: st().nodes.map((n) => n.id !== PP02 ? n : {
            ...n, data: { ...n.data, templateId: "t-pp", ports: panel.ports.map((p) => ({ ...p, templatePortId: `t-${p.id}` })) },
          } as DeviceNode),
        });
        const next = { ...template, ports: template.ports.map((p) => ({ ...p, inheritsSignal: false, signalType: "analog-audio" as const })) };
        st().propagateTemplateToInstances("t-pp", next, undefined, template);
        expect((st().nodes.find((n) => n.id === PP02) as DeviceNode).data.ports.find((p) => p.id === "pp2-3")!.signalType).toBe("analog-audio");
        expect((st().pendingPortEditConflicts ?? []).filter((c) => c.edgeId.startsWith("old-"))).toEqual([]);
      });
    }

    it("what the edit itself breaks is still listed", () => {
      doubled();
      const n = () => st().nodes.find((x) => x.id === PP02) as DeviceNode;
      const save = (patch: Partial<Port>) =>
        st().updateDevice(PP02, { ...n().data, ports: n().data.ports.map((p) => (p.id === "pp2-3" ? { ...p, ...patch } : p)) });
      save({ connectorType: "bnc", rearConnectorType: "bnc", frontConnectorType: "bnc" });
      expect(st().pendingPortEditConflicts?.map((c) => [c.edgeId, c.reason])).toEqual([["old-a", "connector-mismatch"], ["old-b", "connector-mismatch"]]);
      st().undo();
      useSchematicStore.setState({ pendingPortEditConflicts: null });
      save({ multiConnect: true });
      expect(st().pendingPortEditConflicts).toBeNull();
      save({ multiConnect: undefined });
      expect(st().pendingPortEditConflicts?.map((c) => c.edgeId)).toEqual(["old-a", "old-b"]);
    });
  });

  it("an existing XLR to TRS jack connection isn't listed by an unrelated edit of the jack", () => {
    unwirePP01();
    addEdges(cable("e-old", conn(COMBO, "combo-xlr-out", PP01, "pp-6-rear")));
    const n = st().nodes.find((x) => x.id === PP01) as DeviceNode;
    st().updateDevice(PP01, { ...n.data, ports: n.data.ports.map((p) => (p.id === "pp-6" ? { ...p, multiConnect: true } : p)) });
    expect(st().pendingPortEditConflicts).toBeNull();
  });

  it("putting an end back where it was changes nothing and costs no undo step", () => {
    // Even a mismatch the user connected anyway.
    const c = conn(COMBO, "combo-xlr-out", PP02, "pp2-1-front");
    addEdges(cable("e-any", c, { connectorMismatch: true, allowIncompatible: true }));
    expect(reroute("e-any", c)).toBe(true);
    const [edges, undo] = [st().edges, st().undoSize];
    expect(st().reconnectConnectionEnd(edges.find((e) => e.id === "e-any")!, c)).toBe("none");
    expect(st().edges).toBe(edges);
    expect(st().undoSize).toBe(undo);
  });
});

describe("a signal mismatch and an occupied port", () => {
  const lan = () => (st().nodes.find((n) => n.type === "device" && (n.data as DeviceData).label === "Designer Laptop") as DeviceNode);
  const lanPort = () => lan().data.ports.find((p) => p.signalType === "ethernet")!;
  const lanHandle = () => st().edges.flatMap((e) => e.source === lan().id ? [e.sourceHandle!] : e.target === lan().id ? [e.targetHandle!] : []).find((h) => h.startsWith(lanPort().id))!;
  const TO_LAN = () => conn(COMBO, "combo-xlr-out", lan().id, lanHandle());

  it("is refused as occupied, with no adapter dialog", () => {
    expectOccupied(TO_LAN());
  });

  it("still opens the adapter flow on a Multi-connect port", () => {
    editPort(lan().id, lanPort().id, { multiConnect: true });
    st().connectOrExplain(TO_LAN());
    expect(st().toasts).toEqual([]);
    expect(st().pendingIncompatibleConnection?.reason).toBe("signal-mismatch");
  });

  it("a re-route onto it is refused and keeps its cable", () => {
    addEdges(cable("e-run", conn(COMBO, "combo-xlr-out", DECK, "deck-xlr-in-1")));
    setReconnectingEdgeId("e-run");
    const before = st().edges;
    st().connectOrExplain(TO_LAN(), { rerouting: true });
    expect(st().pendingIncompatibleConnection).toBeNull();
    expect(st().edges).toBe(before);
    expect(st().toasts.map((t) => t.message)).toEqual([expect.stringMatching(/^Can't re-route to that port\..*already has a connection/)]);
  });

  describe("a re-route onto a FREE port with another signal keeps its cable until something replaces it", () => {
    const start = () => {
      useSchematicStore.setState({ edges: st().edges.filter((e) => e.source !== lan().id && e.target !== lan().id) });
      addEdges(cable("e-run", conn(COMBO, "combo-xlr-out", DECK, "deck-xlr-in-1")));
      st().createBundle(["e-run", "edge-1"]);
      setReconnectingEdgeId("e-run");
      const p = lanPort();
      st().connectOrExplain(conn(COMBO, "combo-xlr-out", lan().id, p.direction === "bidirectional" ? `${p.id}-in` : p.id), { rerouting: true });
      setReconnectingEdgeId(null);
      expect(st().pendingIncompatibleConnection?.replaceEdgeId).toBe("e-run");
      expect(st().edges.some((e) => e.id === "e-run")).toBe(true);
    };

    it("Cancel leaves the cable and its bundle", () => {
      start();
      st().dismissIncompatibleDialog();
      expect(st().edges.find((e) => e.id === "e-run")).toMatchObject({ target: DECK, data: { bundleId: expect.any(String) } });
    });

    it("Connect Anyway replaces it in one undo step and dissolves a bundle left with one member", () => {
      start();
      const undo = st().undoSize;
      st().forceIncompatibleConnection();
      expect(st().edges.filter((e) => e.source === COMBO && e.sourceHandle === "combo-xlr-out")).toHaveLength(1);
      expect(st().edges.some((e) => e.data?.bundleId)).toBe(false);
      expect(st().nodes.some((n) => n.type === "bundle-junction")).toBe(false);
      expect(st().undoSize).toBe(undo + 1);
      st().undo();
      expect(st().edges.find((e) => e.id === "e-run")).toMatchObject({ target: DECK, data: { bundleId: expect.any(String) } });
    });
  });
});

describe("dragging a stub's tag onto a port never leaves half a stub", () => {
  const legs = () => st().edges.filter((e) => e.data?.linkedConnectionId);
  const tags = () => st().nodes.filter((n) => n.type === "stub-label");

  // edge-4: Core Switch Port 1 (ethernet), one adapter fits the USB Hub.
  // edge-7: FOH Console XLR Out L (analog), no single adapter fits the fiber input.
  for (const [what, edgeId, to, toHandle] of [
    ["where exactly one adapter fits", "edge-4", "device-10", "hub-usb-in"],
    ["on a port of another signal", "edge-7", "device-1", "lc-in-2"],
  ]) {
    for (const end of ["source", "target"] as const) {
      for (const bundled of [false, true]) {
        it(`${what}: the ${end} side's tag${bundled ? ", stubbed out of a bundle" : ""}`, () => {
          if (bundled) st().createBundle([edgeId, "edge-1", "edge-2"]);
          const bundleOf = () => st().edges.filter((e) => e.data?.bundleId).map((e) => e.id);
          st().convertEdgeToStubs(edgeId);
          const inBundle = bundleOf();
          expect(inBundle).toHaveLength(bundled ? 2 : 0);
          const isTag = (id: string) => tags().some((t) => t.id === id);
          const leg = legs().find((e) => isTag(end === "source" ? e.target : e.source))!;
          const { edges: before, undoSize } = st();
          const adapterCount = adapters().length;
          setReconnectingEdgeId(leg.id);
          st().connectOrExplain(
            end === "source" ? conn(leg.source, leg.sourceHandle!, to, toHandle) : conn(to, toHandle, leg.target, leg.targetHandle!),
            { rerouting: true },
          );
          setReconnectingEdgeId(null);
          expect(st().pendingIncompatibleConnection).toBeNull();
          expect(st().edges).toBe(before);
          expect(st().undoSize).toBe(undoSize);
          expect([legs().length, tags().length]).toEqual([2, 2]);
          expect(bundleOf()).toEqual(inBundle);
          expect(adapters()).toHaveLength(adapterCount);
          expect(st().toasts.slice(bundled ? 1 : 0).map((t) => t.message)).toEqual([expect.stringMatching(/^A stub label isn't a connection end/)]);
          // The next undo is the stubbing itself, whole.
          st().undo();
          expect([legs().length, tags().length]).toEqual([0, 0]);
          expect(st().edges.some((e) => e.id === edgeId)).toBe(true);
        });
      }
    }
  }

  it("onto a port of its own device never opens the self-connection prompt", () => {
    st().convertEdgeToStubs("edge-4");
    const leg = legs().find((e) => e.source === SWITCH)!;
    setReconnectingEdgeId(leg.id);
    expect(st().reconnectOrConfirm(leg, conn(SWITCH, leg.sourceHandle!, SWITCH, "sw-port-3-in"))).toBe("stub-label-end");
    expect(st().pendingSelfConnection).toBeNull();
  });
});

describe("the cable that replaces a re-routed one keeps what the user recorded on it", () => {
  const RECORD = {
    cableId: "A-017", cableLength: "25 m", label: "Main feed", color: "#ff00aa", notes: "Taped to truss",
    lineStyle: "dashed", strokeWidth: 4, cableAlias: "Run 9", gaugeAwg: "22", hideCableId: true,
  };
  const ENDS = { sourceLabel: "at the box", targetLabel: "at the deck" };
  const STALE = { manualWaypoints: [{ x: 1, y: 2 }], patchHops: [{ panelNodeId: PP01, portId: "pp-6" }] };
  const old = () => cable("e-run", conn(COMBO, "combo-xlr-out", DECK, "deck-xlr-in-1"), { ...RECORD, ...ENDS, ...STALE });
  const port = (direction: Port["direction"], signalType: Port["signalType"], extra: Partial<Port> = {}): Port =>
    ({ id: "p", label: "P", direction, signalType, connectorType: "xlr-3", ...extra }) as Port;
  const stage = (connection: Connection, sourcePort: Port, targetPort: Port) =>
    useSchematicStore.setState({ pendingIncompatibleConnection: { connection, sourcePort, targetPort, reason: "signal-mismatch", replaceEdgeId: "e-run" } });
  const newest = () => st().edges[st().edges.length - 1];

  it("Connect Anyway: every detail, nothing from the old route, and undo restores the old cable", () => {
    addEdges(old());
    const before = st().edges;
    stage(conn(COMBO, "combo-xlr-out", SWITCH, "sw-port-3-in"), port("output", "analog-audio"), port("bidirectional", "ethernet"));
    st().forceIncompatibleConnection();
    expect(newest().data).toEqual({ ...RECORD, ...ENDS, signalType: "analog-audio", connectorMismatch: true, allowIncompatible: true });
    expect(newest().style?.stroke).toBe("#ff00aa");
    expect(st().edges.filter((e) => e.data?.cableId === "A-017")).toHaveLength(1);
    st().undo();
    expect(st().edges).toMatchObject(before);
  });

  it("Connect Anyway that has to turn the cable round: the end labels stay at their ends", () => {
    addEdges(old());
    stage(conn(SWITCH, "sw-port-3-in", DECK, "deck-xlr-in-1"), port("input", "ethernet"), port("bidirectional", "analog-audio"));
    st().forceIncompatibleConnection();
    expect(newest()).toMatchObject({ source: DECK, target: SWITCH, data: { ...RECORD, sourceLabel: "at the deck", targetLabel: "at the box" } });
  });

  describe("with an adapter in between", () => {
    const template = (inDirect = false, outDirect = false): DeviceTemplate => ({
      id: "t-adapter", label: "Test adapter", deviceType: "adapter", ports: [
        { id: "in", label: "In", direction: "input", signalType: "analog-audio", connectorType: "xlr-3", ...(inDirect ? { directAttach: true } : {}) },
        { id: "out", label: "Out", direction: "output", signalType: "ethernet", connectorType: "rj45", ...(outDirect ? { directAttach: true } : {}) },
      ],
    }) as DeviceTemplate;
    /** Insert it for a re-route of one end; the legs as [into the adapter, out of it]. */
    const insert = (moved: "source" | "target", t = template()) => {
      addEdges(old());
      stage(
        moved === "target" ? conn(COMBO, "combo-xlr-out", SWITCH, "sw-port-3-in") : conn(SWITCH, "sw-port-3-out", DECK, "deck-xlr-in-1"),
        port("output", "analog-audio"), port("bidirectional", "ethernet", { connectorType: "rj45" }),
      );
      expect(st().insertAdapterBetween(t)).toBe(true);
      expect(st().edges.some((e) => e.id === "e-run")).toBe(false);
      return st().edges.slice(-2).map((e) => e.data!);
    };
    const bare = (d: object) => Object.keys(RECORD).every((k) => !(k in d));

    it("they go on the leg at the end that stayed put, and undo restores the cable", () => {
      const [into, out] = insert("target");
      expect(into).toMatchObject({ ...RECORD, ...ENDS });
      expect(into).not.toHaveProperty("manualWaypoints");
      expect(into).not.toHaveProperty("patchHops");
      expect(bare(out)).toBe(true);
      st().undo();
      expect(st().edges.find((e) => e.id === "e-run")).toMatchObject(old());
    });

    it("the same when the source end was the one moved", () => {
      const [into, out] = insert("source");
      expect(bare(into)).toBe(true);
      expect(out).toMatchObject({ ...RECORD, ...ENDS });
    });

    it("on the only leg that is a cable, when the adapter plugs straight into the end that stayed", () => {
      const [into, out] = insert("target", template(true, false));
      expect(into.directAttach).toBe(true);
      expect(bare(into)).toBe(true);
      expect(out).toMatchObject(RECORD);
    });
  });
});

describe("a two-way port", () => {
  it("takes one cable, whichever way round it was drawn", () => {
    // Core Switch Port 1 already feeds a device from its out side (edge-4).
    const e = st().edges.find((x) => x.id === "edge-4")!;
    expect(e.source).toBe(SWITCH);
    const c = conn("device-10", "hub-usb-in", SWITCH, e.sourceHandle!);
    expect(st().explainConnectionRefusal({ ...c, source: SWITCH, sourceHandle: "sw-port-3-out" })?.code).toBe("occupied");
    // Moving that cable's far end is still allowed: its own end stays put.
    setReconnectingEdgeId("edge-4");
    expect(st().explainConnectionRefusal(conn(SWITCH, e.sourceHandle!, SWITCH, "sw-port-4-in"))?.code).not.toBe("occupied");
  });
});
