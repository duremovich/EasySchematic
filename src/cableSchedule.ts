import type {
  SchematicNode,
  ConnectionEdge,
  SignalType,
  DistanceSettings,
  BundleMeta,
  Port,
} from "./types";
import { getCableType } from "./cableTypes";
import { resolvePort, resolvePortLabel, getRoomLabel, escapeCsv, csvRow, groupBy } from "./packList";
import { transformLabelNow, withRawLabels } from "./labelCaseUtils";
import type { ReportLayout } from "./reportLayout";
import type { ReportTableData } from "./reportPdf";
import type { DeviceData } from "./types";
import { getPatchSegments, resolvableHops, type PatchPointInfo } from "./patchCircuits";
// Room-distance estimation moved behind this shared helper (#100) — it backs both the
// schedule's computedLength column and the on-canvas cable-length badge.
import { computeEdgeLengthEstimate } from "./cableLengthLabel";
import { cablePrefix, connectorLabel, signalLabel } from "./typeRegistry";
import {
  CABLE_ID_DIGITS_DEFAULT,
  CABLE_ID_SEQUENTIAL_PREFIX_DEFAULT,
  normalizeCableIdDigits,
  normalizeCableIdPrefix,
  type CableNaming,
  type CableNamingOptions,
} from "./cableIdFormat";

export interface CableScheduleDistanceContext {
  roomDistances?: Record<string, number>;
  distanceSettings?: DistanceSettings;
}

export interface CableScheduleRow {
  edgeId: string;
  cableId: string;
  sourceDevice: string;
  sourcePort: string;
  sourceConnector: string;
  targetDevice: string;
  targetPort: string;
  targetConnector: string;
  cableType: string;
  signalType: string;
  cableLength: string;
  /** Estimated cable length derived from room-to-room distance + slack (#146). */
  computedLength?: string;
  sourceRoom: string;
  targetRoom: string;
  multicableLabel: string;
  /** Bundle display name (custom label, else "Bundle N") — blank if not bundled. Each
   *  bundled member stays its own row; bundling never collapses physical cable counts. */
  bundle: string;
  /** Conductor gauge in AWG, free text (#P2-015). */
  gaugeAwg: string;
  /** Alternate / contractor cable name (#P2-023). */
  cableAlias: string;
  /** Free-text note on the cable. */
  notes: string;
  /** Notes on the ports at either end of this cable. */
  portNotes: string;
  /** "✓" when the cable is marked tested/certified, with optional date appended (#P2-031). */
  tested: string;
  /** Raw cable use: "patch" | "field" | "" (#P2-019). */
  cableUse: string;
  /** Segment index for patched connections (0-based). Undefined for normal cables. */
  segIndex?: number;
  /** The parent connection's base cable ID (E001) when this row is a patch segment.
   *  recomputeCableIds persists THIS (not the suffixed id) onto edge.data.cableId. */
  baseCableId?: string;
}

function resolveNaming(n: CableNaming): Required<Pick<CableNamingOptions, "scheme" | "digits" | "sequentialPrefix">> & { prefixes: Partial<Record<string, string>> } {
  const o: CableNamingOptions = typeof n === "string" ? { scheme: n } : n;
  return {
    scheme: o.scheme,
    digits: normalizeCableIdDigits(o.digits ?? CABLE_ID_DIGITS_DEFAULT),
    sequentialPrefix: normalizeCableIdPrefix(o.sequentialPrefix) ?? CABLE_ID_SEQUENTIAL_PREFIX_DEFAULT,
    prefixes: o.prefixes ?? {},
  };
}

/** Order for the schedules' text columns: digits compare as numbers, so C2 comes before
 *  C10 whatever the number of digits. */
export const compareScheduleText = new Intl.Collator(undefined, { numeric: true }).compare;

/** The built-in letter for a signal type under type-prefix naming (before overrides). */
export function defaultCableIdPrefix(signalType: string): string {
  return cablePrefix(signalType as SignalType);
}

/** The Port Notes cell for one physical cable. */
function formatPortNotes(source: Port | undefined, target: Port | undefined): string {
  return [source?.notes && `Source: ${source.notes}`, target?.notes && `Target: ${target.notes}`]
    .filter(Boolean)
    .join("; ");
}

