/** Owned / Need in the Devices report, split by room so the parts add up (#248). */
import { describe, it, expect } from "vitest";
import { buildDeviceReportCsv, computeDeviceReport, deviceReportFigureRows, groupDeviceReport } from "../deviceReport";
import { usedPerOwnedEntry } from "../ownedStock";
import type { OwnedGearItem, SchematicNode } from "../types";

const room = (id: string, label: string) =>
  ({ id, type: "room", position: { x: 0, y: 0 }, data: { label } }) as unknown as SchematicNode;
let seq = 0;
const dev = (parentId: string | undefined, data: Record<string, unknown> = {}) =>
  ({
    id: `d${++seq}`, type: "device", position: { x: 0, y: 0 }, parentId,
    data: { label: `Adapter ${seq}`, model: "Adapter", deviceType: "adapter", ports: [], ...data },
  }) as unknown as SchematicNode;
const own = (quantity: number, label = "Adapter", id?: string) =>
  ({ quantity, template: { id, label, deviceType: "adapter", ports: [] } }) as unknown as OwnedGearItem;

const lines = (nodes: SchematicNode[], gear: OwnedGearItem[]) =>
  [...groupDeviceReport(computeDeviceReport(nodes, gear)).values()]
    .map((g) => ({ room: g.row.room, count: g.count, owned: g.owned, need: g.need }));

const rooms = [room("a", "Zeta"), room("b", "Alpha")];
const twoAndTwo = [...rooms, dev("a"), dev("b"), dev("a"), dev("b")];

describe("Devices report owned stock (#248)", () => {
  it("the issue's case: 2 + 2 devices, none owned, need 2 + 2", () => {
    expect(lines(twoAndTwo, [])).toEqual([
      { room: "Zeta", count: 2, owned: 0, need: 2 },
      { room: "Alpha", count: 2, owned: 0, need: 2 },
    ]);
  });

  it("uses stock up in the order the rooms appear in the report", () => {
    expect(lines(twoAndTwo, [own(3)])).toEqual([
      { room: "Zeta", count: 2, owned: 2, need: 0 },
      { room: "Alpha", count: 2, owned: 1, need: 1 },
    ]);
  });

  it("devices in no room take their turn where the report lists them", () => {
    const nodes = [...rooms, dev("a"), dev(undefined), dev("b")];
    expect(lines(nodes, [own(2)])).toEqual([
      { room: "Zeta", count: 1, owned: 1, need: 0 },
      { room: "", count: 1, owned: 1, need: 0 },
      { room: "Alpha", count: 1, owned: 0, need: 1 },
    ]);
  });

  it("the parts add up to the model's totals for any amount owned", () => {
    for (let owned = 0; owned <= 7; owned++) {
      const parts = lines(twoAndTwo, owned ? [own(owned)] : []);
      expect(parts.reduce((n, p) => n + p.need, 0), `need, ${owned} owned`).toBe(Math.max(4 - owned, 0));
      expect(parts.reduce((n, p) => n + p.owned, 0), `owned, ${owned} owned`).toBe(owned);
    }
  });

  it("a model that takes several lines in one room is not counted on each", () => {
    // Renamed devices with no model: one stock item, but each name is its own line.
    const nodes = [room("a", "A"), ...["FOH", "MON"].map((label) => dev("a", { label, model: undefined, baseLabel: "Adapter" }))];
    expect(lines(nodes, [own(1)]).map((l) => l.need)).toEqual([0, 1]);
  });

  it("shows each figure once on screen, whatever the sort or filter, matching the CSV", () => {
    const rows = computeDeviceReport(twoAndTwo, [own(1)]);
    const groups = groupDeviceReport(rows);
    for (const shown of [rows, [...rows].reverse()]) {
      const figureRows = deviceReportFigureRows(shown);
      const total = shown.filter((r) => figureRows.get(r.groupKey) === r)
        .reduce((n, r) => n + groups.get(r.groupKey)!.need, 0);
      expect(total).toBe(3);
    }
    expect(buildDeviceReportCsv(rows, true)).toBe([
      "Qty,Device,Manufacturer,Model #,Type,Room,Ports,Owned,Need,Unit Cost,Extended Cost",
      "2,Adapter,,,adapter,Zeta,0,1,1,,",
      "2,Adapter,,,adapter,Alpha,0,0,2,,",
    ].join("\n"));
  });

  it("the CSV keeps its columns and cost total with and without the owned columns", () => {
    const rows = computeDeviceReport([dev(undefined, { unitCost: 10, manufacturer: "A, B" })], [own(1)]);
    expect(buildDeviceReportCsv(rows, false).split("\n").slice(1)).toEqual([
      '1,Adapter,"A, B",,adapter,,0,10.00,10.00', ",,,,,,,TOTAL,10.00",
    ]);
    expect(buildDeviceReportCsv(rows, true).split("\n")[2]).toBe(",,,,,,,,,TOTAL,10.00");
  });
});

describe("Owned Gear pane (#248)", () => {
  it("two entries for one model don't each count every placed device", () => {
    const gear = [own(2, "Adapter", "lib"), own(1, "Adapter", "copy"), own(5, "Other", "x")];
    const used = usedPerOwnedEntry(gear, new Map([["||Adapter", 4]]));
    expect(gear.map((g) => used.get(g))).toEqual([2, 2, 0]);
    const covered = usedPerOwnedEntry(gear, new Map([["||Adapter", 2]]));
    expect(gear.map((g) => covered.get(g))).toEqual([2, 0, 0]);
  });
});
