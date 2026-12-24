/** Turning Cable Schedule edits into connection patches, and its column preference. Pure. */
import { withSegmentOverride } from "./patchCircuits";
import type { CableScheduleRow } from "./cableSchedule";
import type { ConnectionData, ConnectionEdge } from "./types";

export interface CableScheduleCellEdit {
  row: Pick<CableScheduleRow, "edgeId" | "segIndex">;
  columnId: string;
  value: string;
}

/**
 * One patch per edited cell. On a patch-segment row (one physical cable of a patched
 * connection) Cable ID and Length are per-segment overrides: writing the connection's own
 * fields there would rebase the whole run or silently do nothing.
 */
export function cableScheduleEditPatches(
  edges: readonly ConnectionEdge[],
  edits: readonly CableScheduleCellEdit[],
): { edgeId: string; patch: Partial<ConnectionData> }[] {
  // Several segments of one connection share its patchSegments array, so build on it.
  const segments = new Map<string, ConnectionData["patchSegments"]>();
  return edits.map(({ row: { edgeId, segIndex }, columnId, value }) => {
    const v = value.trim();
    if (segIndex !== undefined && (columnId === "cableLength" || columnId === "cableId")) {
      const current = segments.has(edgeId)
        ? segments.get(edgeId)
        : edges.find((e) => e.id === edgeId)?.data?.patchSegments;
      const patchSegments = withSegmentOverride(
        current, segIndex, columnId === "cableLength" ? { cableLength: v } : { label: v },
      );
      segments.set(edgeId, patchSegments);
      return { edgeId, patch: { patchSegments } };
    }
    if (columnId === "cableLength") return { edgeId, patch: { cableLength: v } };
    if (columnId === "gaugeAwg") return { edgeId, patch: { gaugeAwg: v || undefined } };
    if (columnId === "cableAlias") return { edgeId, patch: { cableAlias: v || undefined } };
    if (columnId === "notes") return { edgeId, patch: { notes: v || undefined } };
    // Empty value clears the override → reverts to auto-generated ID
    return { edgeId, patch: { cableId: v || undefined } };
  });
}

/** Columns that stay hidden until turned on, so a table laid out before they existed
 *  doesn't gain them (#493). The stored preference lists hidden columns, so showing one of
 *  these is recorded as "+<id>". */
const OPT_IN_COLUMNS = ["sourceSlot", "targetSlot"];

/** The hidden columns a stored Cable Schedule preference stands for. */
export function resolveCableScheduleHiddenColumns(stored: readonly string[] | undefined): Set<string> {
  const hidden = new Set(stored);
  for (const id of OPT_IN_COLUMNS) if (!hidden.delete(`+${id}`)) hidden.add(id);
  return hidden;
}

/** The preference to store for these hidden columns. */
export function storedCableScheduleHiddenColumns(hidden: Iterable<string>): string[] {
  const ids = new Set(hidden);
  return [...ids, ...OPT_IN_COLUMNS.filter((id) => !ids.has(id)).map((id) => `+${id}`)];
}
