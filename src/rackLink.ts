import type { RackAccessory, RackData, RackDevicePlacement, SchematicNode, DeviceData } from "./types";
import { hasRackHeight, inferRackHeightU } from "./rackUtils";

export function getDevicesInRoom(roomId: string, nodes: SchematicNode[]): SchematicNode[] {
  return nodes.filter((n) => n.type === "device" && n.parentId === roomId);
}

export interface ProposalResult {
  placements: Omit<RackDevicePlacement, "id">[];
  /** Left out because their height isn't known, so neither is the space they need. */
  noHeight: SchematicNode[];
  /** Left out because no free run of U in this rack is tall enough. */
  noSpace: SchematicNode[];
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
  const occupiedSlots = new Set<number>();
  for (const p of existingPlacements) {
    if (p.rackId !== rack.id || p.face !== "front" || p.mountedOnShelfId) continue;
    const data = allNodes.find((n) => n.id === p.deviceNodeId)?.data as DeviceData | undefined;
    const hU = data ? inferRackHeightU(data) : 1;
    for (let u = p.uPosition; u < p.uPosition + hU; u++) occupiedSlots.add(u);
  }
  // Shelves, blanks and the like claim their U slots too.
  for (const a of accessories) {
    if (a.rackId !== rack.id || a.face !== "front") continue;
    for (let u = a.uPosition; u < a.uPosition + a.heightU; u++) occupiedSlots.add(u);
  }

  const sorted = [...roomDevices]
    .filter((n) => {
      const d = n.data as DeviceData;
      return d.deviceType !== "adapter" && !placedDeviceIds.has(n.id);
    })
    .sort((a, b) => ((a.data as DeviceData).label ?? "").localeCompare((b.data as DeviceData).label ?? ""));

  const placements: Omit<RackDevicePlacement, "id">[] = [];
  const noHeight: SchematicNode[] = [];
  const noSpace: SchematicNode[] = [];
  let uCursor = 1;
  const findRun = (from: number, hU: number): number | undefined => {
    for (let start = from; start + hU - 1 <= rack.heightU; start++) {
      let fits = true;
      for (let u = start; u < start + hU; u++) {
        if (occupiedSlots.has(u)) { fits = false; break; }
      }
      if (fits) return start;
    }
    return undefined;
  };

  for (const node of sorted) {
    const data = node.data as DeviceData;
    if (!hasRackHeight(data)) {
      noHeight.push(node);
      continue;
    }
    const hU = inferRackHeightU(data);
    // Next free run of hU units above the last device placed, else any gap left below it.
    const start = findRun(uCursor, hU) ?? findRun(1, hU);
    if (start === undefined) {
      noSpace.push(node);
      continue;
    }
    for (let u = start; u < start + hU; u++) occupiedSlots.add(u);
    placements.push({ rackId: rack.id, deviceNodeId: node.id, uPosition: start, face: "front" });
    uCursor = Math.max(uCursor, start + hU);
  }

  return { placements, noHeight, noSpace };
}

/** Toast text for an Auto-Populate run: what was placed, and why anything wasn't. */
export function describeProposal({ placements, noHeight, noSpace }: ProposalResult): string {
  if (!placements.length && !noHeight.length && !noSpace.length) return "No devices to place";
  return [
    `Placed ${placements.length}`,
    noHeight.length ? `${noHeight.length} skipped (no height data)` : null,
    noSpace.length ? `${noSpace.length} skipped (no full-width space left on the front)` : null,
  ].filter(Boolean).join(" · ");
}