export function computeCableSchedule(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  naming: CableNaming = "sequential",
  distanceContext?: CableScheduleDistanceContext,
  bundles?: Record<string, BundleMeta>,
): CableScheduleRow[] {
  // Bundle display names: a bundle is real only with >=2 members. Custom label wins,
  // else a stable "Bundle N" numbered by first appearance in edge order. Members each
  // keep their own row (the count is never collapsed) — this is just a grouping label.
  const bundleMemberCounts = new Map<string, number>();
  for (const e of edges) {
    const bid = e.data?.bundleId;
    if (bid) bundleMemberCounts.set(bid, (bundleMemberCounts.get(bid) ?? 0) + 1);
  }
  const bundleDisplay = new Map<string, string>();
  let bundleSeq = 0;
  for (const e of edges) {
    const bid = e.data?.bundleId;
    if (!bid || bundleDisplay.has(bid) || (bundleMemberCounts.get(bid) ?? 0) < 2) continue;
    bundleSeq += 1;
    bundleDisplay.set(bid, bundles?.[bid]?.label?.trim() || `Bundle ${bundleSeq}`);
  }
  const bundleOf = (e: ConnectionEdge): string => bundleDisplay.get(e.data?.bundleId ?? "") ?? "";
  // For stubbed connections (split into 2 stub-leg edges sharing a linkedConnectionId),
  // emit ONE row per logical cable using the source-side leg as canonical and following
  // through to the target-side leg to find the real target device. The target-side leg
  // is skipped — its cable ID gets attached via recomputeCableIds in store.ts.
  const linkedPartner = new Map<string, ConnectionEdge>();
  for (const e of edges) {
    const link = e.data?.linkedConnectionId;
    if (!link) continue;
    const partner = edges.find((p) => p.id !== e.id && p.data?.linkedConnectionId === link);
    if (partner) linkedPartner.set(e.id, partner);
  }
  const isSourceLeg = (e: ConnectionEdge): boolean => {
    const src = nodes.find((n) => n.id === e.source);
    return src?.type !== "stub-label";
  };

  const connections = edges
    .filter((e) => e.data?.signalType && !e.data?.directAttach)
    // For linked pairs, only process the source-side leg (the one whose source is a real device).
    .filter((e) => !e.data?.linkedConnectionId || isSourceLeg(e))
    .map((e) => {
      // For a source-side leg of a linked pair, follow the partner to find the real target device.
      const partner = linkedPartner.get(e.id);
      const effectiveTargetEdge = partner ?? e;
      const srcNode = nodes.find((n) => n.id === e.source);
      const tgtNode = nodes.find((n) => n.id === effectiveTargetEdge.target);
      const signalType = e.data!.signalType as SignalType;
      const srcPort = resolvePort(srcNode, e.sourceHandle);
      const tgtPort = resolvePort(tgtNode, effectiveTargetEdge.targetHandle);
      const computedLength = computeRowEstimatedLength(
        srcNode?.parentId,
        tgtNode?.parentId,
        nodes,
        distanceContext,
      );

      const sourceDevice = srcNode?.type === "device"
        ? transformLabelNow((srcNode.data as DeviceData).label)
        : "Unknown";
      const sourcePort = srcNode ? resolvePortLabel(srcNode, e.sourceHandle) : "";
      const sourceConnector = srcPort?.connectorType
        ? connectorLabel(srcPort.connectorType)
        : "—";
      const targetDevice = tgtNode?.type === "device"
        ? transformLabelNow((tgtNode.data as DeviceData).label)
        : "Unknown";
      const targetPort = tgtNode ? resolvePortLabel(tgtNode, effectiveTargetEdge.targetHandle) : "";
      const targetConnector = tgtPort?.connectorType
        ? connectorLabel(tgtPort.connectorType)
        : "—";
      const sourceRoom = srcNode ? getRoomLabel(nodes, srcNode.parentId) : "Unknown";
      const targetRoom = tgtNode ? getRoomLabel(nodes, tgtNode.parentId) : "Unknown";

      return {
        edgeId: e.id,
        rawSignalType: signalType,
        storedCableId: e.data?.cableId as string | undefined,
        storedCableLength: (e.data?.cableLength as string | undefined) ?? "",
        gaugeAwg: (e.data?.gaugeAwg as string | undefined) ?? "",
        cableAlias: (e.data?.cableAlias as string | undefined) ?? "",
        notes: (e.data?.notes as string | undefined) ?? "",
        portNotes: formatPortNotes(srcPort, tgtPort),
        cableUse: (e.data?.cableUse as string | undefined) ?? "",
        tested: e.data?.tested
          ? (e.data?.testedDate ? `✓ ${e.data.testedDate as string}` : "✓")
          : "",
        multicableLabel: (e.data?.multicableLabel as string) ?? "",
        bundle: bundleOf(e),
        sourceDevice,
        sourcePort,
        sourceConnector,
        targetDevice,
        targetPort,
        targetConnector,
        cableType: getCableType(srcPort, tgtPort, signalType),
        signalType: signalLabel(signalType),
        sourceRoom,
        targetRoom,
        computedLength,
      };
    });

  // Preserve edge array order (creation order) for stable cable numbering.
  //
  // Stored cable IDs are PERMANENT (users print labels / reference them in paperwork —
  // see recomputeCableIds in store.ts, which persists generated IDs onto edge data).
  // Generated numbers must therefore never collide with a stored ID, and must not
  // recycle a deleted cable's number into a gap: each prefix continues from the highest
  // number in use (max+1), whether that number came from generation or a user edit.
  const fmt = resolveNaming(naming);
  const usedNumbers = new Map<string, number>();
  const noteUsed = (prefix: string, n: number) => {
    if (n > (usedNumbers.get(prefix) ?? 0)) usedNumbers.set(prefix, n);
  };
  for (const c of connections) {
    const m = c.storedCableId?.match(/^([A-Z]+)(\d+)$/);
    if (m) noteUsed(m[1], Number(m[2]));
    // Some built-in prefixes end in a digit (PL1/PL2/PL3, RS5, A5…), so the
    // letters/digits split above reads PL1001 as prefix "PL", number 1001 and
    // the PL1 counter never advances — the next cable duplicates PL1001.
    // Also note the number under this cable's own effective prefix.
    const prefix = fmt.scheme === "type-prefix"
      ? normalizeCableIdPrefix(fmt.prefixes[c.rawSignalType]) ?? cablePrefix(c.rawSignalType)
      : fmt.sequentialPrefix;
    const rest = c.storedCableId?.startsWith(prefix)
      ? c.storedCableId.slice(prefix.length)
      : undefined;
    if (rest && /^\d+$/.test(rest)) noteUsed(prefix, Number(rest));
  }
  const nextId = (prefix: string): string => {
    const n = (usedNumbers.get(prefix) ?? 0) + 1;
    noteUsed(prefix, n);
    return `${prefix}${String(n).padStart(fmt.digits, "0")}`;
  };

  let rows: CableScheduleRow[];
  if (fmt.scheme === "type-prefix") {
    // Per-type counters for type-prefix naming (e.g. S001, S002, E001)
    rows = connections.map((c) => {
      const prefix = normalizeCableIdPrefix(fmt.prefixes[c.rawSignalType]) ?? cablePrefix(c.rawSignalType);
      return {
        edgeId: c.edgeId,
        cableId: c.storedCableId || nextId(prefix),
        sourceDevice: c.sourceDevice,
        sourcePort: c.sourcePort,
        sourceConnector: c.sourceConnector,
        targetDevice: c.targetDevice,
        targetPort: c.targetPort,
        targetConnector: c.targetConnector,
        cableType: c.cableType,
        signalType: c.signalType,
        cableLength: c.storedCableLength,
        computedLength: c.computedLength,
        sourceRoom: c.sourceRoom,
        targetRoom: c.targetRoom,
        multicableLabel: c.multicableLabel,
        bundle: c.bundle,
        gaugeAwg: c.gaugeAwg,
        cableAlias: c.cableAlias,
        notes: c.notes,
        portNotes: c.portNotes,
        tested: c.tested,
        cableUse: c.cableUse,
      };
    });
    return expandPatchedRows(rows, nodes, edges, linkedPartner);
  }

  rows = connections.map((c) => ({
    edgeId: c.edgeId,
    cableId: c.storedCableId || nextId(fmt.sequentialPrefix),
    sourceDevice: c.sourceDevice,
    sourcePort: c.sourcePort,
    sourceConnector: c.sourceConnector,
    targetDevice: c.targetDevice,
    targetPort: c.targetPort,
    targetConnector: c.targetConnector,
    cableType: c.cableType,
    signalType: c.signalType,
    cableLength: c.storedCableLength,
    computedLength: c.computedLength,
    sourceRoom: c.sourceRoom,
    targetRoom: c.targetRoom,
    multicableLabel: c.multicableLabel,
    bundle: c.bundle,
    gaugeAwg: c.gaugeAwg,
    cableAlias: c.cableAlias,
    notes: c.notes,
    portNotes: c.portNotes,
    tested: c.tested,
    cableUse: c.cableUse,
  }));
  return expandPatchedRows(rows, nodes, edges, linkedPartner);
}

