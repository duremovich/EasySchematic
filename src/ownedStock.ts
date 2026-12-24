/**
 * Sharing owned stock out over the places that use it, so figures that are shown in parts
 * (per room in the Devices report, per entry in the Owned Gear pane) add up to the model's
 * true total instead of repeating it on every part (#248). Pure.
 */
import { inventoryKeyFromTemplate } from "./inventoryKey";
import type { OwnedGearItem } from "./types";

/** Owned quantity per inventory key. */
export function ownedStockCounts(ownedGear: readonly OwnedGearItem[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of ownedGear) {
    const key = inventoryKeyFromTemplate(item.template);
    counts.set(key, (counts.get(key) ?? 0) + item.quantity);
  }
  return counts;
}

export interface DeviceShare {
  owned: number;
  need: number;
}

/**
 * Each device's share of its model's owned stock. Stock is used up room by room, in the
 * order the rooms first appear in `devices`; a device it doesn't stretch to is one to get.
 * Stock beyond what is placed stays with the last device. Summed over any grouping that
 * keeps a model together, owned is what is owned and need is max(used - owned, 0).
 * Returned in the order of `devices`.
 */
export function shareOwnedStock(
  devices: readonly { inventoryKey: string; room: string }[],
  owned: ReadonlyMap<string, number>,
): DeviceShare[] {
  const byRoom = new Map<string, number[]>();
  devices.forEach((d, i) => {
    const indexes = byRoom.get(d.room);
    if (indexes) indexes.push(i);
    else byRoom.set(d.room, [i]);
  });
  const left = new Map(owned);
  const last = new Map<string, number>();
  const shares: DeviceShare[] = devices.map(() => ({ owned: 0, need: 0 }));
  for (const i of [...byRoom.values()].flat()) {
    const key = devices[i].inventoryKey;
    const stock = left.get(key) ?? 0;
    shares[i] = stock > 0 ? { owned: 1, need: 0 } : { owned: 0, need: 1 };
    if (stock > 0) left.set(key, stock - 1);
    last.set(key, i);
  }
  for (const [key, i] of last) shares[i].owned += left.get(key) ?? 0;
  return shares;
}

/**
 * How many placed devices each owned-gear entry accounts for. Two entries can describe the
 * same model (a library device and a custom copy of it): each takes what it covers in list
 * order and the last one takes the rest, so no device is counted against both.
 */
export function usedPerOwnedEntry(
  ownedGear: readonly OwnedGearItem[],
  usedCounts: ReadonlyMap<string, number>,
): Map<OwnedGearItem, number> {
  const left = new Map(usedCounts);
  const lastEntry = new Map(ownedGear.map((item) => [inventoryKeyFromTemplate(item.template), item]));
  const used = new Map<OwnedGearItem, number>();
  for (const item of ownedGear) {
    const key = inventoryKeyFromTemplate(item.template);
    const remaining = left.get(key) ?? 0;
    const share = lastEntry.get(key) === item ? remaining : Math.min(remaining, item.quantity);
    used.set(item, share);
    left.set(key, remaining - share);
  }
  return used;
}
