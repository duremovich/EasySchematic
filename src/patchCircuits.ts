/**
 * Derived logic for patched connections (edge.data.patchHops).
 *
 * A "patched" connection is one canvas edge A→B whose physical path passes through
 * N patch-panel ports. This module derives the N+1 physical segments and per-panel
 * port occupancy. Pure functions — no store access.
 */
import type {
  SchematicNode,
  ConnectionEdge,
  DeviceData,
  Port,
  PatchHop,
  PatchSegmentOverride,
  ConnectorType,
  DeviceTemplate,
} from "./types";
import { resolvePort, resolvePortLabel, getRoomLabel } from "./packList";
import { transformLabelNow } from "./labelCaseUtils";
import { areConnectorsCompatible } from "./connectorTypes";
import { connectorLabel } from "./typeRegistry";
import { jackConnectorText } from "./connectorShortLabel";
import { resolveStubLegFarEnd } from "./stubFarEnd";
import type { RunEnd } from "./adapterVisibility";

export interface PatchPointInfo {
  kind: "device" | "panel";
  nodeId: string;
  /** Display label of the device/panel at this point. */
  label: string;
  portLabel: string;
  /** Resolved Port object when available (used for connector-pair cable typing). */
  port?: Port;
  /** Room label ("Unknown" when unparented / off-canvas). */
  room: string;
}

export interface PatchSegmentInfo {
  index: number;
  /** "A", "B", … — "" when the connection has no hops. */
  suffix: string;
  /** `${baseCableId}-${suffix}`, or baseCableId when unpatched. */
  autoLabel: string;
  /** Override (patchSegments[index].label) if set, else autoLabel. */
  label: string;
  overridden: boolean;
  from: PatchPointInfo;
  to: PatchPointInfo;
  /** Per-segment length override, "" when unset. */
  cableLength: string;
}

const SUFFIXES = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Build a PatchPointInfo for a real device endpoint of an edge. */
export function devicePoint(
  nodes: SchematicNode[],
  nodeId: string,
  handleId: string | null | undefined,
): PatchPointInfo {
  const node = nodes.find((n) => n.id === nodeId);
  const label = node?.type === "device"
    ? transformLabelNow((node.data as DeviceData).label || "Unnamed")
    : "Unknown";
  return {
    kind: "device",
    nodeId,
    label,
    portLabel: node ? resolvePortLabel(node, handleId) : "",
    port: resolvePort(node, handleId),
    room: node ? getRoomLabel(nodes, node.parentId) : "Unknown",
  };
}

/**
 * Read a run past the hidden adapters it arrives at, to what the reader sees beyond them
 * (#470). Stricter than the stub tags' hopHiddenAdapters, because these names go on printed
 * strips: an adapter with more than one other connection (a splitter, a combiner) has no
 * single far end, so it is named itself. When the cable beyond the adapter is patched, the
 * neighbour is the first panel jack it reaches, not the device at its end.
 */
function readThroughAdapters(
  arrivedAt: RunEnd,
  arrivedVia: string,
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  hiddenAdapterIds: ReadonlySet<string> | undefined,
): RunEnd {
  let end = arrivedAt;
  let viaId = arrivedVia;
  const seen = new Set<string>();
  while (hiddenAdapterIds?.has(end.nodeId) && !seen.has(end.nodeId)) {
    const adapterId = end.nodeId;
    seen.add(adapterId);
    const others = edges.filter((e) => e.id !== viaId && (e.source === adapterId || e.target === adapterId));
    if (others.length !== 1) break;
    const [onward] = others;
    const outbound = onward.source === adapterId;
    const hops = resolvableHops(onward, nodes);
    if (hops.length > 0) {
      const hop = outbound ? hops[0] : hops[hops.length - 1];
      const faces = panelFaces(nodes.find((n) => n.id === hop.panelNodeId)?.data as DeviceData | undefined);
      return { nodeId: hop.panelNodeId, handleId: `${hop.portId}-${outbound ? faces.in : faces.out}` };
    }
    const next: RunEnd = {
      nodeId: outbound ? onward.target : onward.source,
      handleId: (outbound ? onward.targetHandle : onward.sourceHandle) ?? null,
    };
    // A stub tag names nothing a reader could follow, so stop on the adapter.
    if (nodes.find((n) => n.id === next.nodeId)?.type !== "device") break;
    end = next;
    viaId = onward.id;
  }
  return end;
}