/** Replace each patched connection's single row with one row per physical segment
 *  (device → panel, panel → panel, panel → device). Endpoint labels reuse the base
 *  row's already-reconciled values, so stub-split edges (whose real target was resolved
 *  through the linked partner leg upstream) stay correct without re-deriving here. */
function expandPatchedRows(
  rows: CableScheduleRow[],
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  linkedPartner: Map<string, ConnectionEdge>,
): CableScheduleRow[] {
  const edgeById = new Map(edges.map((e) => [e.id, e]));
  const out: CableScheduleRow[] = [];
  for (const row of rows) {
    const edge = edgeById.get(row.edgeId);
    if (!edge || resolvableHops(edge, nodes).length === 0) { out.push(row); continue; }

    const effectiveTargetEdge = linkedPartner.get(edge.id) ?? edge;
    const srcPoint: PatchPointInfo = {
      kind: "device", nodeId: edge.source, label: row.sourceDevice,
      portLabel: row.sourcePort, room: row.sourceRoom,
      port: resolvePort(nodes.find((n) => n.id === edge.source), edge.sourceHandle),
    };
    const tgtPoint: PatchPointInfo = {
      kind: "device", nodeId: effectiveTargetEdge.target, label: row.targetDevice,
      portLabel: row.targetPort, room: row.targetRoom,
      port: resolvePort(nodes.find((n) => n.id === effectiveTargetEdge.target), effectiveTargetEdge.targetHandle),
    };

    const signalType = (edge.data?.signalType ?? "custom") as SignalType;
    const segs = getPatchSegments(edge, nodes, row.cableId, srcPoint, tgtPoint);
    for (const seg of segs) {
      out.push({
        ...row,
        segIndex: seg.index,
        baseCableId: row.cableId,
        cableId: seg.label,
        sourceDevice: seg.from.label,
        sourcePort: seg.from.portLabel,
        sourceConnector: seg.from.port?.connectorType
          ? connectorLabel(seg.from.port.connectorType) : "—",
        portNotes: formatPortNotes(seg.from.port, seg.to.port),
        targetDevice: seg.to.label,
        targetPort: seg.to.portLabel,
        targetConnector: seg.to.port?.connectorType
          ? connectorLabel(seg.to.port.connectorType) : "—",
        cableType: getCableType(seg.from.port, seg.to.port, signalType),
        // The connection's whole-run length can't be attributed to any single physical
        // segment — lengths are per-segment overrides here. The edge-level value is
        // preserved on the connection and reappears if it's unpatched.
        cableLength: seg.cableLength,
        // Room-distance estimates are whole-run, endpoint-room based; panel-adjacent
        // segments can't reuse them — leave blank rather than mislead.
        computedLength: "",
        sourceRoom: seg.from.room,
        targetRoom: seg.to.room,
      });
    }
  }
  return out;
}

