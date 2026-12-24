import type { RackAccessory, RackData, RackDevicePlacement, RackElevationPage, SchematicNode, SchematicPage, DeviceData } from "./types";
import { hasRackHeight, inferRackForm, inferRackHeightU, MM_PER_U, shelfFootprintMm } from "./rackUtils";

export function getDevicesInRoom(roomId: string, nodes: SchematicNode[]): SchematicNode[] {
  return nodes.filter((n) => n.type === "device" && n.parentId === roomId);
}

type RackContents = Pick<RackElevationPage, "placements" | "accessories">;
type DeviceLookup = (deviceNodeId: string) => DeviceData | undefined;
type HalfRackSide = "left" | "right";

export const TOO_WIDE_FOR_RACK = "Device is too wide to fit in this rack — can't be racked.";

/** Is a run of U free on one face of a rack? A half-rack side only competes with full-width
 *  items and the same side. */
export function isRackRunFree(
  page: RackContents,
  rack: RackData,
  deviceOf: DeviceLookup,
  run: { uPosition: number; heightU: number; face: "front" | "rear"; halfRackSide?: HalfRackSide },
  exclude: { placementId?: string; accessoryId?: string } = {},
): boolean {
  const { uPosition, heightU, face, halfRackSide } = run;
  const newTop = uPosition + heightU - 1;
  if (uPosition < 1 || newTop > rack.heightU) return false;

  for (const p of page.placements) {
    if (p.rackId !== rack.id || p.face !== face) continue;
    if (exclude.placementId && p.id === exclude.placementId) continue;
    // Shelf-mounted devices are passengers — the shelf already claims its U slots
    if (p.mountedOnShelfId) continue;
    const device = deviceOf(p.deviceNodeId);
    const pTop = p.uPosition + (device ? inferRackHeightU(device) : 1) - 1;
    if (p.uPosition <= newTop && uPosition <= pTop) {
      // Only the two halves of a rack can share a U
      if (!p.halfRackSide || !halfRackSide || p.halfRackSide === halfRackSide) return false;
    }
  }
  for (const a of page.accessories) {
    if (a.rackId !== rack.id || a.face !== face) continue;
    if (exclude.accessoryId && a.id === exclude.accessoryId) continue;
    if (a.uPosition <= newTop && uPosition <= a.uPosition + a.heightU - 1) return false;
  }
  return true;
}

/**
 * Racked devices that grew into U they can't have, one readable line each: another device or
 * accessory is there, or the rack ends. Nothing is moved; a template update can raise a height
 * without anybody looking at the rack, so this is what tells the user.
 */
export function rackHeightClashes(pages: SchematicPage[], before: DeviceLookup, after: DeviceLookup): string[] {
  const rackPages = pages.filter((p): p is RackElevationPage => p.type === "rack-elevation");
  return rackPages.flatMap((page) => page.placements.flatMap((pl) => {
    const was = before(pl.deviceNodeId), now = after(pl.deviceNodeId);
    const rack = page.racks.find((r) => r.id === pl.rackId);
    if (pl.mountedOnShelfId || !was || !now || !rack) return [];
    const heightU = inferRackHeightU(now);
    const where = `${rack.label}${rackPages.length > 1 ? ` (${page.label})` : ""}`;
    for (let u = pl.uPosition + inferRackHeightU(was); u < pl.uPosition + heightU; u++) {
      if (u > rack.heightU) return [`${now.label} at ${heightU}U goes past the top of ${where}`];
      if (!isRackRunFree(page, rack, after, { uPosition: u, heightU: 1, face: pl.face, halfRackSide: pl.halfRackSide }, { placementId: pl.id })) {
        return [`${now.label} at ${heightU}U needs U${u} in ${where}, which is taken`];
      }
    }
    return [];
  }));
}

/** One line for the clashes a template update left behind; null if none. */
export function rackClashMessage(clashes: string[]): string | null {
  if (clashes.length === 0) return null;
  const more = clashes.length > 3 ? `; and ${clashes.length - 3} more` : "";
  return `The new height doesn't fit in the rack, and nothing was moved: ${clashes.slice(0, 3).join("; ")}${more}`;
}

export interface RackSlot {
  uPosition: number;
  heightU: number;
  halfRackSide?: HalfRackSide;
  valid: boolean;
  /** How the device will mount: directly, on a new 1U shelf, or not at all. */
  mode: "direct" | "shelf-only" | "oversize";
}