/**
 * The end of a panel jack's connection that isn't the panel. When the connection is
 * stubbed, that end is a stub tag, so read across to the device the connection really
 * runs to — the one a full connection would name (#451). An adapter in `hiddenAdapterIds`
 * is read through to what lies beyond it (#470).
 *
 * `jackHandle` says which jack is asking: a patch cable between two jacks of one panel has
 * the panel at both ends, so the node id alone can't pick the far one (#458).
 */
export function panelRemoteEnd(
  edge: ConnectionEdge,
  panelNodeId: string,
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  jackHandle: string,
  hiddenAdapterIds?: ReadonlySet<string>,
): RunEnd {
  const isSource = edge.source === panelNodeId &&
    (edge.target !== panelNodeId || edge.sourceHandle === jackHandle);
  const direct: RunEnd = {
    nodeId: isSource ? edge.target : edge.source,
    handleId: (isSource ? edge.targetHandle : edge.sourceHandle) ?? null,
  };
  const link = edge.data?.linkedConnectionId;
  if (!link || nodes.find((n) => n.id === direct.nodeId)?.type !== "stub-label") {
    return readThroughAdapters(direct, edge.id, nodes, edges, hiddenAdapterIds);
  }
  const across = resolveStubLegFarEnd(edge, link, isSource ? "source" : "target", nodes, edges);
  return across ? readThroughAdapters(across.far, across.partnerLeg.id, nodes, edges, hiddenAdapterIds) : direct;
}

/**
 * The devices a connection runs between, following a stubbed one across to its real target
 * (#457). `edge` is the connection, or its source-side leg when stubbed.
 *
 * With `hiddenAdapterIds` each point is named for the device beyond a hidden adapter (#470)
 * but keeps the adapter's own port: that is what the cable plugs into, so it decides the
 * cable type.
 */
export function connectionEndPoints(
  edge: ConnectionEdge,
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  hiddenAdapterIds?: ReadonlySet<string>,
): { src: PatchPointInfo; tgt: PatchPointInfo } {
  const link = edge.data?.linkedConnectionId;
  const partner = link ? resolveStubLegFarEnd(edge, link, "source", nodes, edges)?.partnerLeg : undefined;
  const tgtEdge = partner ?? edge;
  const point = (end: RunEnd, viaEdgeId: string): PatchPointInfo => {
    const direct = devicePoint(nodes, end.nodeId, end.handleId);
    const seen = readThroughAdapters(end, viaEdgeId, nodes, edges, hiddenAdapterIds);
    if (seen === end) return direct;
    return { ...devicePoint(nodes, seen.nodeId, seen.handleId), port: direct.port };
  };
  return {
    src: point({ nodeId: edge.source, handleId: edge.sourceHandle ?? null }, edge.id),
    tgt: point({ nodeId: tgtEdge.target, handleId: tgtEdge.targetHandle ?? null }, tgtEdge.id),
  };
}

/** What the Patch Bay lists and patches through: every patch panel, and a wall plate that
 *  has passthrough jacks (one drawn with plain inputs / outputs has nothing to patch). */
export function isPatchPoint(device: { deviceType?: string; ports?: Port[] } | undefined): boolean {
  if (device?.deviceType === "patch-panel") return true;
  return device?.deviceType === "wall-plate" && !!device.ports?.some((p) => p.direction === "passthrough");
}

export type PanelFace = "rear" | "front";

/** Which face of a panel signal goes in on, and which it comes out of: in at the rear
 *  (field) face and out at the front (patch) face, unless the panel is flipped (#238). */
export function panelFaces(panel: Pick<DeviceData, "patchFlipped"> | undefined): { in: PanelFace; out: PanelFace } {
  return panel?.patchFlipped ? { in: "front", out: "rear" } : { in: "rear", out: "front" };
}

/** The connector on one face of a jack. */
export function jackFaceConnector(port: Port, face: PanelFace): ConnectorType | undefined {
  return (face === "rear" ? port.rearConnectorType : port.frontConnectorType) ?? port.connectorType;
}

/** Panel-side point. `side` picks the face, and so the connector, reported for cable
 *  typing: a segment ARRIVING at a panel lands on its "in" face; a segment LEAVING it
 *  departs from its "out" face. */
