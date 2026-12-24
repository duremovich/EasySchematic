/**
 * What the connection menu offers for one connection — shared by the menu that opens on
 * the cable itself and the "Connection" flyout on a stub tag's menu (#441), so the two
 * can never drift apart. Pure: reads a store snapshot, decides nothing about rendering.
 */
import { resolvePort } from "./packList";
import { canHideAdapter, connectionAdapterId, isAdapterNodeHidden } from "./adapterVisibility";
import { resolveStubLegFarEnd } from "./stubFarEnd";
import { selectedConnectionEdges, stubbedLinkIdsOf } from "./stubSelection";
import { effectiveLineWidth } from "./lineWidth";
import { isOnTrunk, trunkRouteId } from "./bundles";
import type {
  BundleMeta,
  ConnectionData,
  ConnectionEdge,
  DeviceData,
  LineStyle,
  SchematicNode,
  StubLabelData,
} from "./types";

/** The connection's free-text fields the menu edits through its inline text box. */
export type ConnectionTextField = "label" | "multicable" | "source" | "target" | "length";

export const CONNECTION_TEXT_FIELD_KEY: Record<ConnectionTextField, keyof ConnectionData> = {
  label: "label",
  multicable: "multicableLabel",
  source: "sourceLabel",
  target: "targetLabel",
  length: "cableLength",
};

/**
 * Fields a stubbed connection keeps on its source-side leg only: stubbing strips them
 * from the target leg, the cable schedule and pack list read the source leg, and
 * Show Full Connection rebuilds the cable from it. Everything else lives on both legs.
 */
export const SOURCE_LEG_ONLY_KEYS: readonly (keyof ConnectionData)[] = [
  "cableId",
  "cableLength",
  "multicableLabel",
  "patchHops",
  "patchSegments",
];

/** The two legs of a stubbed connection, told apart the way collapseStubsForEdge does:
 *  the source leg starts at a device, the target leg ends at one. Null for an ordinary
 *  connection (or a stub pair missing a leg). */
export function stubLegs(
  nodes: readonly SchematicNode[],
  edges: readonly ConnectionEdge[],
  edge: ConnectionEdge,
): { sourceLeg: ConnectionEdge; targetLeg: ConnectionEdge } | null {
  const linkedId = edge.data?.linkedConnectionId;
  if (!linkedId) return null;
  const isTag = (id: string) => nodes.find((n) => n.id === id)?.type === "stub-label";
  const legs = edges.filter((e) => e.data?.linkedConnectionId === linkedId);
  const sourceLeg = legs.find((e) => !isTag(e.source));
  const targetLeg = legs.find((e) => !isTag(e.target));
  // A corrupt pair (a leg whose own tag is missing) can match both finds to one edge;
  // two patches for one id would silently drop one of them, so treat it as no pair.
  return sourceLeg && targetLeg && sourceLeg !== targetLeg ? { sourceLeg, targetLeg } : null;
}

/** Each stubbed connection's source leg, by link id: the leg that owns the cable ID. */
export function sourceLegByLink(
  nodes: readonly SchematicNode[],
  edges: readonly ConnectionEdge[],
): Map<string, ConnectionEdge> {
  const tagIds = new Set(nodes.filter((n) => n.type === "stub-label").map((n) => n.id));
  const out = new Map<string, ConnectionEdge>();
  for (const e of edges) {
    const link = e.data?.linkedConnectionId;
    if (link && !tagIds.has(e.source) && !out.has(link)) out.set(link, e);
  }
  return out;
}

/**
 * Where a connection-menu edit lands. An ordinary connection takes the patch as is. A
 * stubbed connection is one cable drawn as two legs, so the edit goes to both legs (as
 * the bulk edit panel does for a selected stub), except the source-leg-only fields,
 * which go to the source leg whichever leg or tag the menu was opened from.
 */
export function connectionPatchTargets(
  nodes: readonly SchematicNode[],
  edges: readonly ConnectionEdge[],
  edgeId: string,
  patch: Partial<ConnectionData>,
): { edgeId: string; patch: Partial<ConnectionData> }[] {
  const edge = edges.find((e) => e.id === edgeId);
  const legs = edge && stubLegs(nodes, edges, edge);
  if (!legs) return [{ edgeId, patch }];
  const shared: Record<string, unknown> = {};
  const sourceOnly: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    (SOURCE_LEG_ONLY_KEYS.includes(k as keyof ConnectionData) ? sourceOnly : shared)[k] = v;
  }
  const out: { edgeId: string; patch: Partial<ConnectionData> }[] = [];
  const sourcePatch = { ...shared, ...sourceOnly };
  if (Object.keys(sourcePatch).length) out.push({ edgeId: legs.sourceLeg.id, patch: sourcePatch });
  if (Object.keys(shared).length) out.push({ edgeId: legs.targetLeg.id, patch: shared });
  return out;
}