function computeRowEstimatedLength(
  sourceParentId: string | undefined,
  targetParentId: string | undefined,
  nodes: SchematicNode[],
  ctx: CableScheduleDistanceContext | undefined,
): string | undefined {
  return computeEdgeLengthEstimate(
    sourceParentId,
    targetParentId,
    nodes,
    ctx?.roomDistances,
    ctx?.distanceSettings,
  );
}

/** Cable-schedule rows with every label as stored, bypassing the display-case
 *  preference (#309). The CSV export uses these instead of computeCableSchedule so
 *  an exported schedule re-imports to the same stored names — the file may
 *  legitimately not match on-screen casing when a case preference is active. The
 *  on-screen table and PDF keep the rendered rows. */
export function computeCableScheduleForCsv(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  namingScheme: CableNaming = "sequential",
  distanceContext?: CableScheduleDistanceContext,
  bundles?: Record<string, BundleMeta>,
): CableScheduleRow[] {
  return withRawLabels(() =>
    computeCableSchedule(nodes, edges, namingScheme, distanceContext, bundles));
}

/** Result of planning a full renumber: the new ID per schedule edge, and every other
 *  edge whose old stored ID must be cleared. */
export interface CableRenumberPlan {
  /** edgeId -> new cable ID (every edge that carries a logical cable's ID). */
  assign: Map<string, string>;
  /** Edge ids to strip `cableId` from: stub target legs (the source leg owns a stub's ID)
   *  and connections outside the schedule, such as direct-attach ones. */
  clear: string[];
  /** old ID -> new ID, one entry per logical cable, in numbering order. */
  changes: { from: string; to: string }[];
}