function panelPoint(
  nodes: SchematicNode[],
  hop: PatchHop,
  side: "in" | "out",
): PatchPointInfo | null {
  const node = nodes.find((n) => n.id === hop.panelNodeId);
  if (!node || node.type !== "device") return null;
  const data = node.data as DeviceData;
  const port = data.ports.find((p) => p.id === hop.portId);
  if (!port) return null;
  const face = panelFaces(data)[side];
  const faced: Port = {
    ...port,
    connectorType: jackFaceConnector(port, face),
    gender: (face === "rear" ? port.rearGender : port.frontGender) ?? port.gender,
  };
  return {
    kind: "panel",
    nodeId: node.id,
    label: transformLabelNow(data.label || "Unnamed Panel"),
    portLabel: transformLabelNow(port.label || port.id),
    port: faced,
    room: getRoomLabel(nodes, node.parentId),
  };
}

/** Hops whose panel node + port still resolve. Stale hops (panel deleted while the file
 *  was edited elsewhere) are dropped defensively rather than crashing schedules. */
export function resolvableHops(edge: ConnectionEdge, nodes: SchematicNode[]): PatchHop[] {
  const hops = edge.data?.patchHops ?? [];
  if (hops.length === 0) return hops;
  return hops.filter((h) => panelPoint(nodes, h, "in") !== null);
}

/** How many patches run through any of these jacks of a panel. */
export function countPatches(edges: ConnectionEdge[], panelNodeId: string, portIds: ReadonlySet<string>): number {
  return edges.reduce((n, e) =>
    n + (e.data?.patchHops ?? []).filter((h) => h.panelNodeId === panelNodeId && portIds.has(h.portId)).length, 0);
}

/**
 * Derive the physical segments of a connection.
 * `srcPoint`/`tgtPoint` are the OUTER endpoints, prebuilt by the caller — this keeps
 * stub-split reconciliation (linkedConnectionId partner-following) in one place
 * (cableSchedule) instead of duplicating it here.
 */
export function getPatchSegments(
  edge: ConnectionEdge,
  nodes: SchematicNode[],
  baseCableId: string,
  srcPoint: PatchPointInfo,
  tgtPoint: PatchPointInfo,
): PatchSegmentInfo[] {
  const rawHops = edge.data?.patchHops ?? [];
  const hops = resolvableHops(edge, nodes);
  // Overrides are stored against the ORIGINAL segment indices. If read-time filtering
  // dropped a stale hop, positional indexing would bind every later override to the
  // wrong physical run — safer to ignore them all (matches stripDeadHops policy).
  const overrides = hops.length === rawHops.length ? (edge.data?.patchSegments ?? []) : [];

  if (hops.length === 0) {
    return [{
      index: 0, suffix: "", autoLabel: baseCableId, label: baseCableId,
      overridden: false, from: srcPoint, to: tgtPoint, cableLength: "",
    }];
  }

  const segs: PatchSegmentInfo[] = [];
  const segCount = hops.length + 1;
  for (let i = 0; i < segCount; i++) {
    const from = i === 0 ? srcPoint : panelPoint(nodes, hops[i - 1], "out")!;
    const to = i === segCount - 1 ? tgtPoint : panelPoint(nodes, hops[i], "in")!;
    const suffix = SUFFIXES[i] ?? `Z${i}`;
    const autoLabel = `${baseCableId}-${suffix}`;
    const ov = overrides[i];
    segs.push({
      index: i,
      suffix,
      autoLabel,
      label: ov?.label?.trim() || autoLabel,
      overridden: !!ov?.label?.trim(),
      from,
      to,
      cableLength: ov?.cableLength ?? "",
    });
  }
  return segs;
}

/** A connection's segment overrides with one segment's changed; a blank value clears it. */
export function withSegmentOverride(
  segments: readonly PatchSegmentOverride[] | undefined,
  segIndex: number,
  patch: PatchSegmentOverride,
): PatchSegmentOverride[] {
  const segs = [...(segments ?? [])];
  while (segs.length <= segIndex) segs.push({});
  const merged: PatchSegmentOverride = { ...segs[segIndex], ...patch };
  if (!merged.label?.trim()) delete merged.label;
  if (!merged.cableLength?.trim()) delete merged.cableLength;
  segs[segIndex] = merged;
  return segs;
}

/**
 * A connection whose hops through one panel follow its jacks to new ones, for a device swap.
 * `movedJacks` maps old jack → new; an old jack missing from it has nowhere to go, so that hop
 * goes. The two cables either side of a lost hop become one and lose their label and length;
 * every other cable of the run keeps its own.
 */