/**
 * connectionPatchTargets for a set of edits, one patch per edge: several edits to one cable
 * (two columns of a schedule row, or both legs of a stub selected) are merged, since
 * batchPatchEdgeData keeps only the last patch for an edge.
 */
export function bulkConnectionPatchTargets(
  nodes: readonly SchematicNode[],
  edges: readonly ConnectionEdge[],
  changes: readonly { edgeId: string; patch: Partial<ConnectionData> }[],
): { edgeId: string; patch: Partial<ConnectionData> }[] {
  const merged = new Map<string, Partial<ConnectionData>>();
  for (const c of changes) {
    for (const t of connectionPatchTargets(nodes, edges, c.edgeId, c.patch)) {
      merged.set(t.edgeId, { ...merged.get(t.edgeId), ...t.patch });
    }
  }
  return [...merged].map(([edgeId, patch]) => ({ edgeId, patch }));
}

/** The current value of one of the connection's text fields, read from the leg that
 *  holds it, so the editor shows the same value from either end of a stub. */
export function connectionTextValue(
  nodes: readonly SchematicNode[],
  edges: readonly ConnectionEdge[],
  edgeId: string,
  field: ConnectionTextField,
): string {
  const key = CONNECTION_TEXT_FIELD_KEY[field];
  const edge = edges.find((e) => e.id === edgeId);
  if (!edge) return "";
  const holder = SOURCE_LEG_ONLY_KEYS.includes(key)
    ? stubLegs(nodes, edges, edge)?.sourceLeg ?? edge
    : edge;
  return (holder.data?.[key] as string | undefined) ?? "";
}

export interface ConnectionMenuState {
  nodes: SchematicNode[];
  edges: ConnectionEdge[];
  bundles: Record<string, BundleMeta>;
  hideAdapters: boolean;
  cableIdLabelMode: "endpoint" | "midpoint";
  /** The canvas's hidden inline adapters; Go to Source/Destination read past them. */
  hiddenAdapterNodeIds?: ReadonlySet<string>;
  /** Drawn routes; Add Handle reads them to tell a bundle's trunk from a cable's own end. */
  routedEdges?: Readonly<Record<string, { waypoints: { x: number; y: number }[] }>>;
}

/** Right-clicks within this (flow units, Manhattan) of a manual handle offer to remove it. */
export const HANDLE_PICK_RADIUS = 60;

export interface ConnectionMenuModel {
  edge: ConnectionEdge;
  /** Handle items only make sense at a point on the cable, so a menu opened elsewhere
   *  (a stub tag) leaves them out. */
  offerAddHandle: boolean;
  offerRemoveHandle: boolean;
  hasManual: boolean;
  /** The picked point is on its bundle's shared trunk, so Add Handle acts on the bundle. */
  onTrunk: boolean;
  /** The trunk handle Remove Handle would take (index among the trunk's handles), or null
   *  when it would take one of this connection's own. */
  trunkHandleIndex: number | null;
  /** The bundle's trunk has been routed by hand. */
  hasTrunkRoute: boolean;
  isStubbed: boolean;
  isCableIdHidden: boolean;
  cableIdMode: "endpoint" | "midpoint";
  lineStyle: LineStyle;
  lineWidth: number;
  customColor: string;
  isDirectAttach: boolean;
  isTrunkEdge: boolean;
  offerAllowIncompatible: boolean;
  allowIncompatible: boolean;
  /** The leg patch-panel hops live on (#232): the source-side leg of a stubbed pair. */
  patchEdge: ConnectionEdge;
  /** The devices at the two ends of the connection: for a stub leg, the real devices
   *  through the partner leg, not the tag at the leg's open end. */
  sourceDeviceId: string;
  targetDeviceId: string;
  isPatched: boolean;
  inBundle: boolean;
  /** Connections a "Bundle N Connections" item would bundle, or 0 when not offered. */
  bundleSelectionCount: number;
  /** Bulk stub/unstub counts (#349), both 0 when the bulk items aren't offered. */
  bulkStubCount: number;
  bulkUnstubCount: number;
  adapterId: string | null;
  adapterIsHidden: boolean;
  canToggleAdapter: boolean;
  adapterHasOverride: boolean;
}