/** Where a device mounts when aimed at a U: the one rule, by Rack Form, behind dragging a
 *  device in, Place in Rack and Auto-Populate. */
export function rackSlotAt(
  device: DeviceData | undefined,
  rack: RackData,
  aimedU: number,
  /** Height the caller shows for the device. */
  deviceHeightU: number,
  preferredSide: HalfRackSide,
  isFree: (uPosition: number, heightU: number, halfRackSide?: HalfRackSide) => boolean,
): RackSlot {
  const form = device ? inferRackForm(device) : "unknown";
  const clamp = (h: number) => Math.max(1, Math.min(aimedU, rack.heightU - h + 1));
  if (form === "oversize") return { uPosition: clamp(1), heightU: 1, valid: false, mode: "oversize" };
  if (form === "shelf-only") {
    // Auto-shelf is always 1U; check the slot for a 1U fit, not the device's inferred U height.
    const uPosition = clamp(1);
    return { uPosition, heightU: 1, valid: isFree(uPosition, 1), mode: "shelf-only" };
  }
  const heightU = deviceHeightU;
  const uPosition = clamp(heightU);
  if (form === "half") {
    const other: HalfRackSide = preferredSide === "left" ? "right" : "left";
    const preferredOk = isFree(uPosition, heightU, preferredSide);
    const valid = preferredOk || isFree(uPosition, heightU, other);
    return { uPosition, heightU, valid, mode: "direct", halfRackSide: preferredOk ? preferredSide : other };
  }
  return { uPosition, heightU, valid: isFree(uPosition, heightU), mode: "direct" };
}

/** U rows reached by something standing `topMm` above a shelf's surface. A few mm over a
 *  whole U is slack, not another row. */
const shelfReachU = (topMm: number): number => Math.max(1, Math.ceil(topMm / MM_PER_U - 0.1));

/** U rows a device going on a new shelf needs: the shelf's own, plus any it stands up into. */
const newShelfReachU = (device: DeviceData): number => shelfReachU(device.heightMm ?? MM_PER_U);

/** Why Place in Rack found no slot, with the U the device really needs. */
export function noRackSpaceMessage(rack: RackData, device: DeviceData): string {
  if (inferRackForm(device) !== "shelf-only") return `No space in ${rack.label} for ${inferRackHeightU(device)}U device`;
  const needU = newShelfReachU(device);
  return `No space in ${rack.label}: ${device.label} needs ${needU}U, ${needU > 1 ? "a shelf plus the space above it" : "for a shelf"}`;
}

/**
 * Pick a front slot for a device nobody aimed (Place in Rack, Auto-Populate). A half-rack
 * device fills an open bay beside another one first. Otherwise the lowest slot from `fromU`
 * up, then any gap below it. A device on a shelf can stand taller than the shelf, so unlike a
 * drag this also keeps clear of what stands on shelves, and leaves room above a new one.
 */
export function findRackSlot(
  page: RackContents,
  rack: RackData,
  device: DeviceData,
  deviceOf: DeviceLookup,
  fromU = 1,
): RackSlot | undefined {
  const reached = new Set<number>();
  for (const p of page.placements) {
    if (p.rackId !== rack.id || p.face !== "front" || !p.mountedOnShelfId) continue;
    const shelf = page.accessories.find((a) => a.id === p.mountedOnShelfId);
    const dd = deviceOf(p.deviceNodeId);
    if (!shelf || !dd) continue;
    const reach = shelfReachU((p.shelfOffsetMm?.y ?? 0) + shelfFootprintMm(p, dd).hMm);
    for (let i = 0; i < reach; i++) reached.add(shelf.uPosition + i);
  }
  const isFree = (uPosition: number, heightU: number, halfRackSide?: HalfRackSide) => {
    for (let u = uPosition; u < uPosition + heightU; u++) if (reached.has(u)) return false;
    return isRackRunFree(page, rack, deviceOf, { uPosition, heightU, face: "front", halfRackSide });
  };
  const deviceHeightU = inferRackHeightU(device);
  const slotAt = (u: number): RackSlot | undefined => {
    const slot = rackSlotAt(device, rack, u, deviceHeightU, "left", isFree);
    if (!slot.valid || slot.uPosition !== u) return undefined;
    if (slot.mode === "shelf-only" && !isFree(u, newShelfReachU(device))) return undefined;
    return slot;
  };

  if (inferRackForm(device) === "half") {
    for (let u = 1; u <= rack.heightU; u++) {
      const slot = slotAt(u);
      if (slot && !isFree(u, slot.heightU)) return slot; // the other bay is what's in use
    }
  }
  for (let u = fromU; u <= rack.heightU; u++) {
    const slot = slotAt(u);
    if (slot) return slot;
  }
  for (let u = 1; u < Math.min(fromU, rack.heightU + 1); u++) {
    const slot = slotAt(u);
    if (slot) return slot;
  }
  return undefined;
}