/**
 * Renumber EVERY cable to the given format (Preferences → Cable IDs → Renumber all).
 * One logical cable = all schedule rows sharing an ID (multi-conductor runs such as
 * stereo L/R keep one shared number). Cables are numbered per prefix in the order of
 * their current IDs (prefix A–Z, then number), so the existing sequence is preserved.
 */
export function planCableRenumber(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  naming: CableNaming,
): CableRenumberPlan {
  const fmt = resolveNaming(naming);
  const rows = computeCableSchedule(nodes, edges, naming);
  const edgeById = new Map(edges.map((e) => [e.id, e] as const));
  type Group = { id: string; edgeIds: string[]; signal: string; order: number };
  const groups = new Map<string, Group>();
  rows.forEach((r, i) => {
    const id = r.baseCableId ?? r.cableId;
    let g = groups.get(id);
    if (!g) {
      const sig = (edgeById.get(r.edgeId)?.data?.signalType as string | undefined) ?? "custom";
      g = { id, edgeIds: [], signal: sig, order: i };
      groups.set(id, g);
    }
    if (!g.edgeIds.includes(r.edgeId)) g.edgeIds.push(r.edgeId);
  });
  const key = (g: Group): [string, number, number] => {
    const m = g.id.match(/^([A-Z]+)(\d+)$/);
    return m ? [m[1], Number(m[2]), g.order] : ["~", 0, g.order];
  };
  const ordered = [...groups.values()].sort((a, b) => {
    const ka = key(a), kb = key(b);
    return ka[0] < kb[0] ? -1 : ka[0] > kb[0] ? 1 : ka[1] - kb[1] || ka[2] - kb[2];
  });
  const counters = new Map<string, number>();
  const assign = new Map<string, string>();
  const changes: { from: string; to: string }[] = [];
  for (const g of ordered) {
    const prefix = fmt.scheme === "sequential"
      ? fmt.sequentialPrefix
      : normalizeCableIdPrefix(fmt.prefixes[g.signal]) ?? cablePrefix(g.signal as SignalType);
    const n = (counters.get(prefix) ?? 0) + 1;
    counters.set(prefix, n);
    const to = `${prefix}${String(n).padStart(fmt.digits, "0")}`;
    for (const id of g.edgeIds) assign.set(id, to);
    changes.push({ from: g.id, to });
  }
  // An ID left on a connection that wasn't renumbered could now belong to another cable:
  // a direct-attach connection keeps its old one out of sight, and would show it again as
  // a duplicate once direct attach is turned off. Without one it gets the next free number.
  const clear = edges.filter((e) => e.data?.cableId && !assign.has(e.id)).map((e) => e.id);
  return { assign, clear, changes };
}

