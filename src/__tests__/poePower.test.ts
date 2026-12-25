/** PoE is counted once: wall power at the source, heat at the device that uses it (#404). */
import { describe, it, expect } from "vitest";
import { computeDevicePower } from "../poePower";
import { computePowerReport, buildPowerReportCsv } from "../powerReport";
import { computePoeBudget } from "../networkReport";
import { computeRackStats } from "../rackStats";
import type { ConnectionEdge, DeviceData, Port, RackData, RackDevicePlacement, SchematicNode } from "../types";

const device = (id: string, data: Record<string, unknown>, ports: Partial<Port>[] = [{}, {}, {}]): SchematicNode =>
  ({
    id, type: "device", position: { x: 0, y: 0 },
    data: {
      label: id, model: id, deviceType: "custom", ...data,
      ports: ports.map((p, i) => ({ id: `${id}-${i}`, label: `P${i}`, signalType: "ethernet", direction: "bidirectional", connectorType: "rj45", ...p })),
    },
  }) as unknown as SchematicNode;
const mains: Partial<Port> = { signalType: "power", direction: "input", connectorType: "iec" };
const link = (a: string, b: string, signalType = "ethernet"): ConnectionEdge => {
  const [s, t] = [a, b].map((h) => h.slice(0, h.lastIndexOf("-")));
  return { id: `${a}>${b}`, source: s, sourceHandle: a, target: t, targetHandle: b, data: { signalType } } as unknown as ConnectionEdge;
};
const btu = (w: number) => Math.round(w * 3.412);
const heat = (nodes: SchematicNode[], edges: ConnectionEdge[]) =>
  Object.fromEntries([...computeDevicePower(nodes, edges)].map(([id, p]) => [id, p.thermal?.value ?? 0]));
const wall = (nodes: SchematicNode[], edges: ConnectionEdge[]) =>
  Object.fromEntries([...computeDevicePower(nodes, edges)].map(([id, p]) => [id, p.wallW]));

describe("computeDevicePower", () => {
  // The example in the request: the lights' power is drawn in the rack room, their heat is in the hall.
  it("puts the power at the switch and the heat at the device", () => {
    const nodes = [device("sw", { powerDrawW: 100, poeBudgetW: 600 }), device("lamp", { powerDrawW: 30, poeDrawW: 30 })];
    const edges = [link("sw-0", "lamp-0")];
    expect(wall(nodes, edges)).toEqual({ sw: 130, lamp: 0 });
    expect(heat(nodes, edges)).toEqual({ sw: btu(100), lamp: btu(30) });
  });

  it("takes the budget off a listed maximum that includes it, for power and heat", () => {
    const sw = { powerDrawW: 443.5, poeBudgetW: 375 };
    const cam = device("cam", { poeDrawW: 13 });
    const edges = [link("sw-0", "cam-0")];
    expect(wall([device("sw", sw), cam], edges).sw).toBe(81.5);
    expect(heat([device("sw", { ...sw, thermalBtuh: 1513 }), cam], edges).sw).toBe(btu(68.5));
    // A heat figure below the budget is the switch's own, and stays.
    expect(heat([device("sw", { ...sw, thermalBtuh: 490.7 }), cam], edges).sw).toBe(490.7);
  });

  it("does not read a device whose listed draw equals its budget as using nothing", () => {
    expect(wall([device("sw", { powerDrawW: 67, poeBudgetW: 67 })], []).sw).toBe(67);
  });

  it("leaves a device alone when no source with a budget feeds it", () => {
    const cam = device("cam", { powerDrawW: 12, poeDrawW: 13 });
    expect(wall([cam], []).cam).toBe(12);
    const plain = device("sw", { deviceType: "network-switch", powerDrawW: 20 });
    expect(wall([plain, cam], [link("sw-0", "cam-0")])).toEqual({ sw: 20, cam: 12 });
  });

  it("leaves a device on its own supply alone, wired or not", () => {
    const sw = device("sw", { powerDrawW: 50, poeBudgetW: 400 });
    // An amplifier with a PoE control port, its mains cable not drawn.
    const amp = device("amp", { powerDrawW: 336, poeDrawW: 13 }, [{}, mains]);
    expect(wall([sw, amp], [link("sw-0", "amp-0")])).toEqual({ sw: 50, amp: 336 });
    // A camera with a PoE figure on its port, but its power input wired.
    const cam = device("cam", { powerDrawW: 24 }, [{ poeDrawW: 25 }, mains]);
    const psu = device("psu", {}, [{ ...mains, direction: "output" }]);
    expect(wall([sw, cam, psu], [link("sw-0", "cam-0"), link("psu-0", "cam-1", "power")])).toEqual({ sw: 50, cam: 24, psu: 0 });
    // The same camera with nothing on that input runs on PoE.
    expect(wall([sw, cam], [link("sw-0", "cam-0")])).toEqual({ sw: 75, cam: 0 });
  });

  it("follows a chain: a switch running on PoE passes heat on, and none of it is lost", () => {
    const nodes = [
      device("root", { powerDrawW: 40, poeBudgetW: 200 }),
      device("mid", { powerDrawW: 20, poeDrawW: 20, poeBudgetW: 60 }), device("cam", { poeDrawW: 8 }),
    ];
    const edges = [link("root-0", "mid-0"), link("mid-1", "cam-0")];
    expect(wall(nodes, edges)).toEqual({ root: 60, mid: 0, cam: 0 });
    expect(heat(nodes, edges)).toEqual({ root: btu(40), mid: btu(12), cam: btu(8) });
  });

  it("adds what a PoE-powered switch passes on when its own figure can't cover it", () => {
    const nodes = [
      device("root", { powerDrawW: 40, poeBudgetW: 200 }), device("mid", { poeDrawW: 5, poeBudgetW: 46 }, [{}, {}, {}, {}]),
      ...["a", "b", "c"].map((id) => device(id, { poeDrawW: 13 })),
    ];
    const edges = [link("root-0", "mid-0"), link("mid-1", "a-0"), link("mid-2", "b-0"), link("mid-3", "c-0")];
    expect(wall(nodes, edges).root).toBe(84);
    expect(heat(nodes, edges)).toMatchObject({ root: btu(40), mid: btu(5), a: btu(13) });
    expect(computePoeBudget(nodes, edges).map((r) => r.loadW)).toEqual([44, 39]);
  });

  it("keeps the listed figures of devices that only seem to power each other", () => {
    const sw = (id: string) => device(id, { powerDrawW: 20, poeDrawW: 25, poeBudgetW: 46 });
    expect(wall([sw("a"), sw("b")], [link("a-0", "b-0")])).toEqual({ a: 20, b: 20 });
    // The core switch has no budget, and the camera's library entry has one it shouldn't.
    const nodes = [
      device("core", { deviceType: "network-switch", powerDrawW: 40 }), sw("mid"),
      device("cam", { powerDrawW: 18, poeDrawW: 18, poeBudgetW: 18 }),
    ];
    expect(wall(nodes, [link("core-0", "mid-0"), link("mid-1", "cam-0")])).toEqual({ core: 40, mid: 20, cam: 18 });
  });

  it("runs a PTZ camera with a DC option on PoE", () => {
    const nodes = [device("sw", { powerDrawW: 50, poeBudgetW: 400 }), device("cam", { powerDrawW: 132, poeDrawW: 71 }, [{}, mains])];
    expect(wall(nodes, [link("sw-0", "cam-0")])).toEqual({ sw: 121, cam: 0 });
  });

  it("reads PoE watts on many switch ports as supply, not draw", () => {
    const poe = { poeDrawW: 30 };
    const nodes = [device("core", { powerDrawW: 50, poeBudgetW: 400 }), device("sw", { deviceType: "network-switch", powerDrawW: 9 }, [poe, poe, poe, poe])];
    expect(wall(nodes, [link("core-0", "sw-0")])).toEqual({ core: 50, sw: 9 });
  });

  it("leaves a device on an injector marked as a cable accessory at its own figure", () => {
    const nodes = [device("inj", { poeBudgetW: 30, isCableAccessory: true }), device("cam", { powerDrawW: 12, poeDrawW: 12 })];
    expect(computePowerReport(nodes, [link("inj-0", "cam-0")]).totalPowerW).toBe(12);
  });
});