export interface ProposalResult {
  placements: Omit<RackDevicePlacement, "id">[];
  /** Left out because their height isn't known, so neither is the space they need. */
  noHeight: SchematicNode[];
  /** Left out because this rack's front has no slot of their height and width free. */
  noSpace: SchematicNode[];
  /** Left out because they are wider than a rack. */
  tooWide: SchematicNode[];
}

export function proposeRackPlacements(
  rack: RackData,
  roomDevices: SchematicNode[],
  existingPlacements: RackDevicePlacement[],
  /** Every device in the schematic: the rack can hold devices from other rooms (#461). */
  allNodes: SchematicNode[],
  accessories: RackAccessory[] = [],
): ProposalResult {
  const placedDeviceIds = new Set(existingPlacements.map((p) => p.deviceNodeId));
  const deviceData = new Map(allNodes.map((n) => [n.id, n.data as DeviceData]));
  const deviceOf: DeviceLookup = (id) => deviceData.get(id);
  // The rack as it fills up, so each device sees the ones proposed before it.
  const contents = { placements: [...existingPlacements], accessories: [...accessories] };

  const sorted = [...roomDevices]
    .filter((n) => {
      const d = n.data as DeviceData;
      return d.deviceType !== "adapter" && !placedDeviceIds.has(n.id);
    })
    .sort((a, b) => ((a.data as DeviceData).label ?? "").localeCompare((b.data as DeviceData).label ?? ""));

  const placements: Omit<RackDevicePlacement, "id">[] = [];
  const noHeight: SchematicNode[] = [];
  const noSpace: SchematicNode[] = [];
  const tooWide: SchematicNode[] = [];
  let uCursor = 1;

  for (const node of sorted) {
    const data = node.data as DeviceData;
    if (!hasRackHeight(data)) {
      noHeight.push(node);
      continue;
    }
    if (inferRackForm(data) === "oversize") {
      tooWide.push(node);
      continue;
    }
    const slot = findRackSlot(contents, rack, data, deviceOf, uCursor);
    if (!slot) {
      noSpace.push(node);
      continue;
    }
    const placement: Omit<RackDevicePlacement, "id"> = {
      rackId: rack.id,
      deviceNodeId: node.id,
      uPosition: slot.uPosition,
      face: "front",
      ...(slot.halfRackSide ? { halfRackSide: slot.halfRackSide } : {}),
    };
    placements.push(placement);
    const id = `proposed-${node.id}`;
    if (slot.mode === "shelf-only") {
      contents.accessories.push({ id, rackId: rack.id, type: "shelf", uPosition: slot.uPosition, heightU: 1, face: "front" });
      contents.placements.push({ ...placement, id, mountedOnShelfId: id });
    } else {
      contents.placements.push({ ...placement, id });
    }
    uCursor = Math.max(uCursor, slot.uPosition + slot.heightU);
  }

  return { placements, noHeight, noSpace, tooWide };
}

/** Toast text for an Auto-Populate run: what was placed, and why anything wasn't. */
export function describeProposal({ placements, noHeight, noSpace, tooWide }: ProposalResult): string {
  const noHalf = noSpace.filter((n) => inferRackForm(n.data as DeviceData) === "half").length;
  const noShelf = noSpace.filter((n) => inferRackForm(n.data as DeviceData) === "shelf-only").length;
  const noFull = noSpace.length - noHalf - noShelf;
  if (!placements.length && !noHeight.length && !noSpace.length && !tooWide.length) return "No devices to place";
  return [
    `Placed ${placements.length}`,
    noHeight.length ? `${noHeight.length} skipped (no height data)` : null,
    noFull ? `${noFull} skipped (no full-width space left on the front)` : null,
    noHalf ? `${noHalf} skipped (no half-width space left on the front)` : null,
    noShelf ? `${noShelf} skipped (no space on the front for a shelf and the device on it)` : null,
    tooWide.length ? `${tooWide.length} skipped (too wide for a rack)` : null,
  ].filter(Boolean).join(" · ");
}
