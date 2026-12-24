/**
 * A pass-through jack whose connector won't mate takes the adapter flow (#449).
 *
 * Before, an analog output dragged onto a patch-panel or wall-plate jack with a different
 * connector was refused outright: pass-through ports never reached onConnect's adapter
 * flow. Now they take it exactly like any other port — one matching adapter auto-inserts
 * (on the device side of the jack), several open the picker, none opens the same dialog
 * with Connect Anyway. Refusals for any other reason still refuse with their message.
 *
 * Driven through the store over the seeded fixture (#307). Its jacks are inheritsSignal
 * with signalType "custom", which is the awkward case: the signal the adapter carries has
 * to come from the device end.
 *
 * The store reads editor preferences from localStorage at import time, so a minimal
 * in-memory localStorage is installed before the store is imported.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { Connection } from "@xyflow/react";
import fixture from "../testSchematic/schematic.json";
import { DEVICE_TEMPLATES } from "../deviceLibrary";
import { effectiveSignalType } from "../connectorTypes";
import { computePatchPanelSchedule } from "../patchPanelSchedule";
import { computeCableSchedule } from "../cableSchedule";
import { resolveHiddenAdapterIds } from "../adapterVisibility";
import type { DeviceData, DeviceNode, DeviceTemplate, Port, SchematicFile, SchematicNode } from "../types";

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
let connectionRefusal: typeof import("../store")["connectionRefusal"];
let setReconnectingEdgeId: typeof import("../store")["setReconnectingEdgeId"];

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  if (!globalThis.crypto?.randomUUID) {
    (globalThis as { crypto?: unknown }).crypto = {
      randomUUID: () => "test-" + Math.random().toString(36).slice(2),
    };
  }
  ({ useSchematicStore, connectionRefusal, setReconnectingEdgeId } = await import("../store"));
});

const COMBO = "device-16"; // Combo Jack Box: combo-xlr-out (XLR-3 analog out), unwired
const DECK = "device-17"; // Playback Deck: deck-xlr-in-1 (XLR-3 analog in)
const PP01 = "device-8"; // PP-01: pp-1-rear is wired from the Core Switch
const PP02 = "device-26"; // PP-02: four unwired jacks — pp2-1 Cat6, pp2-2 BNC, pp2-3 XLR-3
const SWITCH = "device-9"; // Core Switch 48-Port: sw-port-3/-4 free

const conn = (source: string, sourceHandle: string, target: string, targetHandle: string): Connection =>
  ({ source, sourceHandle, target, targetHandle });

/** An analog adapter between XLR-3 and RJ45 (an analog-over-Cat6 balun, say). Custom
 *  library only: the bundled library has no adapter for any jack pair this fixes. */
function xlrToRj45(label: string): DeviceTemplate {
  return {
    id: `test-${label}`,
    label,
    deviceType: "adapter",
    ports: [
      { id: "a-in", label: "XLR In", signalType: "analog-audio", direction: "input", connectorType: "xlr-3" },
      { id: "a-out", label: "RJ45 Out", signalType: "analog-audio", direction: "output", connectorType: "rj45" },
    ],
  } as DeviceTemplate;
}

function load(customTemplates: DeviceTemplate[] = []) {
  useSchematicStore.getState().importFromJSON(structuredClone(fixture) as unknown as SchematicFile);
  useSchematicStore.setState({ customTemplates, toasts: [], pendingIncompatibleConnection: null, hideAdapters: false });
}

const st = () => useSchematicStore.getState();
const adapters = () => st().nodes.filter((n) => n.type === "device" && (n.data as DeviceData).deviceType === "adapter");
/** Placed adapters get fresh port ids, so legs are matched by port label. */
const adapterPort = (adapterId: string, label: string) =>
  ((st().nodes.find((n) => n.id === adapterId) as DeviceNode).data.ports as Port[]).find((p) => p.label === label)!.id;
const portOf = (nodeId: string, portId: string) =>
  ((st().nodes.find((n) => n.id === nodeId) as DeviceNode).data.ports as Port[]).find((p) => p.id === portId)!;

