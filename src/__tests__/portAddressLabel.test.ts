import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionEdge, DeviceData, Port, SchematicFile, SchematicNode } from "../types";
import { CURRENT_SCHEMA_VERSION } from "../migrations";
import { STUB_GAP } from "../stubPlacement";
import { estimateTextWidthPx } from "../textWidth";
import {
  boundsWithPortAddresses,
  fitPortAddress,
  planPortAddresses,
  portAddressesByHandle,
  portAddressText,
  type CableLabels,
  type NodeGeometry,
  type PlacedAddress,
  type PlanInput,
} from "../portAddressLabel";

const port = (id: string, extra: Partial<Port> = {}): Port =>
  ({ id, label: id, signalType: "ethernet", direction: "output", ...extra }) as Port;
const data = (ports: Port[], extra: Partial<DeviceData> = {}): DeviceData =>
  ({ label: "Dev", deviceType: "network-switch", ports, ...extra }) as DeviceData;
describe("portAddressText", () => {
  const text = (nc: Port["networkConfig"], extra: Partial<DeviceData> = {}) => {
    const p = port("p", { networkConfig: nc });
    return portAddressText(data([p], extra), p);
  };

  it("prints the address, or DHCP even over a leftover static address", () => {
    expect(text({ ip: " 10.0.0.1 " })).toBe("10.0.0.1");
    expect(text({ dhcp: true })).toBe("DHCP");
    expect(text({ dhcp: true, ip: "10.0.0.1" })).toBe("DHCP");
  });

  it("prints nothing without an address or DHCP, or on a cable accessory", () => {
    expect(text(undefined)).toBe("");
    expect(text({ vlan: 20, subnetMask: "255.255.255.0" })).toBe("");
    expect(text({ ip: "10.0.0.1" }, { isCableAccessory: true })).toBe("");
  });
});

describe("portAddressesByHandle", () => {
  const nc = { ip: "10.0.0.1" };
  it("follows the cable on a port with a handle on both sides", () => {
    const d = data([port("b", { direction: "bidirectional", networkConfig: nc })]);
    expect([...portAddressesByHandle(d, new Set(["b-in"])).keys()]).toEqual(["b-in"]);
    expect([...portAddressesByHandle(d, new Set(["b-in", "b-out"])).keys()]).toEqual(["b-in", "b-out"]);
    expect([...portAddressesByHandle(d, new Set()).keys()]).toEqual(["b-out"]);
  });
  it("uses the port's own handle otherwise, connected or not", () => {
    const d = data([port("eth-in", { direction: "input", networkConfig: nc }), port("none")]);
    expect([...portAddressesByHandle(d, new Set())]).toEqual([["eth-in", "10.0.0.1"]]);
  });
});

describe("fitPortAddress", () => {
  const text = (address: string, room?: number) => fitPortAddress(address, room)?.text ?? null;

  it("prints the whole address when there's room, the longest IPv4 one ahead of a stub tag", () => {
    expect(fitPortAddress("10.0.0.1")).toMatchObject({ text: "10.0.0.1", fontPx: 8 });
    expect(fitPortAddress("240.246.240.246", STUB_GAP - 5)!.text).toBe("240.246.240.246");
    expect(text("2001:db8:85a3::8a2e:370:7334")).toBe("2001:db8:85a3::8a2e:370:7334");
  });

  it("shortens from the left, to the last two groups, then one, then nothing", () => {
    expect(text("192.168.10.24", 45)).toBe("…10.24");
    expect(text("192.168.10.24", 27)).toBe("…24");
    expect(text("192.168.10.24", 15)).toBeNull();
    expect(text("192.168.10.24", -5)).toBeNull();
    expect(text("10.20.30.40/24", 48)).toBe("…30.40/24");
    expect(text("2001:db8:85a3::8a2e:370:7334", 58)).toBe("…370:7334");
    expect(text("2001:db8:85a3::8a2e:370:7334", 38)).toBe("…7334");
  });

  it("never shortens DHCP, and never ends past the room given", () => {
    expect(text("DHCP", 20)).toBeNull();
    for (const address of ["DHCP", "1.1.1.1", "192.168.200.224", "fe80::1", "2001:db8::ff00:42:8329"]) {
      for (let room = 0; room < 200; room++) {
        const fit = fitPortAddress(address, room);
        if (!fit) continue;
        expect(fit.end).toBeLessThanOrEqual(room);
        expect(fit.text === address || (fit.text[0] === "…" && address.endsWith(fit.text.slice(1)))).toBe(true);
      }
    }
  });
});