export function connectionMenuModel(
  state: ConnectionMenuState,
  edgeId: string,
  /** The right-clicked point on the cable in flow coordinates, or null when the menu
   *  was opened from somewhere other than the cable. */
  at: { x: number; y: number } | null,
): ConnectionMenuModel | null {
  const { nodes, edges } = state;
  const edge = edges.find((e) => e.id === edgeId);
  if (!edge) return null;
  const data = edge.data;

  const manual = data?.manualWaypoints ?? [];
  const hasManual = manual.length > 0;
  const nearWaypoint = !!at && manual.some(
    (wp) => Math.abs(wp.x - at.x) + Math.abs(wp.y - at.y) < HANDLE_PICK_RADIUS,
  );

  // On a bundled connection the shared trunk has its own handles, which act on the whole
  // bundle (#399); a pick on or near one of those goes to whichever handle is closer.
  const trunkMeta = data?.bundleId ? state.bundles[data.bundleId] : undefined;
  const trunkHandles = trunkMeta?.trunkWaypoints?.slice(1, -1) ?? [];
  const pickDist = (wp: { x: number; y: number }) => (at ? Math.abs(wp.x - at.x) + Math.abs(wp.y - at.y) : Infinity);
  const nearestTrunk = Math.min(...trunkHandles.map(pickDist));
  const trunkHandleIndex =
    nearestTrunk < HANDLE_PICK_RADIUS && nearestTrunk <= Math.min(...manual.map(pickDist))
      ? trunkHandles.findIndex((wp) => pickDist(wp) === nearestTrunk)
      : null;
  const onTrunk = !!at && !!trunkMeta && isOnTrunk(
    at, state.routedEdges?.[edgeId]?.waypoints, state.routedEdges?.[trunkRouteId(trunkMeta.id)]?.waypoints,
  );

  // Opened on a handle itself: a second one in the same spot would do nothing.
  const trunkRoute = trunkMeta && state.routedEdges?.[trunkRouteId(trunkMeta.id)]?.waypoints;
  const onHandle = !!at && [...manual, ...trunkHandles, ...(trunkRoute ? [trunkRoute[0], trunkRoute[trunkRoute.length - 1]] : [])]
    .some((wp) => wp.x === at.x && wp.y === at.y);

  const isStubbed = !!data?.linkedConnectionId;
  const isDirectAttach = data?.directAttach === true;
  const hasMismatch = data?.connectorMismatch === true;
  const allowIncompatible = data?.allowIncompatible === true;

  // A stub leg ends at a tag; the connection's real ends are the source leg's source
  // and the target leg's target. Patch hops (#232) live on the source leg.
  const legs = stubLegs(nodes, edges, edge);
  const sourceEnd = legs?.sourceLeg ?? edge;
  const targetEnd = legs?.targetLeg ?? edge;
  const patchEdge = sourceEnd;

  // Go to Source/Destination: the same far-device walk the stub tag text uses, so a far
  // device behind a hidden adapter is the device the tag names, not the undrawn adapter.
  let sourceDeviceId = sourceEnd.source;
  let targetDeviceId = targetEnd.target;
  if (legs && data?.linkedConnectionId) {
    const link = data.linkedConnectionId;
    const hidden = state.hiddenAdapterNodeIds;
    sourceDeviceId = resolveStubLegFarEnd(legs.targetLeg, link, "target", nodes, edges, hidden)?.far.nodeId ?? sourceDeviceId;
    targetDeviceId = resolveStubLegFarEnd(legs.sourceLeg, link, "source", nodes, edges, hidden)?.far.nodeId ?? targetDeviceId;
  }

  const bundleId = data?.bundleId;
  const inBundle = !!bundleId && (state.bundles[bundleId]?.id != null
    || edges.filter((e) => e.data?.bundleId === bundleId).length >= 2);

  // Bundle-from-selection: offered when ≥2 connections are selected and this one is among
  // them — so you can bundle a highlighted set without opening the bulk-edit panel. Hidden
  // when the selection is already a single intact bundle (use the in-bundle items instead).
  const selectedEdgeObjs = edges.filter((e) => e.selected);
  const selectedBundleIds = [...new Set(selectedEdgeObjs.map((e) => e.data?.bundleId).filter(Boolean))];
  const selectionIsOneBundle =
    selectedBundleIds.length === 1 && selectedEdgeObjs.every((e) => e.data?.bundleId === selectedBundleIds[0]);
  const canBundleSelection =
    selectedEdgeObjs.length >= 2 && selectedEdgeObjs.some((e) => e.id === edgeId) && !selectionIsOneBundle;

  // Bulk stub/unstub (#349): same "≥2 selected and this one is among them" gate as
  // bundling, but counted in logical connections — a stubbed connection is two selected
  // legs and must not read as two connections. Unlike bundling it reads the selection
  // through the stub tags too, so a stubs-only selection still offers unstub.
  const stubSelectionEdges = selectedConnectionEdges(nodes, edges);
  const unstubbedSelected = stubSelectionEdges.filter((e) => !e.data?.linkedConnectionId);
  const stubbedSelectedLinkIds = stubbedLinkIdsOf(stubSelectionEdges);
  const canBulkStub =
    unstubbedSelected.length + stubbedSelectedLinkIds.length >= 2
    && stubSelectionEdges.some((e) => e.id === edgeId);

  const srcNode = nodes.find((n) => n.id === sourceEnd.source);
  const tgtNode = nodes.find((n) => n.id === targetEnd.target);
  const isTrunkEdge = !!(
    resolvePort(srcNode, sourceEnd.sourceHandle)?.isMulticable
    || resolvePort(tgtNode, targetEnd.targetHandle)?.isMulticable
  );

  // The adapter label reads the same resolved rule the canvas draws by, so it always
  // names the state on screen (#425); an adapter without a leg on each side can't be
  // drawn hidden, so it offers no Hide.
  const adapterId = connectionAdapterId(edge, nodes);
  const adapterNode = adapterId ? nodes.find((n) => n.id === adapterId) : undefined;
  const adapterData = adapterNode?.data as DeviceData | undefined;
  const adapterIsHidden = isAdapterNodeHidden(adapterNode, state.hideAdapters, edges);

  return {
    edge,
    offerAddHandle: !!at && !onHandle,
    offerRemoveHandle: nearWaypoint || trunkHandleIndex !== null,
    hasManual,
    onTrunk,
    trunkHandleIndex,
    hasTrunkRoute: !!trunkMeta?.trunkWaypoints,
    isStubbed,
    isCableIdHidden: data?.hideCableId === true,
    cableIdMode: (data?.cableIdLabelMode as "endpoint" | "midpoint" | undefined) ?? state.cableIdLabelMode,
    lineStyle: (data?.lineStyle as LineStyle | undefined) ?? "solid",
    lineWidth: effectiveLineWidth(data),
    customColor: (data?.color as string | undefined) ?? "",
    isDirectAttach,
    isTrunkEdge,
    offerAllowIncompatible: hasMismatch || allowIncompatible,
    allowIncompatible,
    patchEdge,
    sourceDeviceId,
    targetDeviceId,
    isPatched: (patchEdge.data?.patchHops?.length ?? 0) > 0,
    inBundle,
    bundleSelectionCount: canBundleSelection ? selectedEdgeObjs.length : 0,
    bulkStubCount: canBulkStub ? unstubbedSelected.length : 0,
    bulkUnstubCount: canBulkStub ? stubbedSelectedLinkIds.length : 0,
    adapterId,
    adapterIsHidden,
    canToggleAdapter: !!adapterId && (adapterIsHidden || canHideAdapter(adapterId, edges)),
    adapterHasOverride: !!adapterData?.adapterVisibility && adapterData.adapterVisibility !== "default",
  };
}

/** The leg of a stubbed connection that ends at this tag — the cable a right-click on
 *  the tag stands in for, i.e. the short leg drawn right next to it (#441). */
export function stubTagLeg(
  nodes: readonly SchematicNode[],
  edges: readonly ConnectionEdge[],
  tagId: string,
): ConnectionEdge | undefined {
  const tag = nodes.find((n) => n.id === tagId && n.type === "stub-label");
  const linkedId = (tag?.data as StubLabelData | undefined)?.linkedConnectionId;
  if (!linkedId) return undefined;
  return edges.find(
    (e) => e.data?.linkedConnectionId === linkedId && (e.source === tagId || e.target === tagId),
  );
}