describe("every analog output → jack pair refused on the connector now reaches the adapter flow (#449)", () => {
  beforeEach(() => load());

  it("sweeps the fixture's free analog outputs against every jack face", () => {
    const nodes = st().nodes;
    const devices = nodes.filter((n): n is DeviceNode => n.type === "device");
    const pairs: Connection[] = [];
    for (const a of devices) {
      for (const p of a.data.ports) {
        if (p.direction !== "output" || p.signalType !== "analog-audio") continue;
        if (st().edges.some((e) => e.source === a.id && e.sourceHandle === p.id)) continue;
        for (const b of devices) {
          for (const q of b.data.ports) {
            if (q.direction !== "passthrough") continue;
            for (const face of ["rear", "front"]) {
              const c = conn(a.id, p.id, b.id, `${q.id}-${face}`);
              if (connectionRefusal(nodes, st().edges, c, null)?.code === "connector") pairs.push(c);
            }
          }
        }
      }
    }
    // XLR, TS and TRS outputs against Cat6, etherCON, BNC and LC faces on two panels.
    expect(pairs.length).toBeGreaterThanOrEqual(10);
    for (const c of pairs) {
      load();
      const edgesBefore = st().edges;
      st().connectOrExplain(c);
      const s = st();
      expect(s.pendingIncompatibleConnection?.reason, JSON.stringify(c)).toBe("connector-mismatch");
      expect(s.edges).toBe(edgesBefore);
      expect(s.toasts).toEqual([]);
    }
  });

  it("covers the issue's library pairs: 3.5 mm into an XLR wall plate, RCA into a 1/4\" patchbay", () => {
    const tpl = (label: string) => DEVICE_TEMPLATES.find((t) => t.label === label)!;
    const plate = tpl("Wall Plate 1-Port XLR");
    const bay = tpl("TRS Patch Bay 24-Point");
    const src: DeviceNode = {
      id: "src", type: "device", position: { x: 0, y: 0 },
      data: {
        label: "Laptop", deviceType: "computer", ports: [
          { id: "mini-out", label: "Headphone", signalType: "analog-audio", direction: "output", connectorType: "trs-eighth" },
          { id: "rca-out", label: "Line Out", signalType: "analog-audio", direction: "output", connectorType: "rca" },
        ],
      },
    } as DeviceNode;
    const place = (id: string, t: DeviceTemplate, x: number): DeviceNode =>
      ({ id, type: "device", position: { x, y: 0 }, data: { label: t.label, deviceType: t.deviceType, ports: t.ports } }) as DeviceNode;
    const nodes: SchematicNode[] = [src, place("plate", plate, 400), place("bay", bay, 800)];
    const cases = [
      conn("src", "mini-out", "plate", `${plate.ports[0].id}-front`),
      conn("src", "rca-out", "bay", `${bay.ports[0].id}-rear`),
    ];
    for (const c of cases) {
      useSchematicStore.setState({ nodes, edges: [], toasts: [], pendingIncompatibleConnection: null, customTemplates: [] });
      expect(st().explainConnectionRefusal(c)?.code).toBe("connector");
      st().connectOrExplain(c);
      // The bundled library has these adapters since #465, so one goes in by itself.
      expect(st().pendingIncompatibleConnection).toBeNull();
      expect(st().nodes).toHaveLength(nodes.length + 1);
      expect(st().edges).toHaveLength(2);
      expect(st().toasts).toEqual([]);
    }
  });
});