describe("planPortAddresses", () => {
  const W = 144;
  const NONE: CableLabels = { cableId: "", source: "", middle: "", target: "", midpoint: false, midOffset: 0, gap: 4 };
  interface Dev { id: string; x: number; y?: number; dir: 1 | -1; ips: string[] }

  /** Devices with one port per address, facing `dir`, on 16px rows; cables join same rows. */
  function scene(devs: Dev[], cables: [string, string][], labels: Partial<CableLabels> = {}, tags: Record<string, { x: number; y: number; width: number }> = {},
    routes: Record<string, [number, number][]> = {}, bundleId?: string) {
    const geo: Record<string, NodeGeometry> = {};
    const nodes: SchematicNode[] = [];
    for (const d of devs) {
      const y = d.y ?? 0;
      geo[d.id] = {
        x: d.x, y, width: W, height: 48 + d.ips.length * 16,
        handles: d.ips.map((_, i) => ({ id: `p${i}`, x: d.dir > 0 ? d.x + W + 4 : d.x - 4, y: y + 48 + i * 16, dir: d.dir })),
      };
      const ports = d.ips.map((ip, i) =>
        port(`p${i}`, { direction: d.dir > 0 ? "output" : "input", networkConfig: ip === "DHCP" ? { dhcp: true } : { ip } }));
      nodes.push({ id: d.id, type: "device", position: { x: d.x, y }, data: data(ports) } as SchematicNode);
    }
    for (const [id, t] of Object.entries(tags)) {
      geo[id] = { ...t, height: 14, handles: [] };
      nodes.push({ id, type: "stub-label", position: t, data: {} } as unknown as SchematicNode);
    }
    const at = (ref: string) => {
      const [id, handle] = ref.split("/");
      const h = geo[id].handles.find((p) => p.id === handle);
      return h ? { x: h.x, y: h.y } : null;
    };
    const edges: ConnectionEdge[] = [];
    const routedEdges: PlanInput["routedEdges"] = {};
    for (const [a, b] of cables) {
      const [source, sourceHandle] = a.split("/");
      const [target, targetHandle] = b.split("/");
      const from = at(a)!;
      const tag = tags[target];
      const to = at(b) ?? { x: tag.x > from.x ? tag.x : tag.x + tag.width, y: tag.y + 7 };
      const mid = (from.x + to.x) / 2;
      const id = `${a}>${b}`;
      edges.push({ id, source, sourceHandle, target, targetHandle, data: { signalType: "ethernet", ...(bundleId ? { bundleId } : {}) } } as ConnectionEdge);
      const route = routes[id]?.map(([x, y]) => ({ x, y }));
      routedEdges[id] = { waypoints: route ? [from, ...route, to] : from.y === to.y ? [from, to] : [from, { x: mid, y: from.y }, { x: mid, y: to.y }, to] };
    }
    const all = { ...NONE, ...labels };
    const plan = planPortAddresses({
      nodes, edges, routedEdges, hiddenAdapterIds: new Set(), geometry: (id) => geo[id], cableLabels: () => all,
    });
    return { ...plan, routedEdges, text: (ref: string) => plan.addresses.find((a) => `${a.nodeId}/${a.handleId}` === ref)?.text ?? null };
  }

  const chip = (text: string) => estimateTextWidthPx(text, 9, "bold") + 8;
  const span = (x: number, dir: number, w: number): [number, number] => (dir > 0 ? [x, x + w] : dir < 0 ? [x - w, x] : [x - w / 2, x + w / 2]);
  const addressSpan = (a: PlacedAddress) => span(a.x + 6 * a.dir, a.dir, a.end - 6);

  it.each([
    [60, null, null], [100, "…201", "…101"], [125, "…200.201", "…200.101"],
    [160, "192.168.200.201", "192.168.200.101"],
  ])("facing devices %ipx apart keep one cable ID and shorten both addresses", (gap, left, right) => {
    const s = scene(
      [{ id: "a", x: 0, dir: 1, ips: ["192.168.200.201", "192.168.200.202"] }, { id: "b", x: W + gap, dir: -1, ips: ["192.168.200.101", "192.168.200.102"] }],
      [["a/p0", "b/p0"], ["a/p1", "b/p1"]], { cableId: "E001" });
    expect(s.text("a/p0")).toBe(left);
    expect(s.text("b/p0")).toBe(right);
    // Every row's ID stays on its own cable, so the row above can't hide it.
    expect(s.cables["a/p0>b/p0"].singleId!.y).toBe(48);
    expect(s.cables["a/p1>b/p1"].singleId!.y).toBe(64);
  });

  it("hides two different facing addresses that would shorten to the same text", () => {
    const pair = (l: string, r: string, gap: number) => {
      const s = scene([{ id: "a", x: 0, dir: 1, ips: [l] }, { id: "b", x: W + gap, dir: -1, ips: [r] }],
        [["a/p0", "b/p0"]], { cableId: "E001" });
      return [s.text("a/p0"), s.text("b/p0"), s.cables["a/p0>b/p0"].singleId?.y];
    };
    expect(pair("192.168.200.24", "192.168.100.24", 100)).toEqual([null, null, 48]);
    expect(pair("192.168.200.24", "192.168.100.24", 125)).toEqual(["…200.24", "…100.24", 48]);
    expect(pair("192.168.200.24", "192.168.200.24", 100)).toEqual(["…24", "…24", 48]); // really the same
  });

  it("nothing overlaps at any distance, straight or crossed, in either cable ID mode", () => {
    const pairs = [["192.168.200.201", "192.168.200.101"], ["DHCP", "10.0.0.2"], ["fe80::1ff:fe23:4567:890a", "10.10.10.10/24"], ["", "172.16.250.250"]];
    for (const [l, r] of pairs) for (const crossed of [false, true]) for (const midpoint of [false, true]) {
      for (const extra of [{}, { source: "SRC", target: "FOH L" }, { middle: "MID" }]) for (let gap = 20; gap <= 420; gap += 5) {
        const s = scene(
          [{ id: "a", x: 0, dir: 1, ips: [l, l] }, { id: "b", x: W + gap, dir: -1, ips: [r, r] }],
          crossed ? [["a/p0", "b/p1"], ["a/p1", "b/p0"]] : [["a/p0", "b/p0"], ["a/p1", "b/p1"]],
          { cableId: "E001", midpoint, ...extra });
        for (const y of [48, 64]) {
          const row = s.addresses.filter((a) => a.y === y).map(addressSpan);
          for (const c of Object.values(s.cables)) {
            const texts = { singleId: "E001", idSource: "E001", idTarget: "E001", source: "SRC", target: "FOH L", middle: "MID" };
            for (const [key, spot] of Object.entries(c)) {
              if (spot.y === y) row.push(span(spot.x, spot.dir, chip(texts[key as keyof typeof texts])));
            }
          }
          // Below this the cable's own labels don't fit even without any address.
          const addressed = s.addresses.some((a) => a.y === y);
          row.sort((p, q) => p[0] - q[0]);
          const label = `${l}|${r} gap=${gap} crossed=${crossed} mid=${midpoint} ${JSON.stringify(extra)}`;
          if (addressed) for (let i = 1; i < row.length; i++) expect(row[i][0], label).toBeGreaterThanOrEqual(row[i - 1][1] - 0.01);
          for (const a of s.addresses) {
            const [x1, x2] = addressSpan(a);
            expect(x1, label).toBeGreaterThanOrEqual(W + 9);
            expect(x2, label).toBeLessThanOrEqual(W + gap - 9);
          }
        }
      }
    }
  });

  it("keeps the user's midpoint offset on a short cable for as long as it fits", () => {
    const at = (gap: number, midOffset: number) => {
      const s = scene([{ id: "a", x: 0, dir: 1, ips: ["10.0.0.1"] }, { id: "b", x: W + gap, dir: -1, ips: ["10.0.0.2"] }],
        [["a/p0", "b/p0"]], { cableId: "E001", midpoint: true, midOffset });
      return s.cables["a/p0>b/p0"]?.singleId?.x ?? null;
    };
    expect(at(160, 10)).toBeNull(); // left to the ordinary midpoint placement
    const [x0, x10] = [at(120, 0) ?? W + 60, at(120, 60)!];
    expect(x10).toBeGreaterThan(x0); // clamped, not re-centred
  });

  it("shares a stub leg, or moves the cable ID past the tag when there's room there", () => {
    const a: Dev = { id: "a", x: 0, dir: 1, ips: ["192.168.200.201"] };
    const tag = (x: number) => ({ t: { x: W + x, y: 41, width: 80 } });
    const far = scene([a], [["a/p0", "t/l"]], { cableId: "E001" }, tag(STUB_GAP));
    expect(far.text("a/p0")).toBe("192.168.200.201");
    expect(far.cables["a/p0>t/l"].singleId).toEqual({ x: W + STUB_GAP + 80 + 4, y: 48, dir: 1 });

    const close = scene([a], [["a/p0", "t/l"]], { cableId: "E001" }, tag(32));
    expect(close.text("a/p0")).toBe("…201");

    const blocked = scene([a, { id: "b", x: W + STUB_GAP + 90, dir: 1, ips: [] }], [["a/p0", "t/l"]], { cableId: "E001" }, tag(STUB_GAP));
    expect(blocked.text("a/p0")).toBe("…201");
    expect(blocked.cables["a/p0>t/l"].singleId!.x).toBeLessThan(W + STUB_GAP - chip("E001"));
  });

  it("keeps labels moved past two facing stub tags apart", () => {
    for (let gap = 300; gap <= 440; gap += 4) {
      const x = W + gap;
      const s = scene([{ id: "a", x: 0, dir: 1, ips: ["192.168.200.201"] }, { id: "b", x, dir: -1, ips: ["192.168.200.101"] }],
        [["a/p0", "t/l"], ["b/p0", "u/r"]], { cableId: "E001" },
        { t: { x: W + STUB_GAP, y: 41, width: 80 }, u: { x: x - STUB_GAP - 80, y: 41, width: 80 } });
      const row = [
        ...s.addresses.map(addressSpan),
        ...Object.values(s.cables).flatMap((c) => (c.singleId ? [span(c.singleId.x, c.singleId.dir, chip("E001"))] : [])),
      ].sort((p, q) => p[0] - q[0]);
      for (let i = 1; i < row.length; i++) expect(row[i][0], `gap=${gap}`).toBeGreaterThanOrEqual(row[i - 1][1]);
    }
  });

  it("stops at a device that merely stands in the way", () => {
    const s = scene([{ id: "a", x: 0, dir: 1, ips: ["192.168.200.201"] }, { id: "b", x: W + 40, dir: 1, ips: ["1.1.1.1"] }], []);
    expect(s.text("a/p0")).toBe("…201");
  });

  it("puts the cable ID, then the end label, past the address on a long cable", () => {
    const s = scene([{ id: "a", x: 0, dir: 1, ips: ["10.0.0.1"] }, { id: "b", x: 900, dir: -1, ips: ["DHCP"] }],
      [["a/p0", "b/p0"]], { cableId: "E001", source: "SRC" });
    const { idSource, source, idTarget } = s.cables["a/p0>b/p0"];
    expect(idSource!.x).toBeGreaterThan(addressSpan(s.addresses[0])[1]);
    expect(source!.x).toBeGreaterThan(idSource!.x + chip("E001"));
    expect(idTarget).toMatchObject({ dir: -1, y: 48 });
  });

  describe("keeps every label on its own cable when the cable turns off early", () => {
    const FAR = 700;
    const srcY = [48, 64, 80];
    const tgtY = [48, 148, 248];
    // All three leave their ports, turn at 32px and run along y = `trunk`, through `via`.
    const shape = (trunk: number, via: [number, number][]) => Object.fromEntries(srcY.map((y, i) => [`a/p${i}>b${i}/p0`, [
      [W + 32, y], [W + 32, trunk], ...via, [FAR - 32, via.length ? via[via.length - 1][1] : trunk], [FAR - 32, tgtY[i]],
    ] as [number, number][]]));
    const separate = Object.fromEntries(srcY.map((y, i) => [`a/p${i}>b${i}/p0`,
      [[W + 80 - i * 16, y], [W + 80 - i * 16, 300 + i * 16], [FAR - 80 + i * 16, 300 + i * 16], [FAR - 80 + i * 16, tgtY[i]]] as [number, number][]]));
    const cases: [string, Record<string, [number, number][]>, string?][] = [
      ["plain", separate],
      ["bundled, trunk above the ports", shape(16, []), "b"],
      ["bundled, trunk below the ports", shape(140, []), "b"],
      ["bundled, trunk shaped by hand", shape(200, [[400, 200], [400, 120]]), "b"],
    ];
    for (const [name, routes, bundleId] of cases) it.each([
      ["an ID per end", { midpoint: false }], ["an ID per end and custom labels", { midpoint: false, source: "SRC", target: "FOH" }],
      ["one ID, moved onto the address", { midpoint: true, midOffset: -1000 }],
    ])(`${name}: %s`, (_, labels) => {
      const s = scene(
        [{ id: "a", x: 0, dir: 1, ips: ["192.168.200.201", "192.168.200.202", "DHCP"] },
          ...tgtY.map((y, i): Dev => ({ id: `b${i}`, x: FAR, y: y - 48, dir: -1, ips: ["10.0.0.2"] }))],
        srcY.map((__, i) => [`a/p${i}`, `b${i}/p0`]), { cableId: "E001", ...labels }, {}, routes, bundleId);
      const boxes = s.addresses.map((a) => [...addressSpan(a), a.y - 5, a.y + 5]);
      for (const [id, spots] of Object.entries(s.cables)) {
        const line = s.routedEdges[id].waypoints;
        for (const [key, spot] of Object.entries(spots)) {
          const [x1, x2] = span(spot.x, spot.dir, chip(key === "source" ? "SRC" : key === "target" ? "FOH" : "E001"));
          const x = (x1 + x2) / 2;
          expect(line.some((p, i) => i > 0
            && x >= Math.min(p.x, line[i - 1].x) - 0.1 && x <= Math.max(p.x, line[i - 1].x) + 0.1
            && spot.y >= Math.min(p.y, line[i - 1].y) - 0.1 && spot.y <= Math.max(p.y, line[i - 1].y) + 0.1), `${id} ${key}`).toBe(true);
          boxes.push([x1, x2, spot.y - 7.75, spot.y + 7.75]);
        }
      }
      expect(boxes.length).toBeGreaterThanOrEqual(9); // six addresses, and a label or more per cable
      boxes.forEach((p, i) => boxes.slice(i + 1).forEach((q) =>
        expect(p[0] < q[1] && p[1] > q[0] && p[2] < q[3] && p[3] > q[2], `${p} over ${q}`).toBe(false)));
    });
  });

  it("widens export bounds only for the nodes being exported", () => {
    const { addresses } = scene([{ id: "a", x: 0, dir: -1, ips: ["10.0.0.1"] }], []);
    const bounds = { x: 0, y: 5, width: 144, height: 50 };
    const wide = boundsWithPortAddresses(bounds, addresses, new Set(["a"]));
    expect(wide.x).toBeCloseTo(-4 - addresses[0].end);
    expect(wide.x + wide.width).toBeCloseTo(144);
    expect(boundsWithPortAddresses(bounds, addresses, new Set())).toEqual(bounds);
  });
});

describe("showPortAddresses is saved with the schematic", () => {
  beforeEach(() => {
    vi.resetModules();
    const backing: Record<string, string> = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => backing[k] ?? null,
      setItem: (k: string, v: string) => { backing[k] = v; },
      removeItem: (k: string) => { delete backing[k]; },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const blank: SchematicFile = { version: CURRENT_SCHEMA_VERSION, name: "Blank", nodes: [], edges: [] };

  it("round-trips through a file, is absent while off, and resets on opening a file without it", async () => {
    const { useSchematicStore } = await import("../store");
    const st = useSchematicStore.getState;
    expect(st().showPortAddresses).toBe(false);
    expect(JSON.parse(JSON.stringify(st().exportToJSON()))).not.toHaveProperty("showPortAddresses");

    st().setShowPortAddresses(true);
    const file = JSON.parse(JSON.stringify(st().exportToJSON()));
    st().importFromJSON(blank);
    expect(st().showPortAddresses).toBe(false);
    st().importFromJSON(file);
    expect(st().showPortAddresses).toBe(true);
  }, 20_000); // importing a fresh store is slow on a busy machine
});
