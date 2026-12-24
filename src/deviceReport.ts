/** The Reports window's Devices report: its rows, their room figures, and the CSV. Pure. */
import { inventoryKeyFromDeviceData } from "./inventoryKey";
import { ownedStockCounts, shareOwnedStock } from "./ownedStock";
import { csvRow, getRoomLabel } from "./packList";
import type { DeviceData, OwnedGearItem, SchematicNode } from "./types";

export interface DeviceReportRow {
  nodeId: string;
  label: string;
  shortName: string;
  deviceType: string;
  manufacturer: string;
  model: string;
  modelNumber: string;
  room: string;
  portCount: number;
  unitCost: number;
  color: string;
  /** This one device's share of the owned stock; read the figures off its group. */
  ownedShare: number;
  needShare: number;
  /** Devices that share one quantity line: the same device in the same room. */
  groupKey: string;
}

/** One quantity line: a device model in one room. */
export interface DeviceReportGroup {
  row: DeviceReportRow;
  count: number;
  owned: number;
  need: number;
}

export function computeDeviceReport(nodes: SchematicNode[], ownedGear: OwnedGearItem[]): DeviceReportRow[] {
  const devices: { nodeId: string; data: DeviceData; room: string; inventoryKey: string }[] = [];
  for (const node of nodes) {
    if (node.type !== "device") continue;
    const data = node.data as DeviceData;
    if (data.isCableAccessory) continue;
    devices.push({
      nodeId: node.id,
      data,
      room: getRoomLabel(nodes, node.parentId),
      inventoryKey: inventoryKeyFromDeviceData(data),
    });
  }
  const shares = shareOwnedStock(devices, ownedStockCounts(ownedGear));
  return devices.map(({ nodeId, data, room }, i) => {
    const manufacturer = data.manufacturer ?? "";
    const model = data.model ?? data.label;
    return {
      nodeId,
      label: data.label,
      shortName: data.shortName ?? "",
      deviceType: data.deviceType,
      manufacturer,
      model,
      modelNumber: data.modelNumber ?? "",
      room,
      portCount: data.ports.length,
      unitCost: data.unitCost ?? 0,
      color: data.color ?? "#6366f1",
      ownedShare: shares[i].owned,
      needShare: shares[i].need,
      groupKey: `${model}|${manufacturer}|${data.deviceType}|${room}`,
    };
  });
}

/** The report's quantity lines, by group key, in the order they first appear. */
export function groupDeviceReport(rows: readonly DeviceReportRow[]): Map<string, DeviceReportGroup> {
  const grouped = new Map<string, DeviceReportGroup>();
  for (const row of rows) {
    const group = grouped.get(row.groupKey);
    if (group) {
      group.count++;
      group.owned += row.ownedShare;
      group.need += row.needShare;
    } else {
      grouped.set(row.groupKey, { row, count: 1, owned: row.ownedShare, need: row.needShare });
    }
  }
  return grouped;
}

/** The device each group's Owned / Need is shown on: its first in the order on screen. The
 *  table has a row per device, so repeating the figure would read as that many times over. */
export function deviceReportFigureRows(rows: readonly DeviceReportRow[]): Map<string, DeviceReportRow> {
  const first = new Map<string, DeviceReportRow>();
  for (const row of rows) if (!first.has(row.groupKey)) first.set(row.groupKey, row);
  return first;
}

/** The Devices CSV (without a BOM; the download adds it). */
export function buildDeviceReportCsv(rows: readonly DeviceReportRow[], showInventoryColumns: boolean): string {
  const groups = [...groupDeviceReport(rows).values()];
  const inventory = (cells: string[]) => (showInventoryColumns ? cells : []);
  const lines = [
    csvRow([
      "Qty", "Device", "Manufacturer", "Model #", "Type", "Room", "Ports",
      ...inventory(["Owned", "Need"]), "Unit Cost", "Extended Cost",
    ]),
  ];
  let totalCost = 0;
  for (const { row: r, count, owned, need } of groups) {
    const extCost = r.unitCost > 0 ? r.unitCost * count : 0;
    totalCost += extCost;
    lines.push(csvRow([
      String(count), r.model, r.manufacturer, r.modelNumber, r.deviceType, r.room, String(r.portCount),
      ...inventory([String(owned), String(need)]),
      r.unitCost > 0 ? r.unitCost.toFixed(2) : "",
      extCost > 0 ? extCost.toFixed(2) : "",
    ]));
  }
  if (totalCost > 0) {
    lines.push(csvRow(["", "", "", "", "", "", "", ...inventory(["", ""]), "TOTAL", totalCost.toFixed(2)]));
  }
  return lines.join("\n");
}