describe("refusals for any other reason still refuse with their message", () => {
  beforeEach(() => load());

  it("an occupied jack face, even with a connector mismatch too", () => {
    // pp2-1-rear (RJ45) already carries an analog run; XLR would also need an adapter.
    useSchematicStore.setState({
      edges: [...st().edges, {
        id: "e-occ", source: DECK, sourceHandle: "deck-trs-out-r", target: PP02, targetHandle: "pp2-1-rear",
        data: { signalType: "analog-audio", connectorMismatch: true, allowIncompatible: true },
      }],
    });
    const c = conn(COMBO, "combo-xlr-out", PP02, "pp2-1-rear");
    expect(st().explainConnectionRefusal(c)?.code).toBe("occupied");
    st().connectOrExplain(c);
    expect(st().pendingIncompatibleConnection).toBeNull();
    expect(st().toasts.map((t) => t.message)).toEqual([
      expect.stringContaining('"1 — Cat6" on PP-02 already has a connection'),
    ]);
  });

  // Jack faces carry cables in either role, so occupancy is checked in both before the
  // adapter flow opens: a second cable never lands on a non-multi-connect port.
  it("a jack dragged onto a device output that's already cabled", () => {
    useSchematicStore.setState({
      edges: [...st().edges, {
        id: "e-out", source: COMBO, sourceHandle: "combo-xlr-out", target: DECK, targetHandle: "deck-xlr-in-1",
        data: { signalType: "analog-audio" },
      }],
    });
    const edgesBefore = st().edges;
    const c = conn(PP02, "pp2-2-front", COMBO, "combo-xlr-out");
    expect(st().explainConnectionRefusal(c)?.code).toBe("occupied");
    expect(st().opensJackAdapterFlow(c)).toBe(false);
    st().connectOrExplain(c);
    expect(st().pendingIncompatibleConnection).toBeNull();
    expect(st().edges).toBe(edgesBefore);
    expect(st().toasts.map((t) => t.message)).toEqual([expect.stringContaining("already has a connection")]);
  });

  it("a jack face already patched out of", () => {
    useSchematicStore.setState({
      edges: [...st().edges, {
        id: "e-face", source: PP02, sourceHandle: "pp2-2-front", target: DECK, targetHandle: "deck-xlr-in-1",
        data: { signalType: "analog-audio", connectorMismatch: true, allowIncompatible: true },
      }],
    });
    const edgesBefore = st().edges;
    const c = conn(COMBO, "combo-xlr-out", PP02, "pp2-2-front");
    expect(st().explainConnectionRefusal(c)?.code).toBe("occupied");
    st().connectOrExplain(c);
    expect(st().pendingIncompatibleConnection).toBeNull();
    expect(st().edges).toBe(edgesBefore);
    expect(st().toasts.map((t) => t.message)).toEqual([
      expect.stringContaining('"2 — BNC" on PP-02 already has a connection'),
    ]);
  });

  it("a jack face carrying another signal says signal, not connector", () => {
    // pp-1-rear (RJ45) carries the Core Switch's Ethernet through PP-01.
    const c = conn(COMBO, "combo-xlr-out", PP01, "pp-1-front");
    expect(st().explainConnectionRefusal(c)?.code).toBe("signal");
  });

  it("a jack's own rear-to-rear on one panel", () => {
    const c = conn(PP02, "pp2-1-rear", PP02, "pp2-2-rear");
    expect(st().explainConnectionRefusal(c)?.code).toBe("same-device");
    st().connectOrExplain(c);
    expect(st().pendingIncompatibleConnection).toBeNull();
    expect(st().toasts).toHaveLength(1);
  });

  it("a fixed-signal jack carrying a different signal says signal, not connector", () => {
    const bnc = DEVICE_TEMPLATES.find((t) => t.label === "BNC Patch Panel 12-Port")!;
    const panel = { id: "bnc", type: "device", position: { x: 0, y: 900 }, data: { label: "BNC Panel", deviceType: "patch-panel", ports: bnc.ports } } as DeviceNode;
    useSchematicStore.setState({ nodes: [...st().nodes, panel] });
    const c = conn(COMBO, "combo-xlr-out", "bnc", `${bnc.ports[0].id}-rear`);
    expect(st().explainConnectionRefusal(c)).toEqual({ code: "signal", message: "Signal mismatch: Analog can't connect to SDI." });
    st().connectOrExplain(c);
    expect(st().pendingIncompatibleConnection).toBeNull();
    expect(st().toasts).toHaveLength(1);
  });
});