/** Build the cable-schedule CSV file contents (including the UTF-8 BOM). */
export function buildCableScheduleCsv(
  rows: CableScheduleRow[],
  schematicName: string,
  generatedDate: string = new Date().toLocaleDateString(),
): string {
  const lines: string[] = [];

  lines.push(`Cable Schedule — ${escapeCsv(schematicName)}`);
  lines.push(`Generated ${generatedDate}`);
  lines.push("");

  lines.push(csvRow([
    "Cable ID", "Source", "Src Port", "Src Conn",
    "Target", "Tgt Port", "Tgt Conn",
    "Cable Type", "Signal", "Length", "Est. Length",
    "Gauge (AWG)", "Alias", "Tested", "Use",
    "Src Room", "Tgt Room", "Snake", "Bundle", "Notes", "Port Notes",
  ]));
  for (const r of rows) {
    lines.push(csvRow([
      r.cableId, r.sourceDevice, r.sourcePort, r.sourceConnector,
      r.targetDevice, r.targetPort, r.targetConnector,
      r.cableType, r.signalType, r.cableLength, r.computedLength ?? "",
      r.gaugeAwg, r.cableAlias, r.tested,
      r.cableUse ? r.cableUse.charAt(0).toUpperCase() + r.cableUse.slice(1) : "",
      r.sourceRoom, r.targetRoom, r.multicableLabel, r.bundle, r.notes, r.portNotes,
    ]));
  }

  return "﻿" + lines.join("\n");
}

export function exportCableScheduleCsv(
  rows: CableScheduleRow[],
  schematicName: string,
): void {
  const blob = new Blob([buildCableScheduleCsv(rows, schematicName)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${schematicName.replace(/[^a-zA-Z0-9-_ ]/g, "")} - Cable Schedule.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function getCableScheduleTableData(
  rows: CableScheduleRow[],
  layout: ReportLayout,
): ReportTableData[] {
  const tableDef = layout.tables.find((t) => t.id === "cableSchedule");

  const tableRows = rows.map((r) => ({
    cableId: r.cableId,
    sourceDevice: r.sourceDevice,
    sourcePort: r.sourcePort,
    sourceConnector: r.sourceConnector,
    targetDevice: r.targetDevice,
    targetPort: r.targetPort,
    targetConnector: r.targetConnector,
    cableType: r.cableType,
    signalType: r.signalType,
    cableLength: r.cableLength,
    computedLength: r.computedLength ?? "",
    gaugeAwg: r.gaugeAwg,
    cableAlias: r.cableAlias,
    notes: r.notes,
    portNotes: r.portNotes,
    tested: r.tested,
    cableUse: r.cableUse ? r.cableUse.charAt(0).toUpperCase() + r.cableUse.slice(1) : "",
    sourceRoom: r.sourceRoom,
    targetRoom: r.targetRoom,
    multicableLabel: r.multicableLabel,
    bundle: r.bundle,
  }));

  // Sorting
  const sortBy = tableDef?.sortBy;
  const sortDir = tableDef?.sortDir;
  let sorted = tableRows;
  if (sortBy) {
    const dir = sortDir === "desc" ? -1 : 1;
    sorted = [...tableRows].sort((a, b) => {
      const va = a[sortBy as keyof typeof a] ?? "";
      const vb = b[sortBy as keyof typeof b] ?? "";
      return compareScheduleText(va, vb) * dir;
    });
  }

  // Grouping
  const groupByKey = tableDef?.groupBy;
  let groupedRows: Map<string, Record<string, string>[]> | undefined;
  if (groupByKey === "sourceRoom") {
    groupedRows = groupBy(sorted, (r) => r.sourceRoom);
  } else if (groupByKey === "signalType") {
    groupedRows = groupBy(sorted, (r) => r.signalType);
  } else if (groupByKey === "cableType") {
    groupedRows = groupBy(sorted, (r) => r.cableType);
  } else if (groupByKey === "multicableLabel") {
    groupedRows = groupBy(sorted, (r) => r.multicableLabel || "Ungrouped");
  } else if (groupByKey === "bundle") {
    groupedRows = groupBy(sorted, (r) => r.bundle || "Unbundled");
  }

  return [
    {
      id: "cableSchedule",
      rows: sorted,
      groupedRows,
    },
  ];
}