describe("Power report and rack totals with PoE", () => {
  const room = (id: string): SchematicNode => ({ id, type: "room", position: { x: 0, y: 0 }, data: { label: id } }) as unknown as SchematicNode;
  const inRoom = (n: SchematicNode, parentId: string) => ({ ...n, parentId }) as SchematicNode;
  const nodes = [
    room("Rack Room"), room("Hall"),
    inRoom(device("sw", { powerDrawW: 100, poeBudgetW: 600 }, [{}, {}, mains]), "Rack Room"),
    inRoom(device("lamp", { powerDrawW: 30, poeDrawW: 30 }), "Hall"),
    device("pdu", { powerCapacityW: 1000 }, [{ ...mains, direction: "output" }]),
  ];
  const edges = [link("sw-0", "lamp-0"), link("pdu-0", "sw-2", "power")];

  it("totals once, loads the distro with the PoE, and splits power and heat by room", () => {
    const r = computePowerReport(nodes, edges);
    expect(r.totalPowerW).toBe(130);
    expect(r.distros[0].loadW).toBe(130);
    expect(r.unconnectedPowerW).toBe(0);
    expect(r.rooms).toEqual([
      { room: "Hall", powerW: 0, thermalBtuh: btu(30) },
      { room: "Rack Room", powerW: 130, thermalBtuh: btu(100) },
    ]);
    const csv = buildPowerReportCsv(r, "x", "d");
    expect(csv).toContain("Runs on 30W of PoE");
    expect(csv).toContain("Includes 30W of PoE for other devices");
  });

  it("gives a rack the same figures", () => {
    const map = new Map(nodes.map((n) => [n.id, n.data as DeviceData]));
    const rack = { id: "r", heightU: 12 } as RackData;
    const at = ["sw", "lamp"].map((id, i) => ({ id, rackId: "r", deviceNodeId: id, uPosition: i + 1, face: "front" })) as unknown as RackDevicePlacement[];
    const stats = computeRackStats(rack, at, [], map, computeDevicePower(nodes, edges));
    expect(stats.powerW).toBe(130);
    expect(stats.thermalBtuh).toBe(btu(100) + btu(30));
  });
});