describe("the adapter goes on the device side of the jack", () => {
  it("one matching adapter auto-inserts: device → adapter → jack, analog on both legs, one undo step", () => {
    load([xlrToRj45("XLR-RJ45 Balun")]);
    const before = { nodes: st().nodes, edges: st().edges };
    st().connectOrExplain(conn(COMBO, "combo-xlr-out", PP02, "pp2-1-rear"));
    const s = st();
    expect(s.pendingIncompatibleConnection).toBeNull();
    expect(adapters()).toHaveLength(1);
    const adapterId = adapters()[0].id;
    const legs = s.edges.filter((e) => !before.edges.includes(e));
    expect(legs.map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle])).toEqual([
      [COMBO, "combo-xlr-out", adapterId, adapterPort(adapterId, "XLR In")],
      [adapterId, adapterPort(adapterId, "RJ45 Out"), PP02, "pp2-1-rear"],
    ]);
    for (const leg of legs) {
      expect(leg.data?.signalType).toBe("analog-audio");
      expect(leg.data?.connectorMismatch).toBeUndefined();
    }
    // The inheritsSignal jack now carries analog through to its front face.
    expect(effectiveSignalType(portOf(PP02, "pp2-1"), PP02, s.edges)).toBe("analog-audio");

    // Hidden adapters splice the two legs into one connection, as for any adapter.
    expect(resolveHiddenAdapterIds(s.nodes, true, s.edges).has(adapterId)).toBe(true);

    // Reports: the jack's rear face names the adapter, and the run is two cables.
    const row = computePatchPanelSchedule(s.nodes, s.edges).find((r) => r.rowId === `${PP02}:pp2-1`)!;
    expect(row.rearRemoteDevice).toBe("XLR-RJ45 Balun");
    expect(row.signalType).toBe("Analog");
    const cables = computeCableSchedule(s.nodes, s.edges).filter((r) => legs.some((l) => l.id === r.edgeId));
    expect(cables.map((r) => [r.sourceDevice, r.targetDevice])).toEqual([
      ["Combo Jack Box", "XLR-RJ45 Balun"],
      ["XLR-RJ45 Balun", "PP-02"],
    ]);

    st().undo();
    const ends = (es: typeof before.edges) => es.map((e) => [e.id, e.source, e.sourceHandle, e.target, e.targetHandle]);
    expect(ends(st().edges)).toEqual(ends(before.edges));
    expect(adapters()).toHaveLength(0);
  });

  it("dragging from a jack to a device input uses the jack's face and the same adapter, reversed", () => {
    load([xlrToRj45("XLR-RJ45 Balun")]);
    st().connectOrExplain(conn(PP02, "pp2-1-front", DECK, "deck-xlr-in-1"));
    const adapterId = adapters()[0]?.id;
    expect(adapterId).toBeDefined();
    const legs = st().edges.filter((e) => e.source === adapterId || e.target === adapterId);
    expect(legs.map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle])).toEqual([
      [PP02, "pp2-1-front", adapterId, adapterPort(adapterId, "RJ45 Out")],
      [adapterId, adapterPort(adapterId, "XLR In"), DECK, "deck-xlr-in-1"],
    ]);
    expect(legs.every((e) => e.data?.signalType === "analog-audio")).toBe(true);
  });

  it("dragging either way between a device output and a jack places the adapter output → adapter → jack", () => {
    for (const c of [conn(COMBO, "combo-xlr-out", PP02, "pp2-1-front"), conn(PP02, "pp2-1-front", COMBO, "combo-xlr-out")]) {
      load([xlrToRj45("XLR-RJ45 Balun")]);
      st().connectOrExplain(c);
      expect(st().pendingIncompatibleConnection).toBeNull();
      const adapterId = adapters()[0]?.id;
      expect(adapterId, JSON.stringify(c)).toBeDefined();
      // The adapter keeps its own orientation: XLR in from the device, RJ45 out to the jack.
      const ports = (st().nodes.find((n) => n.id === adapterId) as DeviceNode).data.ports as Port[];
      expect(ports.map((p) => [p.label, p.direction])).toEqual([["XLR In", "input"], ["RJ45 Out", "output"]]);
      const legs = st().edges.filter((e) => e.source === adapterId || e.target === adapterId);
      expect(legs.map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle])).toEqual([
        [COMBO, "combo-xlr-out", adapterId, adapterPort(adapterId, "XLR In")],
        [adapterId, adapterPort(adapterId, "RJ45 Out"), PP02, "pp2-1-front"],
      ]);
    }
  });

  it("two matching adapters open the picker with the jack's face connector, and the choice wires it", () => {
    load([xlrToRj45("Balun A"), xlrToRj45("Balun B")]);
    st().connectOrExplain(conn(COMBO, "combo-xlr-out", PP02, "pp2-1-rear"));
    const pending = st().pendingIncompatibleConnection!;
    expect(pending.reason).toBe("connector-mismatch");
    expect(pending.sourcePort.connectorType).toBe("xlr-3");
    expect(pending.targetPort.connectorType).toBe("rj45");
    expect(pending.targetPort.signalType).toBe("analog-audio");
    expect(adapters()).toHaveLength(0);
    expect(st().insertAdapterBetween(st().customTemplates[1])).toBe(true);
    expect(adapters().map((n) => (n.data as DeviceData).label)).toEqual(["Balun B"]);
  });

  it("no matching adapter opens the dialog, and Connect Anyway records the jack connection like any other", () => {
    load();
    const edgesBefore = st().edges;
    st().connectOrExplain(conn(COMBO, "combo-xlr-out", PP02, "pp2-2-front"));
    expect(st().pendingIncompatibleConnection?.targetPort.connectorType).toBe("bnc");
    st().forceIncompatibleConnection();
    const added = st().edges.filter((e) => !edgesBefore.includes(e));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ source: COMBO, target: PP02, targetHandle: "pp2-2-front" });
    expect(added[0].data).toMatchObject({ signalType: "analog-audio", connectorMismatch: true, allowIncompatible: true });
  });
});