export function movePanelHops(
  edge: ConnectionEdge,
  panelNodeId: string,
  oldPortIds: ReadonlySet<string>,
  movedJacks: ReadonlyMap<string, string>,
): { edge: ConnectionEdge; kept: number; lost: number } {
  const hops: PatchHop[] = [];
  const segments = [...(edge.data?.patchSegments ?? [])];
  let kept = 0;
  let lost = 0;
  for (const hop of edge.data?.patchHops ?? []) {
    if (hop.panelNodeId !== panelNodeId || !oldPortIds.has(hop.portId)) {
      hops.push(hop);
      continue;
    }
    const portId = movedJacks.get(hop.portId);
    if (portId) {
      kept++;
      hops.push({ ...hop, portId });
    } else {
      lost++;
      if (segments.length > hops.length) segments.splice(hops.length, 2, {});
    }
  }
  if (kept + lost === 0) return { edge, kept, lost };
  const data = { ...edge.data! };
  delete data.patchHops;
  delete data.patchSegments;
  if (hops.length) data.patchHops = hops;
  if (hops.length && segments.some((s) => s && Object.keys(s).length > 0)) data.patchSegments = segments;
  return { edge: { ...edge, data }, kept, lost };
}

export interface HopConnectorMismatch {
  /** Which face of the new panel port doesn't mate. */
  face: PanelFace;
  panelConnector: ConnectorType;
  otherConnector: ConnectorType;
  /** "Device Label Port" on the other end of the offending segment. */
  otherLabel: string;
}

/**
 * Whether a hop can physically land on a panel port, checked at the CONNECTOR level only.
 * A patch panel is signal-agnostic conduit — AES3 through an analog XLR panel is a real
 * thing people do — but BNC does not fit an RJ45 jack no matter the signal.
 *
 * Hops append to the end of the path, so the new panel's IN face takes over arrival
 * from the previous point and its OUT face feeds the remaining run to the target.
 * Returns null when compatible, or when either side's connector is unknown
 * (`areConnectorsCompatible` treats missing info as "no mismatch").
 */
export function checkHopConnectors(
  edge: ConnectionEdge,
  nodes: SchematicNode[],
  hop: PatchHop,
  srcPoint: PatchPointInfo,
  tgtPoint: PatchPointInfo,
): HopConnectorMismatch | null {
  const newIn = panelPoint(nodes, hop, "in");
  const newOut = panelPoint(nodes, hop, "out");
  if (!newIn || !newOut) return null;
  const faces = panelFaces(nodes.find((n) => n.id === hop.panelNodeId)?.data as DeviceData | undefined);

  const hops = resolvableHops(edge, nodes);
  const prev = hops.length === 0
    ? srcPoint
    : panelPoint(nodes, hops[hops.length - 1], "out") ?? srcPoint;

  const checks = [
    { face: faces.in, panel: newIn, other: prev },
    { face: faces.out, panel: newOut, other: tgtPoint },
  ];
  for (const c of checks) {
    const panelConnector = c.panel.port?.connectorType;
    const otherConnector = c.other.port?.connectorType;
    if (panelConnector && otherConnector && !areConnectorsCompatible(panelConnector, otherConnector)) {
      return {
        face: c.face,
        panelConnector,
        otherConnector,
        otherLabel: `${c.other.label} ${c.other.portLabel}`.trim(),
      };
    }
  }
  return null;
}

/** The jacks of a panel, in port order, whose patch doesn't mate: the plug arriving or
 *  leaving doesn't fit the face it lands on. Checked at the connector level only, like
 *  checkHopConnectors, and against the run as it is patched now. */
export function misfitJacks(
  panelNodeId: string,
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
): string[] {
  const jacks = getPanelOccupancy(nodes, edges).get(panelNodeId);
  const misfits: string[] = [];
  for (const [portId, occupant] of jacks ?? []) {
    const edge = occupant.kind === "hop" ? edges.find((e) => e.id === occupant.edgeId) : undefined;
    if (occupant.kind !== "hop" || !edge) continue;
    const segs = segmentsForEdge(edge, nodes, edges, "");
    const fits = [segs[occupant.hopIndex], segs[occupant.hopIndex + 1]].every((s) =>
      !s || areConnectorsCompatible(s.from.port?.connectorType, s.to.port?.connectorType));
    if (!fits) misfits.push(portId);
  }
  const ports = (nodes.find((n) => n.id === panelNodeId)?.data as DeviceData | undefined)?.ports ?? [];
  return ports.filter((p) => misfits.includes(p.id)).map((p) => p.id);
}

export type PortOccupant =
  | { kind: "hop"; edgeId: string; hopIndex: number }
  | { kind: "wired"; rearEdgeId?: string; frontEdgeId?: string };

