/**
 * #465 — bundled adapters for 3.5 mm ↔ XLR and RCA ↔ 1/4" TRS.
 * #500 — the Yamaha Dante-MY16-AUD2 card in the yamaha-my slot family.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { DEVICE_TEMPLATES, CARD_TEMPLATES } from "../deviceLibrary";
import { findAdaptersForConnectorBridge } from "../connectorTypes";
import type { ConnectorType, DeviceData, Port, SchematicNode } from "../types";

const M35_TO_XLRM = "TRS 1/8\" (M) → XLR-3 (M) Adapter";
const XLRF_TO_M35 = "XLR-3 (F) → TRS 1/8\" (M) Adapter";
const RCAF_TO_TRS = "RCA (F) → TRS 1/4\" (M) Adapter";

const port = (id: string, direction: Port["direction"], connectorType: ConnectorType): Port =>
  ({ id, label: id, signalType: "analog-audio", direction, connectorType });

describe("audio adapter matching (#465)", () => {
  // Exactly one match each is what auto-insert needs.
  const cases: Array<[ConnectorType, ConnectorType, Port["direction"], Port["direction"], string]> = [
    ["trs-eighth", "xlr-3", "output", "input", M35_TO_XLRM],
    ["trs-eighth", "xlr-3", "output", "output", XLRF_TO_M35],
    ["xlr-3", "trs-eighth", "output", "input", XLRF_TO_M35],
    ["xlr-3", "trs-eighth", "output", "output", M35_TO_XLRM],
    ["rca", "trs-quarter", "output", "input", RCAF_TO_TRS],
    ["rca", "trs-quarter", "bidirectional", "bidirectional", RCAF_TO_TRS],
    ["trs-quarter", "rca", "output", "input", RCAF_TO_TRS],
    ["trs-quarter", "rca", "output", "output", RCAF_TO_TRS],
  ];
  it.each(cases)("%s → %s (%s → %s)", (from, to, sd, td, label) => {
    const found = findAdaptersForConnectorBridge(from, to, "analog-audio", DEVICE_TEMPLATES, {
      sourcePort: port("s", sd, from),
      targetPort: port("t", td, to),
    });
    expect(found.map((t) => t.label)).toEqual([label]);
  });
});

describe("Dante-MY16-AUD2 (#500)", () => {
  const card = CARD_TEMPLATES.find((t) => t.id === "yamaha-dante-my16-aud2")!;

  it("is a yamaha-my card with fixed port ids", () => {
    expect(card.slotFamily).toBe("yamaha-my");
    expect(card.deviceType).toBe("expansion-card");
    expect(card.ports.map((p) => p.id)).toEqual([
      "port-dantemy16aud2-pri", "port-dantemy16aud2-sec", "port-dantemy16aud2-serial",
    ]);
  });
});

describe("through the store", () => {
  let useSchematicStore: typeof import("../store").useSchematicStore;
  beforeAll(async () => {
    const map = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, String(v)),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
      key: (i: number) => Array.from(map.keys())[i] ?? null,
      get length() { return map.size; },
    });
    ({ useSchematicStore } = await import("../store"));
  });
  afterAll(() => { vi.unstubAllGlobals(); });
  beforeEach(() => useSchematicStore.setState({ nodes: [], edges: [], pendingIncompatibleConnection: null }));

  const st = () => useSchematicStore.getState();
  const device = (id: string, p: Port, x: number): SchematicNode =>
    ({ id, type: "device", position: { x, y: 0 }, data: { label: id, deviceType: "generic", ports: [p] } }) as SchematicNode;

  it.each([
    ["trs-eighth", "xlr-3", M35_TO_XLRM],
    ["xlr-3", "trs-eighth", XLRF_TO_M35],
    ["rca", "trs-quarter", RCAF_TO_TRS],
  ] as Array<[ConnectorType, ConnectorType, string]>)("auto-inserts %s → %s", (from, to, label) => {
    useSchematicStore.setState({
      nodes: [device("a", port("out", "output", from), 0), device("b", port("in", "input", to), 640)],
    });
    st().onConnect({ source: "a", sourceHandle: "out", target: "b", targetHandle: "in" });
    const adapter = st().nodes.find((n) => (n.data as DeviceData).deviceType === "adapter");
    expect((adapter?.data as DeviceData | undefined)?.model ?? (adapter?.data as DeviceData | undefined)?.label).toContain(label);
    expect(st().edges).toHaveLength(2);
    expect(st().pendingIncompatibleConnection).toBeNull();
  });

  it.each(["QL1", "QL5"])("fits the Dante card to a %s slot", (name) => {
    const console_ = DEVICE_TEMPLATES.find((t) => t.manufacturer === "Yamaha" && t.modelNumber === name)!;
    st().addDevice(console_, { x: 0, y: 0 });
    const placed = st().nodes[0];
    const slot = (placed.data as DeviceData).slots![0];
    st().swapCard(placed.id, slot.slotId, "yamaha-dante-my16-aud2");
    const data = st().nodes[0].data as DeviceData;
    expect(data.slots![0].cardTemplateId).toBe("yamaha-dante-my16-aud2");
    expect(data.ports.filter((p) => data.slots![0].portIds.includes(p.id)).map((p) => p.label))
      .toEqual(["Dante Primary", "Dante Secondary", "Serial"]);
  });
});