describe("jack to jack (#449)", () => {
  beforeEach(() => load());

  it("two jacks with different connectors take the same flow", () => {
    st().connectOrExplain(conn(PP02, "pp2-3-front", PP01, "pp-3-rear"));
    expect(st().pendingIncompatibleConnection?.reason).toBe("connector-mismatch");
  });

  // The canvas never releases onto a refused port of the gesture's own device
  // (connectSnap.resolveRelease), so this is the store's answer, not a canvas gesture.
  it("a patch cable between two of one panel's front jacks never asks about a self-connection", () => {
    const c = conn(PP02, "pp2-1-front", PP02, "pp2-2-front");
    expect(st().needsSelfConnectionConfirm(c)).toBe(false);
    st().connectOrExplain(c);
    expect(st().pendingSelfConnection).toBeNull();
    expect(st().pendingIncompatibleConnection?.reason).toBe("connector-mismatch");
  });
});

/** The drag preview colours a port green when `isValidConnection || opensJackAdapterFlow`
 *  (App.tsx findSnapTarget); release must then act on it, and a red one must be refused. */
describe("the drag preview agrees with what release does", () => {
  beforeEach(() => load());
  const green = (c: Connection) => st().isValidConnection(c) || st().opensJackAdapterFlow(c);

  it("ordinary connector mismatch: green, release opens the adapter flow", () => {
    const c = conn(COMBO, "combo-ts-out", DECK, "deck-xlr-in-1");
    expect(green(c)).toBe(true);
    const edgesBefore = st().edges;
    st().connectOrExplain(c);
    expect(st().pendingIncompatibleConnection !== null || st().edges !== edgesBefore).toBe(true);
    expect(st().toasts).toEqual([]);
  });

  it("jack connector mismatch: green, release opens the dialog", () => {
    const c = conn(COMBO, "combo-xlr-out", PP02, "pp2-2-rear");
    expect(st().isValidConnection(c)).toBe(false);
    expect(green(c)).toBe(true);
    st().connectOrExplain(c);
    expect(st().pendingIncompatibleConnection?.reason).toBe("connector-mismatch");
  });

  it("occupied jack face: red, release refuses", () => {
    const occupied = conn(PP02, "pp2-2-front", DECK, "deck-xlr-in-1");
    useSchematicStore.setState({ edges: [...st().edges, { id: "e-face", ...occupied, data: { signalType: "analog-audio" } } as never] });
    const c = conn(COMBO, "combo-xlr-out", PP02, "pp2-2-front");
    expect(green(c)).toBe(false);
    st().connectOrExplain(c);
    expect(st().pendingIncompatibleConnection).toBeNull();
    expect(st().toasts).toHaveLength(1);
  });

  it("self-loop: green, release asks first", () => {
    const c = conn(SWITCH, "sw-port-3-out", SWITCH, "sw-port-4-out");
    expect(green(c)).toBe(true);
    st().connectOrExplain(c);
    expect(st().pendingSelfConnection).toEqual({ connection: c });
  });

  it("re-routing a stub leg onto a jack that won't mate the far device: red, release refuses", () => {
    useSchematicStore.setState({
      edges: [...st().edges, {
        id: "e-run", source: COMBO, sourceHandle: "combo-xlr-out", target: DECK, targetHandle: "deck-xlr-in-1",
        data: { signalType: "analog-audio" },
      } as never],
    });
    st().convertEdgeToStubs("e-run");
    const leg = st().edges.find((e) => e.target === DECK && e.targetHandle === "deck-xlr-in-1")!;
    expect(st().nodes.find((n) => n.id === leg.source)?.type).toBe("stub-label");
    const c = conn(leg.source, leg.sourceHandle!, PP02, "pp2-1-rear");
    setReconnectingEdgeId(leg.id);
    try {
      expect(st().explainConnectionRefusal(c)?.code).toBe("connector");
      expect(green(c)).toBe(false);
      const edgesBefore = st().edges;
      st().connectOrExplain(c, { rerouting: true });
      expect(st().pendingIncompatibleConnection).toBeNull();
      expect(st().edges).toBe(edgesBefore);
      expect(st().toasts.map((t) => t.message)).toEqual([expect.stringContaining("Can't re-route to that port.")]);
      // No adapter flow is offered for this, so the toast must not promise one.
      expect(st().toasts[0].message).not.toMatch(/adapter is needed/i);
    } finally {
      setReconnectingEdgeId(null);
    }
  });

  it("re-routing a cable's end onto a jack that won't mate: red, release refuses", () => {
    load([xlrToRj45("XLR-RJ45 Balun")]);
    useSchematicStore.setState({
      edges: [...st().edges, {
        id: "e-run", source: COMBO, sourceHandle: "combo-xlr-out", target: DECK, targetHandle: "deck-xlr-in-1",
        data: { signalType: "analog-audio" },
      } as never],
    });
    const c = conn(COMBO, "combo-xlr-out", PP02, "pp2-1-rear");
    setReconnectingEdgeId("e-run");
    try {
      expect(green(c)).toBe(false);
      const edgesBefore = st().edges;
      st().connectOrExplain(c, { rerouting: true });
      expect(st().pendingIncompatibleConnection).toBeNull();
      expect(st().edges).toBe(edgesBefore);
      expect(adapters()).toHaveLength(0);
      expect(st().toasts).toHaveLength(1);
    } finally {
      setReconnectingEdgeId(null);
    }
    // Drawing a NEW connection from that output to the same jack still takes the adapter flow.
    useSchematicStore.setState({ edges: st().edges.filter((e) => e.id !== "e-run") });
    expect(green(c)).toBe(true);
  });
});