/**
 * Port occupancy per panel: merges metadata hops AND physically wired edges
 * (panel on canvas with edges on `${portId}-rear` / `${portId}-front` handles).
 * A port is available for a new hop only when it has NO occupant of either kind.
 */
export function getPanelOccupancy(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
): Map<string, Map<string, PortOccupant>> {
  const occ = new Map<string, Map<string, PortOccupant>>();
  const panelIds = new Set(
    nodes
      .filter((n) => n.type === "device" && isPatchPoint(n.data as DeviceData))
      .map((n) => n.id),
  );
  const put = (panelId: string, portId: string, o: PortOccupant) => {
    let m = occ.get(panelId);
    if (!m) { m = new Map(); occ.set(panelId, m); }
    m.set(portId, o);
  };

  // Wired edges first (hop assignment is blocked on wired ports, so hops never collide).
  for (const e of edges) {
    for (const side of ["source", "target"] as const) {
      const nodeId = side === "source" ? e.source : e.target;
      const handle = side === "source" ? e.sourceHandle : e.targetHandle;
      if (!panelIds.has(nodeId) || !handle) continue;
      const m = /^(.*)-(rear|front)$/.exec(handle);
      if (!m) continue;
      const [, portId, face] = m;
      const existing = occ.get(nodeId)?.get(portId);
      const wired: PortOccupant = existing?.kind === "wired" ? { ...existing } : { kind: "wired" };
      if (face === "rear") wired.rearEdgeId = e.id; else wired.frontEdgeId = e.id;
      put(nodeId, portId, wired);
    }
  }
  for (const e of edges) {
    // Iterate the FILTERED hop list so hopIndex lines up with getPatchSegments output
    // (which is also built from resolvableHops) even when a stale hop was dropped.
    resolvableHops(e, nodes).forEach((h, i) => {
      if (!panelIds.has(h.panelNodeId)) return;
      if (occ.get(h.panelNodeId)?.get(h.portId)) return; // wired wins (shouldn't co-occur)
      put(h.panelNodeId, h.portId, { kind: "hop", edgeId: e.id, hopIndex: i });
    });
  }
  return occ;
}

/** Templates the Patch Bay's "+ Add panel" picker offers: anything typed as a patch
 *  panel — the user's own (saved from the device editor, #424) first, then the library —
 *  deduped by id (label when there's no id). */