/** The App's re-route gesture, emulated at store level: onReconnectStart sets the
 *  reconnecting id; release onto a port React Flow refuses goes through completeConnectAt
 *  → connectOrExplain({ rerouting }); then onReconnectEnd clears the id and, because
 *  onReconnect never fired, disconnects the dragged end. The jack adapter flow (#449) is
 *  for new connections only: a re-route onto a jack that won't mate is refused with a
 *  toast and then disconnects, one undo step — the same outcome as before #449. */
describe("re-routing an existing cable onto a jack that won't mate", () => {
  const RUN = {
    id: "e-run", source: COMBO, sourceHandle: "combo-xlr-out", target: DECK, targetHandle: "deck-xlr-in-1",
    data: { signalType: "analog-audio", cableId: "A-101", color: "#ff0000", sourceLabel: "Mix L", cableLength: "5m" },
  };

  for (const [name, templates] of [
    ["no matching adapter", []],
    ["one matching adapter", [xlrToRj45("XLR-RJ45 Balun")]],
    ["two matching adapters", [xlrToRj45("Balun A"), xlrToRj45("Balun B")]],
  ] as const) {
    it(`${name}: refused with a toast, no adapter, one undo step, no port double-cabled after undo`, () => {
      load([...templates]);
      useSchematicStore.setState({ edges: [...st().edges, structuredClone(RUN) as never] });
      const undoBefore = st().undoSize;

      // Drag the Deck end of the run onto PP-02's Cat6 rear jack.
      setReconnectingEdgeId(RUN.id);
      st().connectOrExplain(conn(COMBO, "combo-xlr-out", PP02, "pp2-1-rear"), { rerouting: true });
      setReconnectingEdgeId(null);
      st().disconnectConnectionEnd(RUN.id, DECK);

      expect(adapters()).toHaveLength(0);
      expect(st().pendingIncompatibleConnection).toBeNull();
      expect(st().edges.some((e) => e.target === PP02 && e.targetHandle === "pp2-1-rear")).toBe(false);
      const toasts = st().toasts.map((t) => t.message);
      expect(toasts).toEqual(["Can't re-route to that port. Connector mismatch: XLR-3 won't mate with RJ45. Re-routing can't add an adapter: draw a new connection to that port instead."]);
      expect(st().undoSize).toBe(undoBefore + 1);

      st().undo();
      const back = st().edges.find((e) => e.id === RUN.id);
      expect(back?.data).toMatchObject(RUN.data);
      expect(st().edges.filter((e) => e.source === COMBO && e.sourceHandle === "combo-xlr-out")).toHaveLength(1);
      expect(adapters()).toHaveLength(0);
      expect(st().undoSize).toBe(undoBefore);
    });
  }
});