export function patchPanelPickerTemplates(
  customTemplates: DeviceTemplate[],
  libraryTemplates: DeviceTemplate[],
): DeviceTemplate[] {
  const seen = new Set<string>();
  return [...customTemplates, ...libraryTemplates].filter((t) => {
    if (!isPatchPoint(t)) return false;
    const key = t.id ?? t.label;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function isPortAvailable(
  occ: Map<string, Map<string, PortOccupant>>,
  panelNodeId: string,
  portId: string,
): boolean {
  return !occ.get(panelNodeId)?.get(portId);
}

/** Segments for an edge using its own endpoints, following a stub-split partner leg
 *  to the real target when linkedConnectionId is set. Convenience for UI/PDF callers;
 *  cableSchedule builds endpoints from its already-reconciled rows instead. */
export function segmentsForEdge(
  edge: ConnectionEdge,
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  baseCableId: string,
  hiddenAdapterIds?: ReadonlySet<string>,
): PatchSegmentInfo[] {
  const { src, tgt } = connectionEndPoints(edge, nodes, edges, hiddenAdapterIds);
  return getPatchSegments(edge, nodes, baseCableId, src, tgt);
}

export interface PortFaceDisplay {
  /** Segment (or wired-cable) label shown on the chip / strip. */
  cableLabel: string;
  /** Far-end device/panel name. */
  farLabel: string;
  farPortLabel: string;
  /** Segment index for hop faces (enables label override editing); undefined for wired faces. */
  segIndex?: number;
  overridden?: boolean;
}

export interface PortDisplay {
  kind: "hop" | "wired";
  /** The hop edge, or the first wired edge, occupying this port. */
  edgeId: string;
  signalType?: string;
  /** Field side. */
  rear?: PortFaceDisplay;
  /** Patch side. */
  front?: PortFaceDisplay;
}

/** Resolve what to show for one panel port — hop-routed segments or physically wired
 *  remotes. Shared by the Patch Panels page renderer and the strips PDF so screen and
 *  paper never disagree. Returns null for spare ports. */
export function resolvePortDisplay(
  panelNodeId: string,
  portId: string,
  occ: Map<string, Map<string, PortOccupant>>,
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  cableIdFor: (edge: ConnectionEdge) => string,
  hiddenAdapterIds?: ReadonlySet<string>,
): PortDisplay | null {
  const occupant = occ.get(panelNodeId)?.get(portId);
  if (!occupant) return null;

  if (occupant.kind === "hop") {
    const edge = edges.find((e) => e.id === occupant.edgeId);
    if (!edge) return null;
    const segs = segmentsForEdge(edge, nodes, edges, cableIdFor(edge), hiddenAdapterIds);
    const inn = segs[occupant.hopIndex];
    const outSeg = segs[occupant.hopIndex + 1];
    if (!inn || !outSeg) return null;
    const faces = panelFaces(nodes.find((n) => n.id === panelNodeId)?.data as DeviceData | undefined);
    const arriving: PortFaceDisplay = {
      cableLabel: inn.label, farLabel: inn.from.label, farPortLabel: inn.from.portLabel,
      segIndex: inn.index, overridden: inn.overridden,
    };
    const leaving: PortFaceDisplay = {
      cableLabel: outSeg.label, farLabel: outSeg.to.label, farPortLabel: outSeg.to.portLabel,
      segIndex: outSeg.index, overridden: outSeg.overridden,
    };
    return {
      kind: "hop",
      edgeId: edge.id,
      signalType: edge.data?.signalType as string | undefined,
      rear: faces.in === "rear" ? arriving : leaving,
      front: faces.in === "rear" ? leaving : arriving,
    };
  }

  const wiredFace = (edgeId: string | undefined, face: "rear" | "front"): PortFaceDisplay | undefined => {
    if (!edgeId) return undefined;
    const edge = edges.find((e) => e.id === edgeId);
    if (!edge) return undefined;
    const remote = panelRemoteEnd(edge, panelNodeId, nodes, edges, `${portId}-${face}`, hiddenAdapterIds);
    const p = devicePoint(nodes, remote.nodeId, remote.handleId);
    return { cableLabel: cableIdFor(edge), farLabel: p.label, farPortLabel: p.portLabel };
  };
  const rear = wiredFace(occupant.rearEdgeId, "rear");
  const front = wiredFace(occupant.frontEdgeId, "front");
  const firstEdgeId = occupant.rearEdgeId ?? occupant.frontEdgeId ?? "";
  const firstEdge = edges.find((e) => e.id === firstEdgeId);
  return {
    kind: "wired",
    edgeId: firstEdgeId,
    signalType: firstEdge?.data?.signalType as string | undefined,
    rear,
    front,
  };
}

/** Characters of a port label that fit over one jack on the Patch Bay face (84px pitch,
 *  10.5px monospace). Longer labels are cut with an ellipsis; the tooltip has the rest. */
export const PATCH_BAY_PORT_LABEL_CHARS = 12;

export interface PatchBayPortText {
  /** Physical position on the panel, "01", "02", … */
  position: string;
  /** The port's own label (DMX1, XLR3, LAN2), display-cased; "" when the port has none. */
  label: string;
  /** `label` cut to fit over the jack. */
  shortLabel: string;
  /** Connector printed inside the jack — the front (patch) face, shortened to fit it. */
  connector: string;
  connectorFontPx: number;
  /** Hover text: position, full label, and both faces' connectors. */
  tooltip: string;
}

/** What the Patch Bay face prints for one jack. Identical XLR / DMX ports are told apart
 *  by their label, with the connector kept as secondary text inside the jack (#433). */
export function patchBayPortText(
  port: Port,
  index: number,
  display: (s: string) => string = (s) => s,
): PatchBayPortText {
  const position = String(index + 1).padStart(2, "0");
  const label = port.label ? display(port.label) : "";
  const shortLabel = label.length > PATCH_BAY_PORT_LABEL_CHARS
    ? label.slice(0, PATCH_BAY_PORT_LABEL_CHARS - 1) + "…"
    : label;
  const rear = port.rearConnectorType ?? port.connectorType;
  const front = port.frontConnectorType ?? port.connectorType;
  const faces = rear || front
    ? `Rear: ${rear ? connectorLabel(rear) : "—"} · Front: ${front ? connectorLabel(front) : "—"}`
    : "";
  const jack = front ? jackConnectorText(front) : { text: "", fontPx: 9 };
  return {
    position,
    label,
    shortLabel,
    connector: jack.text,
    connectorFontPx: jack.fontPx,
    tooltip: [label ? `${position} · ${label}` : position, faces].filter(Boolean).join("\n"),
  };
}
