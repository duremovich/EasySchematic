import { mergeTemplates, templateKey, type ReplacedTemplate, type TemplateImportCounts } from "./templateMerge";
import { create } from "zustand";
import {
  applyNodeChanges,
  applyEdgeChanges,
  reconnectEdge,
  type OnNodesChange,
  type OnEdgesChange,
  type OnConnect,
  type Connection,
  type Edge,
} from "@xyflow/react";
import type {
  CanvasImageData,
  DeviceNode,
  DeviceData,
  SchematicNode,
  ConnectionEdge,
  ConnectionData,
  DeviceTemplate,
  OwnedGearItem,
  Port,
  SchematicFile,
  SchematicPage,
  RackElevationPage,
  PrintSheetPage,
  PrintViewport,
  RackData,
  RackDevicePlacement,
  RackAccessory,
  TitleBlock,
  TitleBlockLayout,
  TemplatePreset,
  InstalledSlot,
  SlotDefinition,
  CustomTemplateGroup,
  CustomTemplateMeta,
  BundleMeta,
  PatchHop,
  PatchSegmentOverride,
  PatchPanelViewPage,
} from "./types";
import type { ReactFlowInstance } from "@xyflow/react";
import type { SignalType, ConnectorType, ScrollConfig, LineStyle, LabelCaseMode, DistanceSettings, PanMode, StubLabelPageMode, DefaultConnectionType, ProjectStatus } from "./types";
import { defaultStubPlacement, healStubPortAlignment, nearestStubHandleSide, reconcileStubPairs, stubTagEndOf, STUB_H_EST, STUB_W_EST } from "./stubPlacement";
import { placeClearOfContent } from "./importPlacement";
import { isRackRunFree, rackHeightClashes } from "./rackLink";
import { estimateDeviceHeight, getPortAbsolutePositions, parentOffsetFromMap, settleTagsAfterMove, tagHostId } from "./snapUtils";
import { stampNewDevice } from "./deviceWidth";
import { reanchorWidthChanges } from "./deviceWidthRefit";
import { transformLabel } from "./labelCaseUtils";
import { findFreeAdapterSlot, ADAPTER_GAP, DEVICE_W_EST } from "./adapterPlacement";
import { boxAt, existingPage, roomOfPage, roomView, shiftIntoFrame } from "./roomViews";
import { adapterLegs, resolveHiddenAdapterIds, syncHiddenAdapterStyles } from "./adapterVisibility";
import { findPortByHandle, reattachHandles, strippedHandleId } from "./portHandles";
import { textStubSideForPort, textStubBoxPosition } from "./textStub";
import { DEFAULT_SCROLL_CONFIG, DEFAULT_LABEL_CASE, DEFAULT_DISTANCE_SETTINGS, DEFAULT_PAN_MODE, DEFAULT_STUB_LABEL_SHOW_ARROW, DEFAULT_STUB_LABEL_SHOW_PORT, DEFAULT_STUB_LABEL_SHOW_ROOM, DEFAULT_STUB_LABEL_PAGE_MODE, DEFAULT_STUB_LABEL_MODE, DEFAULT_CONNECTION_TYPE, portSide } from "./types";
import {
  loadAppDefaultHeaderColor,
  normalizeHeaderColor,
  resolveDeviceHeaderColor,
  saveAppDefaultHeaderColor,
} from "./deviceHeaderColor";
import {
  loadAppDefaultStubLabelMode,
  normalizeStubLabelMode,
  resolveDefaultStubLabelMode,
  saveAppDefaultStubLabelMode,
} from "./stubLabelModeDefault";
import { pairKey } from "./roomDistance";
import type { Orientation } from "./printConfig";
import { computeAlignment, resolveAlignmentOverlaps, type AlignOperation } from "./alignUtils";
import { addImageSrc, putImagesIn, removeUnusedImages, takeImagesOut, whenImageNotKept } from "./canvasImages";
import { moveNoteLayers, noteLayerCables, type NoteLayerMove } from "./noteLayers";
import { CURRENT_SCHEMA_VERSION, STUB_LABEL_Z_INDEX, migrateSchematic } from "./migrations";
import { newBundleId, trunkAlongMembers, bundleJoiner, bundleLeaver, gcBundles, reconcileBundleNodes, bundleJunctionsFor, splitMemberWaypoints, syncBundlesFromNodes, spliceTrunkHandles, withTrunk, mapTrunk, freezeBundle, unfreezeBundle, trunkRouteId, withoutTrunkPoints } from "./bundles";
import { computeBundleTrunk, type BundleEndpoint } from "./routing/bundleRoute";
import { buildHandleSnapshot } from "./routing/handleSnapshot";
import { requestRoutes, setRoutingResultHandler, cancelRouting as cancelRoutingClient, type RoutingResult } from "./routing/routingClient";
import { reconcileWaypointNodes, syncEdgesFromWaypointNodes, spliceWaypointsForRemovedNodes } from "./waypointSync";
import { orthogonalize, extractSegments, segmentsCross, type RoutedEdge, type CrossingPoint } from "./edgeRouter";
import { simplifyWaypoints, waypointsToSvgPath, waypointsToSvgPathWithHops } from "./pathfinding";
import { areConnectorsCompatible, needsAdapter, findAdaptersForConnectorBridge, findAdaptersForSignalBridge, resolveSignalBridgePorts, resolveConnectorBridgePorts, NETWORK_SIGNAL_TYPES, BARE_WIRE_CONNECTORS, areSignalsCompatibleViaConnector, areSignalPairsCompatible, effectiveSignalType } from "./connectorTypes";
import { connectorLabel, registerTypes, signalCssColor, signalLabel } from "./typeRegistry";
import { normalizeTypeDefs, type CustomTypeDefs, type CustomTypeKind } from "./customTypes/model";
import { embeddedTypesFor, libraryTypesFor } from "./documentTypes";
import { importUserTypes } from "./userTypes";
import type { DeviceSlotSnapshot } from "./deviceEditorHistory";
import { hasRackHeight, inferRackHeightU, inferRackForm, uToMm, shelfFootprintMm, shelfInnerWidthMm } from "./rackUtils";
import { DEVICE_TEMPLATES } from "./deviceLibrary";
import { createDefaultLayout } from "./titleBlockLayout";
import { sanitizeNoteHtml } from "./sanitizeHtml";
import { getTemplateById } from "./templateApi";
import { applySlotOverride, dropBakedCardPorts, splitSlotOverrides } from "./slotDefinitions";
import { DEFAULT_BRIDGE_PORT } from "./mcp/protocol";
import { syncChangesDevice, syncDeviceWithTemplate, type KeptPorts, type SyncResult } from "./templateSync";
import { chooseNewHandleSuffix, printedJackNumber, type SwapPlan, type NewPortRef } from "./deviceSwap";
import { getSignalColorOverrides, applySignalColors, loadSignalColors, saveSignalColors } from "./signalColors";
import { computeCableSchedule, planCableRenumber } from "./cableSchedule";
import {
  normalizeCableIdDigits,
  normalizeCableIdPrefix,
  CABLE_ID_DIGITS_DEFAULT,
  CABLE_ID_SEQUENTIAL_PREFIX_DEFAULT,
  type CableNamingOptions,
} from "./cableIdFormat";

/** The schematic's cable-ID format as computeCableSchedule options. */
export function cableNamingOptions(s: {
  cableNamingScheme: "sequential" | "type-prefix";
  cableIdDigits?: number;
  cableIdPrefixes?: Record<string, string>;
  cableIdSequentialPrefix?: string;
}): CableNamingOptions {
  return {
    scheme: s.cableNamingScheme,
    digits: s.cableIdDigits ?? CABLE_ID_DIGITS_DEFAULT,
    prefixes: s.cableIdPrefixes ?? {},
    sequentialPrefix: s.cableIdSequentialPrefix ?? CABLE_ID_SEQUENTIAL_PREFIX_DEFAULT,
  };
}

/** Load the cable-ID format fields from a saved schematic, dropping invalid values. */
function resolveCableIdFormat(data: {
  cableIdDigits?: unknown;
  cableIdPrefixes?: unknown;
  cableIdSequentialPrefix?: unknown;
}): { cableIdDigits: number; cableIdPrefixes: Record<string, string>; cableIdSequentialPrefix: string } {
  const prefixes: Record<string, string> = {};
  if (data.cableIdPrefixes && typeof data.cableIdPrefixes === "object") {
    for (const [k, v] of Object.entries(data.cableIdPrefixes as Record<string, unknown>)) {
      const p = normalizeCableIdPrefix(v);
      if (p) prefixes[k] = p;
    }
  }
  return {
    cableIdDigits: data.cableIdDigits === undefined ? CABLE_ID_DIGITS_DEFAULT : normalizeCableIdDigits(data.cableIdDigits),
    cableIdPrefixes: prefixes,
    cableIdSequentialPrefix: normalizeCableIdPrefix(data.cableIdSequentialPrefix) ?? CABLE_ID_SEQUENTIAL_PREFIX_DEFAULT,
  };
}
import { getPanelOccupancy, isPatchPoint, isPortAvailable, movePanelHops, withSegmentOverride } from "./patchCircuits";
import { exclusiveConflictMessage, newExclusiveConflicts } from "./exclusivePorts";
import { autoFillSheetForRack } from "./printSheetAutoFill";
import { remapNormals } from "./normalling";
import { allocateEdgeId, maxEdgeCounterFromIds, newLinkedConnectionId, uniqueId, uniquifyEdgeIds } from "./idUtils";

/** Fix UTF-8 → Windows-1252 double-encoding in string values (e.g. → becomes â†').
 *  Applied on import so old/corrupted saves display correctly. */
function repairMojibake(obj: unknown): unknown {
  if (typeof obj === "string") {
    return obj
      .replace(/\u00e2\u2020\u2019/g, "\u2192")  // â†' → →
      .replace(/\u00e2\u2020\u2018/g, "\u2191")  // â†' → ↑
      .replace(/\u00e2\u2020\u201c/g, "\u2193")  // â†" → ↓
      .replace(/\u00e2\u2020\u201d/g, "\u2194");  // â†" → ↔
  }
  if (Array.isArray(obj)) return obj.map(repairMojibake);
  if (obj && typeof obj === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) out[k] = repairMojibake(v);
    return out;
  }
  return obj;
}

/** Resolve the rendered stroke color for a connection. Direct-attach always wins as gray;
 *  otherwise per-connection `color` override beats the signal color (`signalCssColor`). */
function resolveEdgeStroke(data: ConnectionData | undefined): string {
  if (!data) return signalCssColor("custom");
  if (data.directAttach) return "#9ca3af";
  if (data.color) return data.color;
  return signalCssColor(data.signalType ?? "custom");
}

const STORAGE_KEY = "easyschematic-autosave";
const TEMPLATES_KEY = "easyschematic-custom-templates";
const TEMPLATE_META_KEY = "easyschematic-custom-template-meta";
const CATEGORY_ORDER_KEY = "easyschematic-category-order";
const MINIMAP_PREF_KEY = "easyschematic-show-minimap";
const MCP_ENABLED_KEY = "easyschematic-mcp-enabled";
const MCP_TOKEN_KEY = "easyschematic-mcp-token";
const MCP_PORT_KEY = "easyschematic-mcp-port";
const MCP_EDIT_LOCKED_ROOMS_KEY = "easyschematic-mcp-edit-locked-rooms";

/** Minimap visibility is an editor preference (not document data), persisted to
 *  localStorage and shared across schematics/sessions. Default visible. (#210) */
function loadShowMinimap(): boolean {
  try {
    return localStorage.getItem(MINIMAP_PREF_KEY) !== "0";
  } catch {
    return true;
  }
}

/** MCP bridge (Beta) editor preferences — persisted to localStorage, not the
 *  schematic file. Off by default; the bridge only connects once enabled. */
function loadMcpEnabled(): boolean {
  try {
    return localStorage.getItem(MCP_ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}
/** Whether the assistant may change locked rooms (#488). Kept out of the schematic file on
 *  purpose: opening someone else's file must not grant it. */
function loadMcpEditLockedRooms(): boolean {
  try {
    return localStorage.getItem(MCP_EDIT_LOCKED_ROOMS_KEY) === "1";
  } catch {
    return false;
  }
}
function loadMcpToken(): string {
  try {
    return localStorage.getItem(MCP_TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}
function loadMcpPort(): number {
  try {
    const raw = Number(localStorage.getItem(MCP_PORT_KEY));
    return Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_BRIDGE_PORT;
  } catch {
    return DEFAULT_BRIDGE_PORT;
  }
}

export const CATEGORY_ORDER_DEFAULT: string[] = [
  "Sources",
  "Peripherals",
  "Switching",
  "Processing",
  "Distribution",
  "Displays",
  "Projection",
  "Recording",
  "Mixing Consoles",
  "Powered Mixers",
  "Audio",
  "Audio I/O",
  "Microphones",
  "Speakers",
  "Amplifiers",
  "Networking",
  "Codecs",
  "KVM / Extenders",
  "Wireless",
  "LED Video",
  "Media Servers",
  "Lighting",
  "Control",
  "Audio Expansion",
  "Expansion Cards",
  "Storage",
  "Storage Media",
  "Infrastructure",
  "Intercom",
  "Monitoring",
  "Cloud Services",
  "Cable Accessories",
];

/** Migrate legacy scrollBehavior to ScrollConfig, or use provided scrollConfig */
function resolveScrollConfig(data: { scrollBehavior?: string; scrollConfig?: Partial<ScrollConfig> }): ScrollConfig {
  if (data.scrollConfig) return { ...DEFAULT_SCROLL_CONFIG, ...data.scrollConfig };
  if (data.scrollBehavior === "pan") return { ...DEFAULT_SCROLL_CONFIG, scroll: "pan-y", shiftScroll: "pan-x", ctrlScroll: "zoom" };
  return { ...DEFAULT_SCROLL_CONFIG };
}

/** True if the scroll config matches the default (omit from JSON when saving) */
function isDefaultScrollConfig(c: ScrollConfig): boolean {
  return c.scroll === DEFAULT_SCROLL_CONFIG.scroll
    && c.shiftScroll === DEFAULT_SCROLL_CONFIG.shiftScroll
    && c.ctrlScroll === DEFAULT_SCROLL_CONFIG.ctrlScroll
    && c.zoomSpeed === DEFAULT_SCROLL_CONFIG.zoomSpeed
    && c.panSpeed === DEFAULT_SCROLL_CONFIG.panSpeed
    && c.trackpadEnabled === DEFAULT_SCROLL_CONFIG.trackpadEnabled;
}

/** Coerce a persisted labelCase value to a known mode. Anything unrecognized falls back to default. */
function resolveLabelCase(v: unknown): LabelCaseMode {
  return v === "uppercase" || v === "lowercase" || v === "capitalize" || v === "as-typed"
    ? v
    : DEFAULT_LABEL_CASE;
}

/** Guard: don't persist empty state before initial load completes */
let hydrated = false;

// Every tab of the browser shares the one autosave, so each write is marked with the tab that
// made it. The mark is stored beside the autosave, never in the schematic.
const AUTOSAVE_WRITER_KEY = "easyschematic-autosave-writer";
const tabId = uniqueId("tab");
/** Storage was full or unavailable, so the autosave is older than the open schematic. */
let autosaveWriteFailed = false;

/** The length also catches a write by an older version of the app, which leaves no mark. */
const autosaveMark = (raw: string) => `${tabId}:${raw.length}`;

function markAutosaveAsOurs(raw: string) {
  try {
    localStorage.setItem(AUTOSAVE_WRITER_KEY, autosaveMark(raw));
  } catch {
    // Without the mark we just don't trust the autosave when coming back to the canvas.
  }
}

/** Whether the autosave holds what this tab has open, rather than another tab's schematic. */
function autosaveIsOurs(): boolean {
  if (autosaveWriteFailed) return false;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw !== null && localStorage.getItem(AUTOSAVE_WRITER_KEY) === autosaveMark(raw);
  } catch {
    return false;
  }
}

// The shared autosave holds whichever tab saved last, so a reload (an app update does one too)
// used to swap in another tab's schematic. Each tab therefore keeps its own copy as well:
// sessionStorage survives a reload of the same tab and is seen by no other. A new tab has
// none and starts from the shared autosave.
const TAB_AUTOSAVE_KEY = "easyschematic-autosave-tab";
/** A tab copy that couldn't be read is set aside here, so it isn't lost. */
const TAB_AUTOSAVE_UNREADABLE_KEY = "easyschematic-autosave-tab-unreadable";

/** Written into each autosave, never into the schematic file: which open document it is, and
 *  when it was saved. Tells a newer save of the same schematic from a different schematic. */
interface AutosaveStamp { doc: string; at: number }
/** The open document's id. A tab that starts from the shared autosave takes the id over;
 *  opening or creating another schematic (a new `docSeq`) makes a new one. */
let autosaveDoc: { seq: number; id: string } | null = null;

function stampOf(parsed: { autosave?: AutosaveStamp; name?: string }, raw: string): AutosaveStamp {
  // Saved before there were stamps: two tabs that read the same text still agree on the id.
  return parsed.autosave ?? { doc: `unstamped-${raw.length}-${parsed.name ?? ""}`, at: 0 };
}

/** The autosave to load. This tab's own, unless the shared one is a later save of the same
 *  schematic, made in another tab: the older copy would then overwrite that newer work. */
function pickAutosave(own: string | null, shared: string | null): string | null {
  if (!own || !shared || own === shared) return own ?? shared;
  try {
    const mine = JSON.parse(own), theirs = JSON.parse(shared);
    const a = stampOf(mine, own), b = stampOf(theirs, shared);
    const same = a.doc === b.doc || (!!mine.cloudSchematicId && mine.cloudSchematicId === theirs.cloudSchematicId);
    return same && b.at > a.at ? shared : own;
  } catch {
    return own; // whichever can't be read is dealt with on loading
  }
}

function readTabAutosave(): string | null {
  try {
    return sessionStorage.getItem(TAB_AUTOSAVE_KEY);
  } catch {
    return null; // not available here
  }
}

function writeTabAutosave(raw: string) {
  try {
    sessionStorage.setItem(TAB_AUTOSAVE_KEY, raw);
  } catch {
    // Too big: an older copy would win over the newer shared autosave on reload, so drop it.
    try { sessionStorage.removeItem(TAB_AUTOSAVE_KEY); } catch { /* not available here */ }
  }
}

// Re-exported from gridConstants so existing `import { GRID_SIZE } from "./store"`
// call sites keep working. Utility modules that the store also depends on (e.g.
// snapUtils) must import directly from "./gridConstants" — pulling it through
// the store causes a TDZ error on first load because of the cycle.
export { GRID_SIZE } from "./gridConstants";
import { GRID_SIZE } from "./gridConstants";

/** Snap all node positions to the grid. Mutates the array in place.
 *  Stub labels are skipped — they store sub-grid Y to center the box on a
 *  port row (box height ≈13–14px, half of which would round away). Snapping
 *  them shifted the label down a few px on every load. */
/** Member-endpoint Y resolver for bundle junction placement: the live routed waypoints'
 *  first/last points are the exact pins. Returns null per end when the edge isn't routed
 *  (reconcile falls back to device-box centerY). */
function routedEndpointY(routedEdges: Record<string, RoutedEdge>) {
  return (edge: ConnectionEdge, end: "source" | "target"): number | null => {
    const wps = routedEdges[edge.id]?.waypoints;
    if (!wps || wps.length < 2) return null;
    return end === "source" ? wps[0].y : wps[wps.length - 1].y;
  };
}

/** The handles that freeze a connection on its current route. Where its bundle's trunk has
 *  handles of its own, the shared section stays with them: copied onto each member it
 *  would send that cable along the trunk twice, and leave it behind when the trunk moves. */
function frozenHandles(
  state: { bundles: Record<string, BundleMeta>; routedEdges: Record<string, RoutedEdge> },
  edge: ConnectionEdge,
  route: RoutedEdge,
): { x: number; y: number }[] {
  const interior = route.waypoints.slice(1, -1);
  const bid = edge.data?.bundleId;
  const trunk = bid && state.bundles[bid]?.trunkWaypoints ? state.routedEdges[trunkRouteId(bid)] : undefined;
  return trunk ? withoutTrunkPoints(interior, trunk.waypoints) : interior;
}

/** A corrupt save (hand-merged Dropbox conflict) can carry a cyclic parentId
 *  chain. The store's own walks are cycle-guarded, but React Flow's parent
 *  resolution and the edge router are not — detach the node that closes each
 *  cycle so the schematic can actually render (#322). */
function breakParentCycles(nodes: SchematicNode[]): SchematicNode[] {
  const byId = new Map<string, SchematicNode>();
  for (const n of nodes) byId.set(n.id, n);
  for (const n of nodes) {
    const seen = new Set<string>();
    let cur: SchematicNode | undefined = n;
    while (cur?.parentId) {
      if (seen.has(cur.id)) {
        cur.parentId = undefined;
        break;
      }
      seen.add(cur.id);
      cur = byId.get(cur.parentId);
    }
  }
  return nodes;
}

function snapNodesToGrid(nodes: SchematicNode[]): SchematicNode[] {
  for (const n of nodes) {
    // Stub labels are healed against their REAL partner port at routing time
    // (healStubPortAlignment in recomputeRoutes) — DOM-measured ports can sit a few px
    // off the model grid, so snapping the stub to the abstract grid here would BREAK
    // colinearity with such ports (kink at the label). Leave their stored Y alone.
    // Text stubs (#196) store the same sub-grid, port-centred Y for the same reason.
    if (n.type === "stub-label" || n.type === "text-stub") continue;
    // Rounding RELATIVE coords is safe here even for parented nodes: this pass
    // snaps every ancestor room too, so each ancestor origin lands on a grid
    // multiple and the child's absolute position comes out grid-aligned. Room
    // origins only go off-grid through LATER geometry edits (edge-aligned
    // resizes) — snapRoomChildrenToGrid re-snaps children in absolute space
    // when that happens (#322).
    n.position.x = Math.round(n.position.x / GRID_SIZE) * GRID_SIZE;
    n.position.y = Math.round(n.position.y / GRID_SIZE) * GRID_SIZE;
  }
  return nodes;
}

/** Apply interaction flags on rooms and pictures based on lock state. Mutates in place.
 *  Ensures flags are always consistent, even for old save files that may
 *  be missing className/selectable/draggable. */
function applyRoomLockState(nodes: SchematicNode[]): void {
  for (const n of nodes) {
    if (n.type === "room" || n.type === "image") {
      const { locked } = n.data;
      if (locked) {
        n.draggable = false;
        n.selectable = false;
        n.className = "locked";
      } else {
        n.draggable = undefined;
        n.selectable = true;
        n.className = undefined;
      }
    }
  }
}

export interface Toast {
  id: string;
  message: string;
  type: "error" | "success" | "info";
}

interface Clipboard {
  nodes: SchematicNode[];
  edges: ConnectionEdge[];
  /** Meta of every bundle a copied connection belongs to, keyed by the ORIGINAL bundle id.
   *  Its trunk override advances with each paste, like the connections' waypoints. */
  bundles: Record<string, BundleMeta>;
  /** Height of the copied selection's bounding box, used for paste offset */
  boundsHeight: number;
}

/** A connection that a port edit left invalid, awaiting a user decision (#306). */
export interface PortEditConflict {
  edgeId: string;
  source: string;
  target: string;
  sourceHandle: string | null;
  targetHandle: string | null;
  sourcePort: Port;
  targetPort: Port;
  /** Effective connector each end of this cable actually plugs into — a passthrough
   *  port's front/rear face connector, a plain port's connectorType. */
  sourceConnector?: ConnectorType;
  targetConnector?: ConnectorType;
  /** Effective signal at each end (resolves inherited passthrough signals). */
  sourceSignal: SignalType;
  targetSignal: SignalType;
  /** "incompatible" covers failures no adapter can bridge — a direction flip,
   *  a revoked multi-connect, a multicore toggle on one end. */
  reason: "signal-mismatch" | "connector-mismatch" | "incompatible";
  /** Set when an attempted adapter insertion could not bridge this cable, so the
   *  dialog can say so and offer the remaining resolutions. */
  adapterFailed?: boolean;
}

/**
 * What a re-route drag did to the connection it grabbed. "stub-label-end" means the drag
 * was holding a stub tag rather than a real connection end: the tag is not a port, so
 * nothing was changed and no undo step was pushed (#318). Both device ends of a stubbed
 * connection are true ends and behave like any other — dropped on a port they re-route,
 * dropped in empty space they disconnect.
 */
export type ReconnectOutcome = "reconnected" | "deleted" | "stub-label-end" | "none";

/** Keeps a device or note where it is when room membership is worked out again: true if
 *  `node` may not move to room `toRoomId` (undefined = out of every room). Used by the MCP
 *  bridge for locked rooms. */
export type HoldInRoom = (node: SchematicNode, toRoomId: string | undefined) => boolean;

interface SchematicState {
  nodes: SchematicNode[];
  edges: ConnectionEdge[];
  schematicName: string;
  /** Bumped when a new schematic is wholesale-loaded (import, share link, demo, autosave hydrate). Canvas refits its viewport when this changes. */
  loadSeq: number;
  /** Which schematic is open: raised only when a different one replaces it. Unlike loadSeq it
   *  stays put when coming back to the Schematic tab reloads the same one from autosave. */
  docSeq: number;
  editingNodeId: string | null;
  creatingNodeId: string | null;
  customTemplates: DeviceTemplate[];
  ownedGear: OwnedGearItem[];
  showOwnedGearPane: boolean;
  libraryActiveTab: "devices" | "owned";

  // React Flow handlers
  onNodesChange: OnNodesChange<SchematicNode>;
  onEdgesChange: OnEdgesChange<ConnectionEdge>;
  onConnect: OnConnect;

  // Actions
  addDevice: (template: DeviceTemplate, position: { x: number; y: number }) => void;
  /** removedStubLinks counts whole stubbed connections (both halves + both labels)
   *  cascaded away because only one half was selected; removedHiddenAdapters (present
   *  only when non-zero) counts hidden inline adapters deleted with their run (#426) —
   *  callers that need to report a cascade (the MCP bridge) can use them; UI callers
   *  ignore them. */
  removeSelected: () => { removedStubLinks: number; removedHiddenAdapters?: number };
  deleteNode: (nodeId: string) => void;
  deleteNodeAndChildren: (nodeId: string) => void;
  /** Reposition a single node within its current parent (one undo step). Does not
   *  reparent — used by the MCP bridge's move_device tool. */
  moveDevice: (nodeId: string, position: { x: number; y: number }) => void;
  /** Remove a single connection by id via the standard removeSelected path (so bundle
   *  GC, junction + waypoint reconciliation all run). Used by the bridge's
   *  delete_connection tool. */
  deleteConnection: (connectionId: string) => { removedStubLinks: number; removedHiddenAdapters?: number };
  /** Re-route one end of a connection onto a port the user dropped it on. Keeps the
   *  connection id — cable IDs, path handles and patch hops are all keyed by it. One
   *  undo step; a refused drop pushes none. */
  reconnectConnectionEnd: (oldEdge: Edge, newConnection: Connection) => ReconnectOutcome;
  /** A re-route drag released over empty space: disconnect the end being held, which
   *  deletes the connection. `draggedEndNodeId` is the node that end sits on. One undo
   *  step; a refused drop pushes none. */
  disconnectConnectionEnd: (edgeId: string, draggedEndNodeId: string | null) => ReconnectOutcome;
  copySelected: () => void;
  pasteClipboard: () => void;
  alignSelectedNodes: (op: AlignOperation) => void;
  isValidConnection: (connection: Connection) => boolean;
  /** Why isValidConnection refuses this connection, or null when it doesn't (#439). */
  explainConnectionRefusal: (connection: Connection) => ConnectionRefusal | null;
  /** True when a refused connection is a pass-through jack face that only won't mate,
   *  so onConnect takes it into the adapter flow (#449). The drag preview shows exactly
   *  these green. Never true during a re-route drag (a cable's end or a stub leg): a
   *  re-route onto a jack that won't mate is refused, and only a new connection gets the
   *  adapter flow. */
  opensJackAdapterFlow: (connection: Connection) => boolean;
  /** onConnect for a release the user aimed at a port. When the store refuses it
   *  outright (no connection, no adapter, no dialog), a toast says why (#439). A
   *  connection from a device to itself asks first (#380) — onConnect itself never
   *  does, so programmatic callers (the assistant's tools) are never held by a prompt.
   *  `rerouting` words it for a re-route drag, whose cable stays where it was. */
  connectOrExplain: (connection: Connection, opts?: { rerouting?: boolean }) => void;
  /** Click-to-connect onto a device's body: `connections` pair the port the gesture started
   *  from with each port of `nodeId` in turn. Makes the first one that fits, or else the
   *  first the adapter flow takes — one connection at most (#467). */
  connectToFirstPort: (nodeId: string, connections: Connection[]) => void;
  updateDeviceLabel: (nodeId: string, label: string) => void;
  batchUpdateDeviceLabels: (changes: { nodeId: string; label: string }[]) => void;
  updateDeviceShortName: (nodeId: string, shortName: string) => void;
  batchUpdateDeviceShortNames: (changes: { nodeId: string; shortName: string }[]) => void;
  updateDevice: (nodeId: string, data: DeviceData) => void;
  /** Merge a partial into device data — no renumbering, no port revalidation (for spreadsheet edits). */
  patchDeviceData: (nodeId: string, patch: Partial<DeviceData>) => void;
  /** Turn fit-width-to-labels mode on/off for several devices in one undo step (#418). */
  setDevicesFitWidth: (nodeIds: string[], fit: boolean) => void;
  /** Merge two paired ports into a single passthrough port and re-anchor their edges atomically. */
  convertPortsToPassthrough: (nodeId: string, inputPortId: string, outputPortId: string, newPort: import("./types").Port) => void;
  /** Merge every input/output port pair on a device into passthrough ports in one atomic undo step. */
  convertAllPairsToPassthrough: (
    nodeId: string,
    conversions: Array<{ inputPortId: string; outputPortId: string; newPort: import("./types").Port }>,
  ) => void;
  /** Reconcile a placed device against the latest version of its source template. */
  syncDeviceFromTemplate: (nodeId: string) => SyncResult | null;
  /**
   * Propagate an updated (or forked) template definition to every placed device on the
   * current schematic that references `sourceTemplateId`, reconciling each instance's ports
   * against `newTemplate` while preserving connections. Instances are re-pointed to
   * `newTemplate.id` (needed when forking a built-in device into a user template). Skips
   * `excludeNodeId` (the device being edited, which the editor saves itself). Runs as a
   * single undo step. Returns how many instances were updated (#127), and which of their
   * ports were kept only because they are still cabled or patched (#474).
   */
  propagateTemplateToInstances: (
    sourceTemplateId: string,
    newTemplate: DeviceTemplate,
    excludeNodeId?: string,
    /** The template as it was before this update (the stored user template, or the
     *  library template being forked), so copies whose port links were stripped still
     *  match renamed ports by id (#463). */
    previousTemplate?: DeviceTemplate,
  ) => { updated: number; kept: KeptPorts[] };
  /** The device editor's Update User Template / Update as Custom on the schematic: `updateDevice`
   *  for the edited device, then `propagateTemplateToInstances` for the others — as one undo step. `rackClashes`
   *  names the racked devices, the edited one included, that no longer fit where they are. */
  updateDeviceAndInstances: (
    nodeId: string,
    data: DeviceData,
    sourceTemplateId: string,
    newTemplate: DeviceTemplate,
    previousTemplate?: DeviceTemplate,
  ) => { updated: number; kept: KeptPorts[]; rackClashes: string[] };
  /** Replace a device in place with a different template, remapping connections per the plan. */
  swapDevice: (nodeId: string, plan: SwapPlan) => void;
  /** UI state: when set, the Swap Device dialog is open targeting this node. */
  deviceSwapTarget: { nodeId: string } | null;
  /** Swap or remove a card in a modular slot. Pass null cardTemplateId to empty the slot. */
  swapCard: (nodeId: string, slotId: string, cardTemplateId: string | null) => void;
  /** Add a new empty expansion slot to a device. */
  addSlot: (nodeId: string, slot: { label: string; slotFamily: string }) => void;
  addSlots: (nodeId: string, slots: { label: string; slotFamily: string }[]) => void;
  /** Update label / slotFamily on an existing installed slot. */
  updateSlot: (nodeId: string, slotId: string, patch: { label?: string; slotFamily?: string; hidden?: boolean }) => void;
  /** Remove a slot, its ports, descendant slots, and any edges connected to their ports. */
  removeSlot: (nodeId: string, slotId: string) => void;
  /** Device editor undo/redo of a slot edit (#412): put a device's slots, ports and the
   *  connections touching it back to a captured snapshot, as one undo step. */
  restoreDeviceSlotState: (nodeId: string, snapshot: DeviceSlotSnapshot) => void;
  setEditingNodeId: (id: string | null) => void;
  setCreatingNodeId: (id: string | null) => void;
  createAndEditDevice: (template: DeviceTemplate, position: { x: number; y: number }) => void;
  /** Cancel/Discard on a device placed by `createAndEditDevice` that was never applied:
   *  take it back off the schematic along with every canvas step pushed while its editor
   *  was open (slot edits, editor undo of them), not just the last one (#413). */
  discardProvisionalDevice: (nodeId: string) => void;
  addRoom: (label: string, position: { x: number; y: number }, size?: { width: number; height: number }, options?: { hold?: HoldInRoom }) => void;
  updateRoomLabel: (nodeId: string, label: string) => void;
  updateRoom: (nodeId: string, data: import("./types").RoomData) => void;
  /** `size` (px) resizes the shape from its top-left corner in the same undo step (#496). */
  updateAnnotation: (nodeId: string, data: Partial<import("./types").AnnotationData>, size?: { width: number; height: number }) => void;
  toggleRoomLock: (nodeId: string) => void;
  toggleEquipmentRack: (nodeId: string) => void;
  /** Put a picture on the canvas, behind the devices and cables (#186). */
  addImage: (picture: { src: string; width: number; height: number; name?: string }, center: { x: number; y: number }) => void;
  /** Change a picture. Takes no undo step of its own, so a slider can call it as it moves. */
  patchImage: (nodeId: string, patch: Partial<CanvasImageData>) => void;
  addNote: (position: { x: number; y: number }) => void;
  updateNoteHtml: (nodeId: string, html: string) => void;
  /** Move notes in the layer order (#495), as one undo step; a move that changes nothing adds none. */
  moveNotesInLayers: (nodeIds: string[], move: NoteLayerMove) => void;
  reparentNode: (nodeId: string, absolutePosition: { x: number; y: number }, options?: { skipUndo?: boolean }) => void;
  /** Place a device inside a specific room (set parentId) by routing through
   *  reparentNode, so parentId stays consistent with geometry. Atomic: if the
   *  device's center would not land inside `roomId` (outside its bounds, or inside a
   *  nested room), nothing changes. `relativePosition` is relative to the room's
   *  top-left and defaults to (16,16). Returns true only if the device was actually
   *  placed (committed), false on any no-op/reject — so a caller can't mistake an
   *  unchanged "already in this room" device for a successful placement. Used by the
   *  bridge's place_device_in_room tool. */
  placeDeviceInRoom: (nodeId: string, roomId: string, relativePosition?: { x: number; y: number }) => boolean;
  /** Re-evaluate room membership for every non-room node. Used after a room is
   *  created, resized, or moved so devices get parented/unparented to match
   *  the new layout. */
  reparentAllDevices: (options?: { skipUndo?: boolean; hold?: HoldInRoom }) => void;
  /** Called when a room's NodeResizer finishes. Snapshots undo and reconciles
   *  device membership against the new bounds. */
  onRoomResizeEnd: (nodeId: string, options?: { hold?: HoldInRoom }) => void;
  /** Re-snap every node parented (directly or transitively) under `roomId` onto
   *  the ABSOLUTE grid. Room geometry changes (drag, edge resize) shift children
   *  by the origin delta, which is not grid-aligned when the origin sits off-grid
   *  — ports then miss the routing grid and cables to outside devices kink (#322).
   *  `extraIds` widens the pass to nodes no longer under the room — a shrink can
   *  detach a former child at its shifted (off-grid) absolute position. */
  snapRoomChildrenToGrid: (roomId: string, extraIds?: ReadonlySet<string>) => void;

  // Undo/Redo
  pushSnapshot: () => void;
  setPendingUndoSnapshot: () => void;
  clearPendingUndoSnapshot: () => void;
  flushPendingSnapshot: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  undoSize: number;
  redoSize: number;

  // Selection
  selectAll: () => void;
  /** Put nodes back inside a room's frame, as one group, and make them part of the room.
   *  Takes no undo step: it finishes an edit that has already taken one. */
  keepInRoom: (nodeIds: readonly string[], roomId: string) => void;
  /** Select exactly the given edge ids (deselecting all other edges and all nodes). */
  selectEdges: (ids: string[]) => void;

  // Custom templates
  addCustomTemplate: (template: DeviceTemplate) => void;
  updateCustomTemplate: (id: string, template: DeviceTemplate) => void;
  removeCustomTemplate: (deviceType: string) => void;
  clearAllCustomTemplates: () => void;
  addOwnedGear: (template: DeviceTemplate, quantity?: number) => void;
  setOwnedGear: (items: OwnedGearItem[]) => void;
  updateOwnedGearQuantity: (templateKey: string, quantity: number) => void;
  removeOwnedGear: (templateKey: string) => void;
  setShowOwnedGearPane: (show: boolean) => void;
  setLibraryActiveTab: (tab: "devices" | "owned") => void;

  // Custom template organization (#62)
  customTemplateGroups: CustomTemplateGroup[];
  customTemplateOrder: string[];
  customTemplateGroupAssignments: Record<string, string>;
  reorderCustomTemplate: (deviceType: string, targetIndex: number) => void;
  moveCustomTemplateToGroup: (deviceType: string, groupId: string | null) => void;
  addCustomTemplateGroup: (label: string) => string;
  removeCustomTemplateGroup: (groupId: string) => void;
  renameCustomTemplateGroup: (groupId: string, label: string) => void;
  reorderCustomTemplateGroup: (groupId: string, newIndex: number) => void;
  toggleCustomGroupCollapsed: (groupId: string) => void;

  // Category order (#62)
  categoryOrder: string[] | null;  // null = use default CATEGORY_ORDER
  reorderCategory: (category: string, targetIndex: number) => void;
  resetCategoryOrder: () => void;

  // Edge data
  patchEdgeData: (edgeId: string, patch: Partial<import("./types").ConnectionData>) => void;
  batchPatchEdgeData: (changes: { edgeId: string; patch: Partial<import("./types").ConnectionData> }[]) => void;

  // Stub conversion (real React Flow nodes for the labels)
  convertEdgeToStubs: (edgeId: string, opts?: { silentBundleToast?: boolean }) => void;
  collapseStubsForEdge: (edgeId: string) => void;
  /** Stub every listed connection that isn't stubbed already, as one undo step (#349).
   *  Already-stubbed connections are left exactly as they are. */
  convertEdgesToStubs: (edgeIds: string[]) => void;
  /** Show every listed stubbed connection in full again, as one undo step (#349). Both
   *  legs of one stubbed connection may be listed; it collapses once. */
  collapseStubsForEdges: (edgeIds: string[]) => void;
  /** What a newly drawn connection becomes — a routed wire, or stubbed at both ends (#353). */
  defaultConnectionType: DefaultConnectionType;
  setDefaultConnectionType: (type: DefaultConnectionType) => void;

  // Manual edge routing
  setManualWaypoints: (edgeId: string, waypoints: { x: number; y: number }[]) => void;
  clearManualWaypoints: (edgeId: string) => void;
  /** Strip manual waypoints from EVERY connection so the whole schematic re-auto-routes
   *  from scratch. Undoable. Useful for vetting auto-route without resetting edges one by one. */
  clearAllManualWaypoints: () => void;
  deviceContextMenu: { nodeId: string; screenX: number; screenY: number } | null;
  setDeviceContextMenu: (menu: { nodeId: string; screenX: number; screenY: number } | null) => void;
  edgeContextMenu: { edgeId: string; screenX: number; screenY: number; flowX: number; flowY: number; initialEdit?: import("./connectionMenu").ConnectionTextField } | null;
  roomContextMenu: { nodeId: string; screenX: number; screenY: number } | null;
  stubLabelContextMenu: { nodeId: string; screenX: number; screenY: number } | null;
  textStubContextMenu: { nodeId: string; screenX: number; screenY: number } | null;
  imageContextMenu: { nodeId: string; screenX: number; screenY: number } | null;
  noteContextMenu: { nodeId: string; screenX: number; screenY: number } | null;
  portContextMenu: { nodeId: string; portId: string; screenX: number; screenY: number } | null;

  // Centralized edge routing
  routedEdges: Record<string, RoutedEdge>;
  /** Devices and rooms the canvas should bring into view once they are drawn, then clear.
   *  Not saved. */
  focusNodeIds: string[] | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  routingDebugData: any;
  recomputeRoutes: (rfInstance: ReactFlowInstance) => void;
  computeSimpleRoutes: (rfInstance: ReactFlowInstance) => void;
  /** Abort the in-flight auto-route pass (#207); keeps already-applied routes, clears isRouting. */
  cancelRouting: () => void;

  // Auto-route toggle
  autoRoute: boolean;
  toggleAutoRoute: () => void;
  /** Transient stash of per-edge waypoint state captured when toggling auto-route ON.
   *  Consumed (and cleared) when toggling back OFF so edges revert to their pre-toggle appearance.
   *  null = had no waypoints (L-shape), object = had waypoints. Not persisted/exported. */
  _edgeWaypointStash: Record<string, { manualWaypoints: { x: number; y: number }[]; autoRouteWaypoints?: boolean } | null> | null;
  /** The bundles as they were then, for their trunks; same lifetime. */
  _bundleStash: Record<string, BundleMeta> | null;
  /** The bundle each bundled connection was in when `_edgeWaypointStash` was taken. The stash no
   *  longer applies to one that has joined or left a bundle since. */
  _stashMembership: Record<string, string> | null;
  /** When true, the auto-route-off confirmation dialog is shown */
  autoRouteConfirmPending: boolean;
  /** Complete the pending toggle-off with the user's choice (true = keep A* routes, false = restore previous) */
  confirmAutoRouteOff: (preserve: boolean) => void;
  /** Cancel the pending toggle-off (dismiss dialog, auto-route stays ON) */
  cancelAutoRouteOff: () => void;

  // Edge interaction hitbox width (pixels)
  edgeHitboxSize: number;
  setEdgeHitboxSize: (size: number) => void;

  // Debug
  debugEdges: boolean;
  debugShowLabels: boolean;
  debugShowObstacles: boolean;
  debugShowPenalties: boolean;
  debugShowWaypoints: boolean;
  debugShowGrid: boolean;
  toggleDebugEdges: () => void;
  routingParamVersion: number;
  bumpRoutingParams: () => void;

  // Resize snap guides (shown while resizing rooms)
  resizeGuides: import("./snapUtils").GuideLine[];
  setResizeGuides: (guides: import("./snapUtils").GuideLine[]) => void;

  // Demo state — true when the demo schematic was auto-loaded for first-time visitors
  isDemo: boolean;

  // Drag state — edges freeze during drag and recalculate on drop
  isDragging: boolean;
  isRouting: boolean;
  overlapNodeId: string | null;

  // Print view (printView toggle is ephemeral; paper/orientation/scale are persisted)
  printView: boolean;
  printPaperId: string;
  printOrientation: Orientation;
  printScale: number;
  printCustomWidthIn: number;
  printCustomHeightIn: number;
  printOriginOffsetX: number;
  printOriginOffsetY: number;
  /** Print view title block shown on pages and in the PDF; hiding it gives its band to the drawing (#388). */
  printTitleBlockEnabled: boolean;
  /** Name shown in the off-page continuation boxes, in print view and in the PDF (#400). */
  printContinuationName: import("./types").ContinuationName;
  // Color key / signal legend for print view
  colorKeyEnabled: boolean;
  colorKeyCorner: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  colorKeyColumns: number;
  colorKeyPage: "first" | "last" | "all";
  colorKeyOverrides: Partial<Record<SignalType, boolean>> | undefined;
  cableCosts: Record<string, number> | undefined;
  setCableCost: (key: string, cost: number | undefined) => void;
  // Connection bundles — groups of ≥2 connections sharing one physical trunk (membership on edge.data.bundleId)
  bundles: Record<string, BundleMeta>;
  createBundle: (edgeIds: string[]) => void;
  dissolveBundle: (bundleId: string) => void;
  addToBundle: (bundleId: string, edgeIds: string[]) => void;
  removeFromBundle: (edgeIds: string[]) => void;
  setBundleMeta: (bundleId: string, patch: Partial<BundleMeta>) => void;
  /** Break-in, any trunk handles, break-out; undefined puts the trunk back on auto-routing. */
  setBundleTrunkWaypoints: (bundleId: string, trunkWaypoints: { x: number; y: number }[] | undefined) => void;
  // Room distance + cable-length estimation (#146)
  roomDistances: Record<string, number> | undefined;
  distanceSettings: DistanceSettings | undefined;
  setRoomDistance: (roomIdA: string, roomIdB: string, distance: number | undefined) => void;
  clearRoomDistance: (roomIdA: string, roomIdB: string) => void;
  setDistanceSettings: (partial: Partial<DistanceSettings>) => void;
  setPrintTitleBlockEnabled: (v: boolean) => void;
  setPrintContinuationName: (v: import("./types").ContinuationName) => void;
  setColorKeyEnabled: (v: boolean) => void;
  setColorKeyCorner: (c: "top-left" | "top-right" | "bottom-left" | "bottom-right") => void;
  setColorKeyColumns: (n: number) => void;
  setColorKeyPage: (p: "first" | "last" | "all") => void;
  setColorKeyOverrides: (o: Partial<Record<SignalType, boolean>> | undefined) => void;
  setPrintView: (v: boolean) => void;
  setPrintPaperId: (id: string) => void;
  setPrintOrientation: (o: Orientation) => void;
  setPrintScale: (s: number) => void;
  setPrintCustomWidthIn: (w: number) => void;
  setPrintCustomHeightIn: (h: number) => void;
  setPrintOriginOffset: (x: number, y: number) => void;

  // Title block
  titleBlock: TitleBlock;
  setTitleBlock: (tb: TitleBlock) => void;
  titleBlockLayout: TitleBlockLayout;
  setTitleBlockLayout: (layout: TitleBlockLayout) => void;

  // Signal colors & line styles
  signalColors: Partial<Record<SignalType, string>> | undefined;
  setSignalColors: (colors: Partial<Record<SignalType, string>>) => void;
  signalLineStyles: Partial<Record<SignalType, LineStyle>> | undefined;
  setSignalLineStyles: (styles: Partial<Record<SignalType, LineStyle>>) => void;

  /** The open file's own custom types (`SchematicFile.customTypes` as loaded): the type
   *  registry's `document` layer. Saves write what the drawing uses, not this verbatim. */
  documentTypes: CustomTypeDefs;
  /** Replace the open document's copy of a type (Preferences ▸ Custom types edits the
   *  library and, when the file carries the same id, this copy too). No-op when absent. */
  updateDocumentType: (kind: CustomTypeKind, def: { id: string }) => void;

  // Report layouts (pack list PDF settings, etc.)
  reportLayouts: Record<string, unknown>;
  setReportLayout: (key: string, layout: unknown) => void;
  reportHiddenColumns: Record<string, string[]>;
  /** Pass `undefined` to forget the preference entirely, restoring whatever default the
   *  table computes for itself (the Patch Panel Schedule's automatic single-face columns). */
  setReportHiddenColumns: (tableId: string, columnIds: string[] | undefined) => void;
  globalReportHeaderLayout: TitleBlockLayout | null;
  globalReportFooterLayout: TitleBlockLayout | null;
  setGlobalReportHeaderLayout: (layout: TitleBlockLayout) => void;
  setGlobalReportFooterLayout: (layout: TitleBlockLayout) => void;

  // View options
  hiddenSignalTypes: string;
  hiddenPinSignalTypes: string;
  hideUnconnectedPorts: boolean;
  templateHiddenSignals: Record<string, SignalType[]>;
  toggleSignalTypeVisibility: (type: SignalType) => void;
  togglePinSignalTypeVisibility: (type: SignalType) => void;
  setHideUnconnectedPorts: (hide: boolean) => void;
  showPortCounts: boolean;
  setShowPortCounts: (show: boolean) => void;
  setTemplateHiddenSignals: (templateId: string, hidden: SignalType[]) => void;
  showAllSignalTypes: () => void;

  // Template presets
  templatePresets: Record<string, TemplatePreset>;
  setTemplatePreset: (templateId: string, preset: TemplatePreset | null) => void;

  // Favorite templates
  favoriteTemplates: string[];
  toggleFavoriteTemplate: (templateKey: string) => void;

  // Scroll behavior (#19)
  scrollConfig: ScrollConfig;
  setScrollConfig: (v: ScrollConfig) => void;

  // Cable naming scheme (#1)
  cableNamingScheme: "sequential" | "type-prefix";
  setCableNamingScheme: (v: "sequential" | "type-prefix") => void;
  /** Cable ID format (Preferences → Cable IDs); saved per schematic. */
  cableIdDigits: number;
  setCableIdDigits: (v: number) => void;
  cableIdPrefixes: Record<string, string>;
  /** Set (or clear with undefined/"") the prefix override for one signal type. */
  setCableIdPrefix: (signalType: string, prefix: string | undefined) => void;
  cableIdSequentialPrefix: string;
  setCableIdSequentialPrefix: (v: string) => void;
  /** Rewrite EVERY cable ID to the current format (one undo step). Returns old -> new. */
  renumberAllCableIds: () => { from: string; to: string }[];

  // Label case preference — purely a display-time transform; data is never mutated.
  labelCase: LabelCaseMode;
  setLabelCase: (mode: LabelCaseMode) => void;

  // Left-drag canvas behavior: select box (default) or pan viewport.
  panMode: PanMode;
  setPanMode: (mode: PanMode) => void;

  // ISO 4217 currency code for cost display in reports (#158).
  currency: string;
  setCurrency: (code: string) => void;

  // Project lifecycle status (#P2-007). undefined = treated as Active.
  status: ProjectStatus | undefined;
  setProjectStatus: (status: ProjectStatus | undefined) => void;

  // Incompatible connection dialog (#6)
  pendingIncompatibleConnection: {
    connection: Connection;
    sourcePort: Port;
    targetPort: Port;
    reason: "signal-mismatch" | "connector-mismatch";
    /** When set, the adapter (or Connect Anyway) replaces this existing connection instead
     *  of joining a new one (#306). */
    replaceEdgeId?: string;
  } | null;
  dismissIncompatibleDialog: () => void;
  forceIncompatibleConnection: () => void;

  // Self-connection prompt (#380): a drawn or re-routed connection between two ports of
  // one device waits here for "Connect <device> to itself?" before it is made.
  pendingSelfConnection: {
    connection: Connection;
    /** Set when the prompt came from re-routing this existing connection's end. */
    reconnectEdge?: Edge;
  } | null;
  /** True when this connection loops a device back to itself and the canvas should ask
   *  first. A patch panel's front-to-front patch cable is a pass-through connection and
   *  never asks; neither does anything connectionRefusal refuses. */
  needsSelfConnectionConfirm: (connection: Connection) => boolean;
  /** Re-route `oldEdge` to `connection`, asking first when that makes a new self-loop.
   *  Programmatic callers use reconnectConnectionEnd directly. */
  reconnectOrConfirm: (oldEdge: Edge, connection: Connection) => ReconnectOutcome | "pending";
  confirmSelfConnection: () => void;
  dismissSelfConnection: () => void;
  /** Returns false when a replace-mode insertion could not resolve both adapter
   *  legs, in which case nothing was committed (#306). */
  insertAdapterBetween: (template: DeviceTemplate) => boolean;

  // Port-edit revalidation dialog (#306): connections a port edit made invalid
  pendingPortEditConflicts: PortEditConflict[] | null;
  resolvePortEditConflict: (edgeId: string, action: "disconnect" | "keep" | "adapter", adapterTemplate?: DeviceTemplate) => void;
  resolveAllPortEditConflicts: (action: "disconnect" | "keep") => void;
  dismissPortEditConflicts: () => void;

  // Adapter visibility (#adapter-overhaul)
  hideAdapters: boolean;
  setHideAdapters: (hide: boolean) => void;
  /** Set of node IDs for adapters that should be visually hidden */
  hiddenAdapterNodeIds: Set<string>;
  /** Set of edge IDs that are the "hidden half" of a virtual edge pair (no route, invisible) */
  hiddenVirtualEdgeIds: Set<string>;
  /** Map from edge ID to gradient colors for virtual edges bridging different signal types */
  virtualEdgeGradients: Record<string, { sourceColor: string; targetColor: string }>;

  // Patch panel view (#232)
  /** Transient: edge currently being patched from the Patch Panels page (assign mode). */
  patchAssignEdgeId: string | null;
  /** Transient: edge whose circuit is hover-traced on the Patch Panels page. */
  patchTracedEdgeId: string | null;
  setPatchAssignEdge: (edgeId: string | null) => void;
  setPatchTracedEdge: (edgeId: string | null) => void;
  /** Append a hop. Returns false (no-op) if the port is occupied or args don't resolve. */
  addEdgePatchHop: (edgeId: string, hop: PatchHop) => boolean;
  /** Remove all hops + segment overrides from a connection. */
  clearEdgePatchHops: (edgeId: string) => void;
  /** Set/merge one segment's override. Empty strings clear the field. */
  setPatchSegmentOverride: (edgeId: string, segIndex: number, patch: PatchSegmentOverride) => void;
  /** Create an off-canvas patch panel device from a template. Returns the node id. */
  addOffCanvasPanel: (template: DeviceTemplate) => string;
  /** Toggle a patch panel between canvas and off-canvas. Blocked (returns false) when
   *  moving OFF canvas with wired edges attached. */
  setPanelOffCanvas: (nodeId: string, offCanvas: boolean) => boolean;
  /** Single-instance page: returns the existing page id when one already exists. */
  addPatchPanelPage: () => string;
  removePatchPanelPage: (pageId: string) => void;
  renamePatchPanelPage: (pageId: string, label: string) => void;

  // Line jumps (#18)
  showLineJumps: boolean;
  setShowLineJumps: (show: boolean) => void;

  /** Canvas minimap visibility — editor preference, persisted to localStorage. (#210) */
  showMinimap: boolean;
  setShowMinimap: (show: boolean) => void;

  /** MCP bridge (Beta): lets Claude read/edit the schematic live via the local
   *  MCP server. Persisted editor prefs; status is ephemeral, set by the bridge. */
  mcpBridgeEnabled: boolean;
  mcpBridgeToken: string;
  mcpBridgePort: number;
  /** Let the assistant change locked rooms and what is in them. Off by default (#488). */
  mcpEditLockedRooms: boolean;
  mcpBridgeStatus: "off" | "connecting" | "connected" | "error";
  mcpBridgeStatusDetail?: string;
  setMcpBridgeEnabled: (enabled: boolean) => void;
  setMcpBridgeToken: (token: string) => void;
  setMcpBridgePort: (port: number) => void;
  setMcpEditLockedRooms: (allowed: boolean) => void;

  /** Rack: show connector-level face-plate detail (default off; advanced) */
  showFacePlateDetail: boolean;
  setShowFacePlateDetail: (show: boolean) => void;

  // Connection labels (#5, #61)
  /** @deprecated Use showCableIdLabels instead */
  showConnectionLabels: boolean;
  setShowConnectionLabels: (show: boolean) => void;
  showCableIdLabels: boolean;
  setShowCableIdLabels: (show: boolean) => void;
  showCustomLabels: boolean;
  setShowCustomLabels: (show: boolean) => void;
  /** Show cable-length labels on connections (#100). Opt-in; off by default. */
  showCableLengthLabels: boolean;
  setShowCableLengthLabels: (show: boolean) => void;
  /** Show each port's IP address (or "DHCP") beside it (#494). Opt-in; off by default. */
  showPortAddresses: boolean;
  setShowPortAddresses: (show: boolean) => void;
  cableIdGap: number;
  setCableIdGap: (gap: number) => void;
  cableIdMidOffset: number;
  setCableIdMidOffset: (offset: number) => void;
  cableIdLabelMode: "endpoint" | "midpoint";
  setCableIdLabelMode: (mode: "endpoint" | "midpoint") => void;
  stubLabelShowArrow: boolean;
  setStubLabelShowArrow: (show: boolean) => void;
  stubLabelShowPort: boolean;
  setStubLabelShowPort: (show: boolean) => void;
  stubLabelShowRoom: boolean;
  setStubLabelShowRoom: (show: boolean) => void;
  stubLabelPageMode: StubLabelPageMode;
  setStubLabelPageMode: (mode: StubLabelPageMode) => void;
  useShortNames: boolean;
  setUseShortNames: (use: boolean) => void;
  wrapDeviceLabels: boolean;
  setWrapDeviceLabels: (wrap: boolean) => void;

  /** Default device header color (#354). The app preference is an editor preference shared
   *  by every project on this machine (localStorage); the project override travels with the
   *  schematic file and wins where set. Both apply to devices placed from here on —
   *  devices already on the canvas are never recolored. */
  appDefaultDeviceHeaderColor: string | undefined;
  setAppDefaultDeviceHeaderColor: (color: string | undefined) => void;
  defaultDeviceHeaderColor: string | undefined;
  setDefaultDeviceHeaderColor: (color: string | undefined) => void;

  /** Default stub tag mode (#377) — what both tags of a newly stubbed connection print.
   *  Same shape as the default header color: the app preference lives in localStorage and
   *  applies to every project; the project override travels with the file and wins where
   *  set. Stamped when a connection is stubbed; tags already on the canvas never change. */
  appDefaultStubLabelMode: import("./types").StubLabelMode;
  setAppDefaultStubLabelMode: (mode: import("./types").StubLabelMode) => void;
  defaultStubLabelMode: import("./types").StubLabelMode | undefined;
  setDefaultStubLabelMode: (mode: import("./types").StubLabelMode | undefined) => void;
  /** Set what a stub tag prints on BOTH tags of its stubbed connection, as one undo step —
   *  the two tags are one cable, so they never disagree about it (#376). */
  setStubLabelMode: (nodeId: string, mode: import("./types").StubLabelMode) => void;
  /** Flip a stub tag between "full" and "cableId" (and its partner with it), one undo step. */
  toggleStubLabelMode: (nodeId: string) => void;
  patchStubLabelData: (nodeId: string, patch: Partial<import("./types").StubLabelData>) => void;
  /** Attach a free-text stub to a single device port (#196). No edge/connection is
   *  created; the new node starts in edit mode. */
  addTextStub: (nodeId: string, portId: string) => void;
  /** Update a text stub's free text. */
  updateTextStubText: (nodeId: string, text: string) => void;
  cableIdMap: Record<string, string>;
  recomputeCableIds: () => void;

  // Template import/export (#12/#26)
  exportCustomTemplates: () => DeviceTemplate[];
  /** Add templates to the user's library. Ones already in it (same id) are left alone, or
   *  replaced by the incoming version when `replaceExisting` is set. `customTypes`: the
   *  archive's user types (a device archive carries the library). */
  importCustomTemplates: (
    templates: DeviceTemplate[],
    customTypes?: CustomTypeDefs,
    replaceExisting?: boolean,
  ) => TemplateImportCounts;
  /** Set after an import replaced templates that devices on the open schematic come from:
   *  waits for "update those too?". `docSeq` ties it to that schematic. */
  pendingPlacedUpdate: { replaced: ReplacedTemplate[]; count: number; docSeq: number } | null;
  /** Update those devices, as one undo step. A device still carrying its template's name gets
   *  the new one; anything the user changed on a device stays, as in the device editor. */
  confirmPlacedUpdate: () => {
    updated: number;
    kept: KeptPorts[];
    rackClashes: string[];
    /** Devices from an older version than the one replaced: what they had from it can't be told
     *  from the user's own changes, so it was kept, and the device editor still offers it. */
    toReview: number;
  };
  dismissPlacedUpdate: () => void;
  /** What importing these would do to the library as it is now, without doing it. */
  previewTemplateImport: (templates: DeviceTemplate[]) => TemplateImportCounts;

  // Cloud storage
  cloudSchematicId: string | null;
  cloudSavedAt: string | null;
  setCloudSchematicId: (id: string | null) => void;
  setCloudSavedAt: (ts: string | null) => void;

  // Rack builder pages
  pages: SchematicPage[];
  /** "schematic" for the main signal flow, or a page ID for rack elevation pages */
  activePage: string;
  setActivePage: (pageId: string) => void;
  addRackPage: (label: string) => string;
  removeRackPage: (pageId: string) => void;
  renameRackPage: (pageId: string, label: string) => void;
  addRack: (pageId: string, rack: Omit<RackData, "id">) => string;
  removeRack: (pageId: string, rackId: string) => void;
  updateRack: (pageId: string, rackId: string, patch: Partial<RackData>) => void;
  addRackPlacement: (pageId: string, placement: Omit<RackDevicePlacement, "id">) => string;
  /** Drop a device into a rack, routing to direct/half/shelf-mount based on its physical
   *  dimensions (see `inferRackForm`). Returns the resulting placement id, or null on
   *  rejection (oversize device). For half-rack form, `preferredHalfRackSide` honors the
   *  cursor's intent at drop time and only flips if that side is occupied. */
  addPlacementSmart: (
    pageId: string,
    rackId: string,
    deviceNodeId: string,
    uPosition: number,
    face: "front" | "rear",
    preferredHalfRackSide?: "left" | "right",
    markShelfCreatedByBridge?: boolean,
  ) => { ok: true; placementId: string; shelfId?: string } | { ok: false; reason: "oversize" | "no-page" | "no-device" };
  removeRackPlacement: (pageId: string, placementId: string) => void;
  updateRackPlacement: (pageId: string, placementId: string, patch: Partial<RackDevicePlacement>) => void;
  addRackAccessory: (pageId: string, accessory: Omit<RackAccessory, "id">) => string;
  updateRackAccessory: (pageId: string, accessoryId: string, patch: Partial<RackAccessory>) => void;
  removeRackAccessory: (pageId: string, accessoryId: string) => void;
  /** Remove a shelf with its mounted devices, returning them to the unracked pool. */
  removeRackAccessoryWithOccupants: (pageId: string, accessoryId: string) => void;
  /** Mount a device on a shelf accessory (face/uPosition inherited from the shelf). */
  addShelfMountedDevice: (pageId: string, shelfId: string, deviceNodeId: string) => string | null;
  /** Check if a U range is available in a rack for placement */
  isRackSlotAvailable: (pageId: string, rackId: string, uPosition: number, heightU: number, face: "front" | "rear", halfRackSide?: "left" | "right", excludePlacementId?: string, excludeAccessoryId?: string) => boolean;
  /** Place several devices at slots already chosen for them, as a drop would: half-rack side
   *  kept, shelves created. One undo step. */
  placeDevicesInRack: (pageId: string, placements: Omit<RackDevicePlacement, "id">[]) => void;
  /** Set a racked device's height in whole U by writing its real height in mm, so there is
   *  one source of truth (#267). Refuses, with the reason, when growing it would hit another
   *  item or the top of any rack it is mounted in. One undo step; the template is untouched. */
  setRackedDeviceHeight: (pageId: string, placementId: string, heightU: number) => { ok: true } | { ok: false; message: string };
  /** Link a schematic room to a rack-builder rack (and update both sides atomically). */
  linkRoomToRack: (roomId: string, pageId: string, rackId: string) => void;
  /** Remove the link between a room and its rack. */
  unlinkRoom: (roomId: string) => void;
  // Print sheet page CRUD
  addPrintSheetPage: (label?: string) => string;
  removePrintSheetPage: (pageId: string) => void;
  renamePrintSheetPage: (pageId: string, label: string) => void;
  duplicateRackPage: (pageId: string) => string;
  duplicatePrintSheetPage: (pageId: string) => string;
  addViewport: (pageId: string, viewport: Omit<PrintViewport, "id">) => string;
  updateViewport: (pageId: string, viewportId: string, patch: Partial<PrintViewport>) => void;
  removeViewport: (pageId: string, viewportId: string) => void;
  setPrintSheetPaper: (pageId: string, paperId: string, orientation: "landscape" | "portrait", customWidthIn?: number, customHeightIn?: number) => void;
  /** Move a rack (and all its placements + accessories) from one rack-elevation page to another. */
  moveRackToPage: (srcPageId: string, rackId: string, dstPageId: string) => void;

  // Local file handle (File System Access API — Chromium only, not persisted)
  fileHandle: FileSystemFileHandle | null;
  setFileHandle: (handle: FileSystemFileHandle | null) => void;
  // Adopt a local file as the current document: switch the editing session to
  // `handle`, rename the schematic to the file's name, and detach any cloud
  // association so subsequent saves target this file. Used by Save, Save As and
  // Open so the session (and the window title) always follows the active file. (#174)
  adoptLocalFile: (handle: FileSystemFileHandle) => void;

  // Online / offline state
  isOnline: boolean;
  setIsOnline: (online: boolean) => void;

  // Toasts
  toasts: Toast[];
  addToast: (message: string, type: Toast["type"], durationMs?: number) => void;
  removeToast: (id: string) => void;

  // Persistence
  saveToLocalStorage: () => void;
  /** Re-arm autosave after a confirmed successful write (#240). */
  resumeAutosave: () => void;
  loadFromLocalStorage: () => boolean;
  exportToJSON: () => SchematicFile;
  importFromJSON: (data: SchematicFile) => void;
  importCsvData: (newNodes: SchematicNode[], newEdges: ConnectionEdge[]) => void;
  newSchematic: (templateData?: SchematicFile) => void;
  setSchematicName: (name: string) => void;
}

let nodeIdCounter = 0;
function nextNodeId(): string {
  return `device-${++nodeIdCounter}`;
}

let edgeIdCounter = 0;
function nextEdgeId(existingEdges: Iterable<Pick<ConnectionEdge, "id">> = []): string {
  const usedIds = Array.from(existingEdges, (edge) => edge.id);
  const allocated = allocateEdgeId(usedIds, edgeIdCounter);
  edgeIdCounter = allocated.counter;
  return allocated.id;
}

function ensureUniqueEdgeIds(edges: ConnectionEdge[]): ConnectionEdge[] {
  const result = uniquifyEdgeIds(edges, edgeIdCounter);
  edgeIdCounter = result.counter;
  return result.edges as ConnectionEdge[];
}

let roomIdCounter = 0;
function nextRoomId(): string {
  return `room-${++roomIdCounter}`;
}

let noteIdCounter = 0;
function nextNoteId(): string {
  return `note-${++noteIdCounter}`;
}

let rackPageIdCounter = 0;
function nextRackPageId(): string {
  return `rackpage-${++rackPageIdCounter}`;
}

let rackIdCounter = 0;
function nextRackId(): string {
  return `rack-${++rackIdCounter}`;
}

let placementIdCounter = 0;
function nextPlacementId(): string {
  return `rp-${++placementIdCounter}`;
}

let accessoryIdCounter = 0;
function nextAccessoryId(): string {
  return `ra-${++accessoryIdCounter}`;
}

let printSheetIdCounter = 0;
function nextPrintSheetId(): string {
  return `printsheet-${++printSheetIdCounter}`;
}

let viewportIdCounter = 0;
function nextViewportId(): string {
  return `viewport-${++viewportIdCounter}`;
}

/** Apply fn to the rack-elevation page with the given id; leave other pages untouched. */
function mapElevationPage(pages: SchematicPage[], pageId: string, fn: (p: RackElevationPage) => RackElevationPage): SchematicPage[] {
  return pages.map((p) => (p.id === pageId && p.type === "rack-elevation") ? fn(p) : p);
}

/** Remove patch hops that reference deleted panel nodes. Segment overrides are dropped
 *  alongside (their indices shift when the hop list changes). */
function stripDeadHops(edges: ConnectionEdge[], deadNodeIds: Set<string>): ConnectionEdge[] {
  if (deadNodeIds.size === 0) return edges;
  return edges.map((e) => {
    const hops = e.data?.patchHops;
    if (!hops?.length || !hops.some((h) => deadNodeIds.has(h.panelNodeId))) return e;
    const kept = hops.filter((h) => !deadNodeIds.has(h.panelNodeId));
    const data = { ...e.data! };
    if (kept.length) data.patchHops = kept;
    else delete (data as Record<string, unknown>).patchHops;
    delete (data as Record<string, unknown>).patchSegments;
    return { ...e, data };
  });
}

/** Sync rack-related counters from pages data. */
function syncRackCounters(pages: SchematicPage[]) {
  for (const page of pages) {
    const pm = page.id.match(/^rackpage-(\d+)$/);
    if (pm) rackPageIdCounter = Math.max(rackPageIdCounter, Number(pm[1]));
    if (page.type === "print-sheet") {
      // The print-sheet id counter must advance for EVERY print sheet, even one
      // with no viewports: a new sheet is created with `viewports: []`, so nesting
      // this bump inside the viewport loop below left plain sheets unable to
      // advance the counter on reload — the next new sheet then reused the id.
      const sm = page.id.match(/^printsheet-(\d+)$/);
      if (sm) printSheetIdCounter = Math.max(printSheetIdCounter, Number(sm[1]));
      // Arrays default to [] — an older/partial page missing these would throw
      // "not iterable" here, AFTER importFromJSON already loaded the schematic,
      // surfacing to callers as a false "Invalid schematic file." (#176)
      for (const vp of page.viewports ?? []) {
        const vm = vp.id.match(/^viewport-(\d+)$/);
        if (vm) viewportIdCounter = Math.max(viewportIdCounter, Number(vm[1]));
      }
      continue;
    }
    if (page.type === "patch-panel") continue;
    for (const rack of page.racks ?? []) {
      const rm = rack.id.match(/^rack-(\d+)$/);
      if (rm) rackIdCounter = Math.max(rackIdCounter, Number(rm[1]));
    }
    for (const p of page.placements ?? []) {
      const pm2 = p.id.match(/^rp-(\d+)$/);
      if (pm2) placementIdCounter = Math.max(placementIdCounter, Number(pm2[1]));
    }
    for (const a of page.accessories ?? []) {
      const am = a.id.match(/^ra-(\d+)$/);
      if (am) accessoryIdCounter = Math.max(accessoryIdCounter, Number(am[1]));
    }
  }
}

/** Sync counters so new IDs never collide with existing ones. */
function syncCounters(nodes: SchematicNode[], edges: ConnectionEdge[]) {
  for (const n of nodes) {
    const dm = n.id.match(/^device-(\d+)$/);
    if (dm) nodeIdCounter = Math.max(nodeIdCounter, Number(dm[1]));
    const rm = n.id.match(/^room-(\d+)$/);
    if (rm) roomIdCounter = Math.max(roomIdCounter, Number(rm[1]));
    const nm = n.id.match(/^note-(\d+)$/);
    if (nm) noteIdCounter = Math.max(noteIdCounter, Number(nm[1]));
  }
  for (const e of edges) {
    edgeIdCounter = maxEdgeCounterFromIds([e.id], edgeIdCounter);
  }
}

let clipboard: Clipboard | null = null;
const PASTE_GAP = 20;

// Undo/redo history
interface Snapshot {
  nodes: SchematicNode[];
  edges: ConnectionEdge[];
  pages: SchematicPage[];
  bundles: Record<string, BundleMeta>;
  autoRoute?: boolean;
}
const MAX_HISTORY = 50;
const undoStack: Snapshot[] = [];
const redoStack: Snapshot[] = [];

/** If set, the next pushUndo call uses this instead of the passed snapshot. */
let pendingUndoSnapshot: Snapshot | null = null;

/** The undo entry `createAndEditDevice` pushed for its provisional device — the state to
 *  return to if the device is discarded unapplied (see discardProvisionalDevice). */
let provisionalUndoMark: { nodeId: string; entry: Snapshot } | null = null;

/**
 * While set, pushUndo only counts the call instead of recording it — runAsSingleUndoStep
 * pushes one entry for the whole batch itself. Counting rather than dropping silently is
 * what tells the batch whether anything actually changed the schematic.
 */
let suppressedUndoPushes: { count: number } | null = null;

/** Same idea for saveToLocalStorage: a bulk loop saves once at the end, not per step. */
let deferredSave: { pending: boolean } | null = null;

/**
 * Trailing-debounce autosave for the paths that fire every pointer-move frame —
 * node drags, marquee sweeps, NodeResizer gestures, print-sheet viewport drags.
 * Serializing the whole schematic on each frame thrashed RAM on ~100-object
 * selections (#384). A trailing debounce needs no per-gesture end signal, so it
 * also covers gestures that never send one (an aborted touch drag emits no
 * dragging=false batch). Discrete actions keep calling saveToLocalStorage
 * directly; the pagehide/hidden flush below covers a close straight after a
 * gesture.
 */
const AUTOSAVE_DEBOUNCE_MS = 250;
let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleAutosave() {
  if (autosaveTimer !== null) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    autosaveTimer = null;
    useSchematicStore.getState().saveToLocalStorage();
  }, AUTOSAVE_DEBOUNCE_MS);
}
/** Exported as a test seam — production callers are the pagehide/hidden listeners below. */
export function flushAutosave() {
  if (autosaveTimer === null) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = null;
  useSchematicStore.getState().saveToLocalStorage();
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushAutosave);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushAutosave();
  });
}

/** Edge ID being reconnected — excluded from isValidConnection duplicate checks. */
let _reconnectingEdgeId: string | null = null;
export function setReconnectingEdgeId(id: string | null) {
  _reconnectingEdgeId = id;
}

function pushUndo(partial: { nodes: SchematicNode[]; edges: ConnectionEdge[]; autoRoute?: boolean }) {
  if (suppressedUndoPushes) {
    suppressedUndoPushes.count++;
    return;
  }
  const liveState = useSchematicStore?.getState?.();
  const pages = liveState?.pages ?? [];
  const bundles = liveState?.bundles ?? {};
  const snapshot: Snapshot = { ...partial, pages, bundles };
  undoStack.push(structuredClone(pendingUndoSnapshot ?? snapshot));
  pendingUndoSnapshot = null;
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack.length = 0; // clear redo on new action
  // Sync reactive counters so undo/redo buttons stay in sync
  useSchematicStore.setState({ undoSize: undoStack.length, redoSize: 0 });
}

/**
 * A different schematic is replacing the open one: forget everything that belongs to the old
 * one and isn't part of the file. Undoing into it, or restoring its routes, would put its
 * content under the new one's name, and the next save would write that to the new one's file.
 * Spread the result into the `set` that commits the new schematic. Not for reloading the same
 * schematic from autosave, which keeps its history.
 */
function differentDocument() {
  undoStack.length = 0;
  redoStack.length = 0;
  pendingUndoSnapshot = null;
  provisionalUndoMark = null;
  const { loadSeq, docSeq } = useSchematicStore.getState();
  return {
    loadSeq: loadSeq + 1,
    docSeq: docSeq + 1,
    undoSize: 0,
    redoSize: 0,
    editingNodeId: null,
    creatingNodeId: null,
    _edgeWaypointStash: null,
    _bundleStash: null,
    _stashMembership: null,
    autoRouteConfirmPending: false,
  };
}

/**
 * Hand a just-drawn connection to the same conversion the right-click ▸ Stub Connection
 * action runs, when the schematic's default says new connections arrive stubbed (#353).
 * Returns true when the conversion ran — it saves on its way out, so the caller skips
 * its own save.
 *
 * convertEdgeToStubs pushes an undo entry off the just-wired state; that entry is
 * dropped so one undo takes the whole gesture back to before the connection existed
 * rather than leaving a bare wire behind. Whether it pushed is decided by the top of
 * the stack changing identity, NOT by its length: pushUndo caps the history by pushing
 * and then shifting, so a stack already at MAX_HISTORY comes back the same length it
 * went in and a length comparison would silently stop popping.
 */
function applyDefaultConnectionType(edgeId: string): boolean {
  const store = useSchematicStore.getState();
  if (store.defaultConnectionType !== "stub") return false;
  const topBefore = undoStack[undoStack.length - 1];
  store.convertEdgeToStubs(edgeId);
  if (undoStack[undoStack.length - 1] === topBefore) return false;
  undoFailedPush();
  useSchematicStore.setState({ undoSize: undoStack.length });
  return true;
}

/**
 * Toast a heads-up for every exclusive port group (#414) that the connections added since
 * `edgesBefore` pushed to two or more connected ports. Advisory only — the connection stays.
 */
function warnNewExclusiveConflicts(edgesBefore: readonly ConnectionEdge[]): void {
  const store = useSchematicStore.getState();
  for (const c of newExclusiveConflicts(store.nodes, edgesBefore, store.edges)) {
    store.addToast(exclusiveConflictMessage(c.deviceLabel, c.conflict), "info", 8000);
  }
}

/** One stable label-case transform per mode, so "did the display change?" is a cheap
 *  identity check inside reanchorWidthChanges. */
const labelDisplayByMode = new Map<LabelCaseMode, (s: string) => string>();
function labelDisplay(mode: LabelCaseMode): (s: string) => string {
  let fn = labelDisplayByMode.get(mode);
  if (!fn) {
    fn = (s: string) => transformLabel(s, mode);
    labelDisplayByMode.set(mode, fn);
  }
  return fn;
}

/**
 * Keep right-side stub tags and manual waypoints attached when an action changed a
 * fit-width device's width (#418). Every store action that can change a device's label
 * set (ports, hidden ports, port labels, label case) calls this once, after its own
 * updates and before saving, with the nodes it started from — so the re-anchor lands in
 * the same undo step as the change. Unflagged devices are always 144 px and never move;
 * when nothing moved this is a no-op.
 *
 * `labelCaseBefore` is only for setLabelCase, whose change is the transform itself.
 */
function settleFitWidthChanges(prevNodes: readonly SchematicNode[], labelCaseBefore?: LabelCaseMode): void {
  const store = useSchematicStore.getState();
  const r = reanchorWidthChanges(prevNodes, store.nodes, store.edges, {
    displayBefore: labelDisplay(labelCaseBefore ?? store.labelCase),
    displayAfter: labelDisplay(store.labelCase),
  });
  if (r.nodes === store.nodes && r.edges === store.edges) return;
  useSchematicStore.setState({
    edges: r.edges,
    nodes: r.edges === store.edges ? r.nodes : reconcileWaypointNodes(r.nodes, r.edges),
  });
  const cleared = r.clearedRouteEdgeIds.length;
  if (cleared > 0) {
    store.addToast(
      `Reset the manual route on ${cleared} connection${cleared > 1 ? "s" : ""} that the new device width would have folded back`,
      "info",
    );
  }
}

/**
 * Unwind a pushUndo() that turned out to precede a failure, so the failed action leaves no
 * undo entry behind (#365).
 *
 * A bare `undoStack.pop()` at the call site assumes the preceding pushUndo actually pushed —
 * true outside a batch, but inside a suppressed runAsSingleUndoStep batch pushUndo only
 * incremented the suppression counter and touched neither stack. Popping the real stack there
 * would destroy an unrelated pre-batch entry instead of the (never-pushed) suppressed one, so
 * this routes the unwind through whichever bookkeeping the matching pushUndo actually did.
 *
 * The dev-mode checks assert the invariant a corrupting pop would have violated: pops never
 * outnumber pushes, in the live suppression counter or on the real stack.
 */
function undoFailedPush(): void {
  if (suppressedUndoPushes) {
    if (import.meta.env.DEV && suppressedUndoPushes.count <= 0) {
      throw new Error(
        "undoFailedPush: popped more times than pushed in the current suppressed undo batch",
      );
    }
    suppressedUndoPushes.count = Math.max(0, suppressedUndoPushes.count - 1);
    return;
  }
  if (import.meta.env.DEV && undoStack.length === 0) {
    throw new Error("undoFailedPush: popped an empty undo stack");
  }
  undoStack.pop();
}

/**
 * Run a single-connection action across many connections and leave ONE undo entry, so a
 * bulk gesture comes back in a single Ctrl+Z (#349).
 *
 * The inner calls' pushes are suppressed outright rather than pushed and popped back off:
 * pushUndo caps the history by pushing and then shifting, so throwaway pushes would still
 * evict real entries off the BOTTOM of the stack — and a batch larger than MAX_HISTORY
 * would evict its own pre-loop snapshot, leaving the whole bulk action un-undoable. The
 * one entry the batch does push carries pages and bundles too, which matters because
 * stubbing a bundled member can dissolve its bundle.
 *
 * Saves are deferred the same way, so a 100-connection bulk serializes the document once.
 */
function runAsSingleUndoStep(ids: string[], apply: (id: string) => void) {
  if (ids.length === 0) return;
  const state = useSchematicStore.getState();
  const before: Snapshot = structuredClone({
    nodes: state.nodes,
    edges: state.edges,
    pages: state.pages,
    bundles: state.bundles,
  });
  const previousPending = pendingUndoSnapshot;
  // Restore, don't reset: a batch nested inside another suppressed batch must hand the outer
  // batch its own suppression and deferred save back (#370).
  const previousSuppressed = suppressedUndoPushes;
  const previousDeferredSave = deferredSave;
  const suppressed = { count: 0 };
  const save = { pending: false };
  suppressedUndoPushes = suppressed;
  deferredSave = save;
  try {
    for (const id of ids) apply(id);
  } finally {
    suppressedUndoPushes = previousSuppressed;
    deferredSave = previousDeferredSave;
  }
  // Every action bailed without changing anything — no undo entry, nothing to save.
  if (suppressed.count === 0) return;
  pendingUndoSnapshot = before;
  pushUndo({ nodes: before.nodes, edges: before.edges });
  pendingUndoSnapshot = previousPending; // pushUndo cleared it; hand any outer gesture its own back
  if (save.pending) useSchematicStore.getState().saveToLocalStorage();
}

/**
 * Test-only seam (#365): exposes the bulk-undo suppression machinery — runAsSingleUndoStep
 * and its matching failure-unwind helper — so tests can drive a per-item action that pushes
 * and then fails mid-batch, the exact shape that used to spring the bare-pop trap, without
 * waiting for a real bulk action to grow one. Not read by any UI path.
 */
export const __undoBatchInternalsForTest = { runAsSingleUndoStep, undoFailedPush };

// ── Async routing (Web Worker) plumbing ──────────────────────────────────
// recomputeRoutes posts a seq-tagged request to the routing worker and stashes the main-thread-only
// context (virtual-edge remap + adapter visibility) here; applyRoutingResult consumes it when the
// matching result returns. Coalescing in routingClient means only the newest request actually runs,
// so we discard any result whose seq isn't the latest we posted.
let routeSeq = 0;
let routingHandlerRegistered = false;
interface RouteApplyCtx {
  seq: number;
  virtualEdgeSources: Map<string, { primaryEdgeId: string; secondaryEdgeId: string; adapterNodeId: string }>;
  hiddenAdapterNodeIds: Set<string>;
  hiddenVirtualEdgeIds: Set<string>;
  virtualEdgeGradients: Record<string, { sourceColor: string; targetColor: string }>;
}
let pendingRouteCtx: RouteApplyCtx | null = null;

/**
 * Resolve which adapters are hidden and splice each one's two legs into a single
 * virtual connection drawn straight through it. Shared by BOTH route builders: the A*
 * path (recomputeRoutes) and the auto-route-off path (computeSimpleRoutes). The hidden
 * set used to be published only by the A* result, so with auto-route off — or after a
 * large schematic tripped the routing budget — no adapter ever hid, while both context
 * menus already labelled it as hidden: "Show Adapter" on a drawn adapter, and "Hide
 * Adapter" doing nothing (#425).
 *
 * `allEdges` decides which adapters can hide at all (a leg on each side, counted on
 * the complete edge list); `routeEdges` is what the builder draws (the A* path filters
 * hidden signal types out of it) and is what gets spliced.
 *
 * `carryPrimaryLegData` copies the inbound leg's bundle membership and hand-placed
 * waypoints onto the spliced connection. The merged line IS the inbound leg as far as
 * the UI is concerned — bundling, path handles and segment drags all write that leg —
 * so the auto-route-off builder, which draws exactly what it is handed, must see them:
 * without the bundleId a 2-member bundle loses its other member's route, and without
 * the waypoints a hidden run frozen by "keep routes" ignores its own handles. The A*
 * path does not opt in: what it receives is unchanged.
 */
function spliceHiddenAdapters(
  nodes: SchematicNode[],
  allEdges: ConnectionEdge[],
  routeEdges: ConnectionEdge[],
  hideAdapters: boolean,
  carryPrimaryLegData = false,
): Omit<RouteApplyCtx, "seq"> & { edges: ConnectionEdge[] } {
  const hiddenAdapterNodeIds = resolveHiddenAdapterIds(nodes, hideAdapters, allEdges);
  const hiddenVirtualEdgeIds = new Set<string>();
  const virtualEdgeGradients: Record<string, { sourceColor: string; targetColor: string }> = {};
  // Map from virtual edge ID back to the hidden partner edge ID
  const virtualEdgeSources = new Map<string, { primaryEdgeId: string; secondaryEdgeId: string; adapterNodeId: string }>();
  if (hiddenAdapterNodeIds.size === 0) {
    return { hiddenAdapterNodeIds, hiddenVirtualEdgeIds, virtualEdgeGradients, virtualEdgeSources, edges: routeEdges };
  }

  // For each hidden adapter, find its edge pair and create virtual edges
  const virtualEdges: ConnectionEdge[] = [];
  const replacedEdgeIds = new Set<string>();

  for (const adapterId of hiddenAdapterNodeIds) {
    // Find edges connected to this adapter
    const { inbound: inboundEdge, outbound: outboundEdge } = adapterLegs(adapterId, routeEdges);

    if (inboundEdge && outboundEdge) {
      // Create virtual edge: source of inbound → target of outbound
      const virtualId = `virtual-${inboundEdge.id}-${outboundEdge.id}`;
      const srcSignalType = inboundEdge.data?.signalType ?? "custom";
      const tgtSignalType = outboundEdge.data?.signalType ?? "custom";

      virtualEdges.push({
        id: virtualId,
        source: inboundEdge.source,
        target: outboundEdge.target,
        sourceHandle: inboundEdge.sourceHandle,
        targetHandle: outboundEdge.targetHandle,
        data: {
          signalType: srcSignalType as SignalType,
          ...(carryPrimaryLegData && inboundEdge.data?.bundleId ? { bundleId: inboundEdge.data.bundleId } : {}),
          ...(carryPrimaryLegData && inboundEdge.data?.manualWaypoints?.length
            ? { manualWaypoints: inboundEdge.data.manualWaypoints }
            : {}),
        },
        style: inboundEdge.style,
      });

      replacedEdgeIds.add(inboundEdge.id);
      replacedEdgeIds.add(outboundEdge.id);
      hiddenVirtualEdgeIds.add(outboundEdge.id);

      virtualEdgeSources.set(virtualId, {
        primaryEdgeId: inboundEdge.id,
        secondaryEdgeId: outboundEdge.id,
        adapterNodeId: adapterId,
      });

      // If signal types differ, store gradient info for the primary edge
      if (srcSignalType !== tgtSignalType) {
        virtualEdgeGradients[inboundEdge.id] = {
          sourceColor: signalCssColor(srcSignalType),
          targetColor: signalCssColor(tgtSignalType),
        };
      }
    }
  }

  // Replace real edge pairs with virtual edges for routing
  return {
    hiddenAdapterNodeIds,
    hiddenVirtualEdgeIds,
    virtualEdgeGradients,
    virtualEdgeSources,
    edges: [...routeEdges.filter((e) => !replacedEdgeIds.has(e.id)), ...virtualEdges],
  };
}

function applyRoutingResult(r: RoutingResult): void {
  // Discard stale/superseded results — only the latest posted seq's context is live.
  if (!pendingRouteCtx || r.seq !== pendingRouteCtx.seq) return;
  const ctx = pendingRouteCtx;
  const state = useSchematicStore.getState();
  // Auto-route was switched off after this request was posted — the simple (L-shape) routes are
  // already in place; drop the stale A* result rather than clobbering them.
  if (!state.autoRoute) {
    useSchematicStore.setState({ isRouting: false });
    return;
  }
  const results = r.routes;

  // Re-publish the debug artifacts (the worker computed them in its own globalThis).
  (globalThis as Record<string, unknown>).__routingReport = r.routingReport ?? undefined;

  // Map virtual edge routes (hidden adapters) back to their primary real edge IDs.
  for (const [virtualId, mapping] of ctx.virtualEdgeSources) {
    const route = results[virtualId];
    if (route) {
      results[mapping.primaryEdgeId] = { ...route, edgeId: mapping.primaryEdgeId };
      delete results[virtualId];
    }
  }

  if (r.overBudget) {
    state.addToast("Auto-routing disabled — schematic is too large for real-time routing", "info");
  }

  // Normalize edge zIndex: boost line-jump-hop edges to 1, everyone else 0.
  const hopEdgeIds = new Set<string>();
  if (state.showLineJumps) {
    for (const [edgeId, routed] of Object.entries(results)) {
      if (routed.crossingPoints && routed.crossingPoints.length > 0) hopEdgeIds.add(edgeId);
    }
  }
  const updatedEdges = state.edges.map((e) =>
    hopEdgeIds.has(e.id) ? { ...e, zIndex: 1 } : { ...e, zIndex: 0 },
  );

  const syncedNodes = syncHiddenAdapterStyles(state.nodes, ctx.hiddenAdapterNodeIds);
  useSchematicStore.setState({
    routedEdges: results,
    routingDebugData: r.routingDebug ?? null,
    edges: updatedEdges,
    ...(syncedNodes !== state.nodes ? { nodes: syncedNodes } : {}),
    hiddenAdapterNodeIds: ctx.hiddenAdapterNodeIds,
    hiddenVirtualEdgeIds: ctx.hiddenVirtualEdgeIds,
    virtualEdgeGradients: ctx.virtualEdgeGradients,
    isRouting: false,
    ...(r.overBudget ? { autoRoute: false } : {}),
  });
}

// Monotonic suffix so two clone calls in the same millisecond can't produce identical port IDs.
// This happens when several devices are cloned in one synchronous tick (e.g. a multi-device paste,
// or two copies of the same slotted template — cloneCardPorts' slotId is template-local, not
// instance-unique, so it collides the same way). Resets on reload; the Date.now() prefix keeps IDs
// distinct across sessions.
let portClonePrefixSeq = 0;

function clonePorts(ports: Port[]): Port[] {
  const prefix = `p${Date.now()}-${portClonePrefixSeq++}`;
  return remapNormals(ports.map((p, i) => {
    const clone: Port = { ...p, id: `${prefix}-${i}` };
    // Deep clone nested objects
    if (p.capabilities) clone.capabilities = { ...p.capabilities };
    if (p.networkConfig) clone.networkConfig = { ...p.networkConfig };
    if (p.activeConfig) clone.activeConfig = { ...p.activeConfig };
    return clone;
  }), cloneIdMap(ports, prefix));
}

/** Old id → clone id, for carrying normalling across a clone. */
function cloneIdMap(from: Port[], prefix: string): Map<string, string> {
  return new Map(from.map((p, i) => [p.id, `${prefix}-${i}`]));
}

/** Clone ports for a card installed in a slot, namespacing IDs and setting section. */
function cloneCardPorts(ports: Port[], slotId: string, slotLabel: string): Port[] {
  const prefix = `slot-${slotId}-${Date.now()}-${portClonePrefixSeq++}`;
  return remapNormals(ports.map((p, i) => {
    const clone: Port = { ...p, id: `${prefix}-${i}`, section: slotLabel };
    if (p.capabilities) clone.capabilities = { ...p.capabilities };
    if (p.networkConfig) clone.networkConfig = { ...p.networkConfig };
    if (p.activeConfig) clone.activeConfig = { ...p.activeConfig };
    return clone;
  }), cloneIdMap(ports, prefix));
}

/**
 * Recursively process template slots, including sub-slots on expansion cards.
 * Returns a flat list of InstalledSlots (with parentSlotId for nesting) and
 * all ports from installed cards.
 *
 * Default cards resolve through the library AND `customTemplates`, so a user's own card
 * named as a slot's default is installed just like a library one (#421).
 *
 * At the top level, `templateSlots` may carry nested-slot overrides (`parent/child` ids,
 * written by Save as Template) — they are split off and applied when the walk reaches that
 * path, instead of being placed as extra top-level slots that collide with the sub-slots the
 * parent card re-creates (#422). Nested calls pass the overrides down explicitly.
 *
 * `missingCards` lists default cards that didn't resolve (their slot is left empty);
 * `fromTemplate` is true when the template being placed named that card itself (a chassis
 * slot or a saved override), false when it came from a card's own built-in sub-slot default.
 */
interface MissingSlotCard { slotLabel: string; cardId: string; fromTemplate: boolean }
function processTemplateSlots(
  templateSlots: SlotDefinition[],
  customTemplates: DeviceTemplate[],
  parentSlotId?: string,
  parentLabel?: string,
  inheritedOverrides?: ReadonlyMap<string, SlotDefinition>,
): { installedSlots: InstalledSlot[]; ports: Port[]; missingCards: MissingSlotCard[] } {
  const installedSlots: InstalledSlot[] = [];
  const ports: Port[] = [];
  const missingCards: MissingSlotCard[] = [];

  let slotDefs = templateSlots;
  let overrides = inheritedOverrides;
  if (!parentSlotId) {
    const split = splitSlotOverrides(templateSlots);
    slotDefs = split.topLevel;
    overrides = split.overrides;
  }

  for (const rawDef of slotDefs) {
    const fullSlotId = parentSlotId ? `${parentSlotId}/${rawDef.id}` : rawDef.id;
    const slotDef = parentSlotId ? applySlotOverride(rawDef, fullSlotId, overrides) : rawDef;
    const displayLabel = parentLabel ? `${parentLabel} > ${slotDef.label}` : slotDef.label;
    const cardTpl = slotDef.defaultCardId ? getTemplateById(slotDef.defaultCardId, customTemplates) : undefined;

    if (cardTpl) {
      const cardPorts = cloneCardPorts(cardTpl.ports, fullSlotId, displayLabel);
      ports.push(...cardPorts);

      const slot: InstalledSlot = {
        slotId: fullSlotId,
        label: slotDef.label,
        slotFamily: slotDef.slotFamily,
        ...(parentSlotId ? { parentSlotId } : {}),
        ...(slotDef.hideWhenEmpty ? { hideWhenEmpty: true } : {}),
        cardTemplateId: cardTpl.id,
        cardLabel: cardTpl.label,
        cardManufacturer: cardTpl.manufacturer,
        cardModelNumber: cardTpl.modelNumber,
        cardUnitCost: cardTpl.unitCost,
        portIds: cardPorts.map((p) => p.id),
      };
      installedSlots.push(slot);

      // Recurse into card's sub-slots (e.g. SFP cages on a network module)
      if (cardTpl.slots && cardTpl.slots.length > 0) {
        const nested = processTemplateSlots(cardTpl.slots, customTemplates, fullSlotId, displayLabel, overrides);
        installedSlots.push(...nested.installedSlots);
        ports.push(...nested.ports);
        missingCards.push(...nested.missingCards);
      }
    } else {
      if (slotDef.defaultCardId) {
        missingCards.push({
          slotLabel: displayLabel,
          cardId: slotDef.defaultCardId,
          fromTemplate: !parentSlotId || slotDef !== rawDef,
        });
      }
      installedSlots.push({
        slotId: fullSlotId,
        label: slotDef.label,
        slotFamily: slotDef.slotFamily,
        ...(parentSlotId ? { parentSlotId } : {}),
        ...(slotDef.hideWhenEmpty ? { hideWhenEmpty: true } : {}),
        portIds: [],
      });
    }
  }

  return { installedSlots, ports, missingCards };
}

/** Auto-number devices that share a baseLabel. Returns a new array if anything changed. */
function renumberNodes(nodes: SchematicNode[]): SchematicNode[] {
  // Group by baseLabel (only device nodes have this)
  const groups = new Map<string, SchematicNode[]>();
  for (const n of nodes) {
    if (n.type !== "device") continue;
    const baseLabel = (n.data as DeviceData).baseLabel;
    if (!baseLabel) continue;
    const group = groups.get(baseLabel) ?? [];
    group.push(n);
    groups.set(baseLabel, group);
  }

  // Build id→newLabel map
  const labelUpdates = new Map<string, string>();
  for (const [base, group] of groups) {
    if (group.length === 1) {
      // Only one — use base name with no number
      if (group[0].data.label !== base) {
        labelUpdates.set(group[0].id, base);
      }
    } else {
      // Multiple — number them in order of position (top-left first)
      group.sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
      group.forEach((n, i) => {
        const numbered = `${base} ${i + 1}`;
        if (n.data.label !== numbered) {
          labelUpdates.set(n.id, numbered);
        }
      });
    }
  }

  if (labelUpdates.size === 0) return nodes;
  return nodes.map((n) => {
    const newLabel = labelUpdates.get(n.id);
    return newLabel ? { ...n, data: { ...n.data, label: newLabel } } as SchematicNode : n;
  });
}

/** Is this device still wearing the name the app gave it, or did the user type one?
 *
 *  `baseLabel` is the live marker — renumberNodes owns the label while it is set and a
 *  rename clears it — but it is absent on plenty of real devices: everything saved
 *  through the device editor before #333, plus hand-authored, imported and pre-v9
 *  files that never carried one. `model` is the template name the device was placed
 *  from and no rename touches it, so a label of exactly `model`, or `${model} <n>` as
 *  renumberNodes would have written it, is still an app-assigned name.
 *
 *  Deliberately not persisted as a baseLabel backfill: writing baseLabel back would
 *  hand these devices to renumberNodes, which renames on load. Reading the fallback
 *  only where the question is asked keeps the effect inside the action the user
 *  invoked. */
export function isAutoNamedDevice(
  data: Pick<DeviceData, "label" | "baseLabel" | "model">,
): boolean {
  if (data.baseLabel) return true;
  const model = data.model;
  if (!model) return false;
  if (data.label === model) return true;
  if (!data.label.startsWith(`${model} `)) return false;
  const suffix = data.label.slice(model.length + 1);
  return suffix.length > 0 && /^\d+$/.test(suffix);
}

/** A placed device with the names of its replaced template. A name the user typed stays, but
 *  reports list the device under its template's name (`model`) all the same. */
function renamedWithTemplate(data: DeviceData, previous: DeviceTemplate, template: DeviceTemplate): DeviceData {
  const next = { ...data, model: template.label };
  // Not compared with `previous`: the device may have missed an earlier replacement.
  const oldName = data.baseLabel ?? data.model;
  if (oldName && isAutoNamedDevice(data)) {
    // Carries over the number of "Amp 2". With a baseLabel, renumberNodes sets it by position.
    next.label = template.label + (data.label.startsWith(oldName) ? data.label.slice(oldName.length) : "");
    if (data.baseLabel) next.baseLabel = template.label;
  }
  if ((data.shortName ?? "") === (previous.shortName ?? "")) {
    if (template.shortName) next.shortName = template.shortName;
    else delete next.shortName;
  }
  return next;
}

/** The devices on the schematic that an update to this replaced template would change. */
function placedToUpdate(nodes: SchematicNode[], edges: ConnectionEdge[], { previous, template }: ReplacedTemplate): DeviceNode[] {
  // A built-in device with the same id wins wherever ids are looked up, so these are its.
  if (!template.id || getTemplateById(template.id)) return [];
  return nodes.filter((n): n is DeviceNode => {
    if (n.type !== "device" || (n.data as DeviceData).templateId !== template.id) return false;
    const data = n.data as DeviceData;
    const named = renamedWithTemplate(data, previous, template);
    return named.label !== data.label || named.model !== data.model || (named.shortName ?? "") !== (data.shortName ?? "")
      || syncChangesDevice(syncDeviceWithTemplate(data, template, n.id, edges, previous, true).preview)
      || leavesDifferences(data, template, n.id, edges, previous);
  });
}

/** Is this device from an older version than `previous`, with details that differ from the
 *  template even after the update? */
function leavesDifferences(
  data: DeviceData, template: DeviceTemplate, id: string, edges: ConnectionEdge[], previous: DeviceTemplate,
): boolean {
  if ((data.templateVersion || 0) === (previous.version || 0)) return false;
  const { specsKept, portNamesKept } = syncDeviceWithTemplate(data, template, id, edges, previous, true).preview;
  return specsKept.length > 0 || portNamesKept.length > 0;
}

/** Ensure parent nodes appear before their children in the array (topological sort). */
function sortNodesParentFirst(nodes: SchematicNode[]): SchematicNode[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const result: SchematicNode[] = [];
  const visited = new Set<string>();

  function visit(n: SchematicNode) {
    if (visited.has(n.id)) return;
    // Mark on entry so a cyclic parentId chain (corrupt save) terminates
    // instead of recursing forever; ordering is unchanged for acyclic input.
    visited.add(n.id);
    if (n.parentId && nodeMap.has(n.parentId)) visit(nodeMap.get(n.parentId)!);
    result.push(n);
  }

  // Visit rooms first so all rooms precede non-room nodes
  for (const n of nodes) if (n.type === "room") visit(n);
  for (const n of nodes) if (n.type !== "room") visit(n);
  return result;
}

/** Walk parent chain to compute a node's absolute canvas position. */
export function getAbsolutePosition(
  nodeId: string,
  nodeMap: Map<string, SchematicNode>,
): { x: number; y: number } {
  const n = nodeMap.get(nodeId);
  if (!n) return { x: 0, y: 0 };
  if (!n.parentId) return n.position;
  const { dx, dy } = parentOffsetFromMap(n, nodeMap);
  return { x: n.position.x + dx, y: n.position.y + dy };
}

/** True if ancestorId is an ancestor of childId (prevents circular nesting).
 *  Tolerates cyclic parentId chains from corrupt saves — a revisited id ends
 *  the walk instead of hanging. */
function isAncestorOf(
  ancestorId: string,
  childId: string,
  nodeMap: Map<string, SchematicNode>,
): boolean {
  const seen = new Set<string>();
  let cur = nodeMap.get(childId);
  while (cur?.parentId && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.parentId === ancestorId) return true;
    cur = nodeMap.get(cur.parentId);
  }
  return false;
}

/** Find the smallest-area room whose bounds enclose (centerX, centerY). Skips
 *  self and any descendant (for rooms being reparented). Returns undefined if
 *  no room contains the point. */
export function findBestEnclosingRoom(
  candidateId: string,
  candidateIsRoom: boolean,
  centerX: number,
  centerY: number,
  nodes: SchematicNode[],
  nodeMap: Map<string, SchematicNode>,
): SchematicNode | undefined {
  let best: SchematicNode | undefined;
  let bestArea = Infinity;
  // A picture belongs to a room only when all of it is inside: a floorplan the room is drawn
  // on has its centre in some room too.
  const candidate = nodeMap.get(candidateId);
  const whole = candidate?.type === "image";
  const halfW = whole ? nodeCenterFromAbsolute(candidate, { x: 0, y: 0 }).x : 0;
  const halfH = whole ? nodeCenterFromAbsolute(candidate, { x: 0, y: 0 }).y : 0;
  for (const n of nodes) {
    if (n.type !== "room") continue;
    if (n.id === candidateId) continue;
    if (candidateIsRoom && isAncestorOf(candidateId, n.id, nodeMap)) continue;
    const rw = n.measured?.width ?? (n.style?.width as number) ?? (n.width as number) ?? 400;
    const rh = n.measured?.height ?? (n.style?.height as number) ?? (n.height as number) ?? 300;
    const absPos = getAbsolutePosition(n.id, nodeMap);
    if (
      centerX - halfW >= absPos.x && centerX + halfW <= absPos.x + rw &&
      centerY - halfH >= absPos.y && centerY + halfH <= absPos.y + rh
    ) {
      const area = rw * rh;
      if (area < bestArea) {
        best = n;
        bestArea = area;
      }
    }
  }
  return best;
}

/** The geometric center of a node placed at `absolutePosition`, using the same
 *  measured-size fallbacks reparentNode and reparentAllDevices rely on (room
 *  400x300, device 144x48). Shared so any room-membership pre-check stays in
 *  lockstep with the reparent that follows it. */
export function nodeCenterFromAbsolute(
  node: SchematicNode,
  absolutePosition: { x: number; y: number },
): { x: number; y: number } {
  const isRoom = node.type === "room";
  const w = node.measured?.width ?? (isRoom ? 400 : 144);
  const h = node.measured?.height ?? (isRoom ? 300 : 48);
  return { x: absolutePosition.x + w / 2, y: absolutePosition.y + h / 2 };
}

function getPortFromHandle(
  nodes: SchematicNode[],
  nodeId: string,
  handleId: string | null,
): Port | undefined {
  if (!handleId) return undefined;
  const node = nodes.find((n) => n.id === nodeId);
  if (!node || node.type !== "device") return undefined;
  return findPortByHandle(node.data as DeviceData, handleId);
}

/**
 * Re-route validity for ONE LEG of a stubbed connection, whose tag end is a stub-label
 * node rather than a port (#318).
 *
 * The plain rules below can't judge this: they resolve both ends to ports and a tag has
 * none, so every leg came back invalid and a drop on a perfectly good port was read as a
 * release over empty space — deleting the pair. The tag is only a stand-in for the device
 * at the far end of the logical cable, so validate what the cable really joins: the port
 * being dropped on against the port on the partner leg's device, in the leg's own
 * direction. Both legs drop out of the edge list first — they ARE this cable, so they
 * must not count against the handle-occupancy guards.
 */
function stubLegRefusal(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  connection: Connection,
  tagId: string,
  excludeEdgeId: string | null,
): ConnectionRefusal | null {
  const broken = refuse("stub-link-broken", "This stubbed connection's link is broken, so it can't be re-routed.");
  const tag = nodes.find((n) => n.id === tagId);
  if (!tag || tag.type !== "stub-label") return broken;
  const linkId = (tag.data as import("./types").StubLabelData).linkedConnectionId;
  if (!linkId) return broken;

  // The partner leg carries the far device. Without it the link is already half-dead
  // (reconcileStubPairs is about to drop it) and there is nothing to re-route onto.
  const partner = edges.find(
    (e) => e.data?.linkedConnectionId === linkId && e.source !== tagId && e.target !== tagId,
  );
  if (!partner) return broken;
  const partnerTagId = stubTagEndOf(partner, nodes);
  if (!partnerTagId) return broken;

  // A leg runs device → tag on the source side and tag → device on the target side, so
  // each leg's orientation names which half of the logical cable it is. The two must
  // disagree; if they don't, the pair is malformed.
  const draggedIsSourceSide = connection.target === tagId;
  const partnerIsSourceSide = partner.target === partnerTagId;
  if (draggedIsSourceSide === partnerIsSourceSide) return broken;

  const dropped = draggedIsSourceSide
    ? { node: connection.source, handle: connection.sourceHandle ?? null }
    : { node: connection.target, handle: connection.targetHandle ?? null };
  const far = partnerIsSourceSide
    ? { node: partner.source, handle: partner.sourceHandle ?? null }
    : { node: partner.target, handle: partner.targetHandle ?? null };

  const straightThrough: Connection = draggedIsSourceSide
    ? { source: dropped.node, sourceHandle: dropped.handle, target: far.node, targetHandle: far.handle }
    : { source: far.node, sourceHandle: far.handle, target: dropped.node, targetHandle: dropped.handle };

  const ownLegs = edges.filter((e) => e.data?.linkedConnectionId === linkId || e.id === excludeEdgeId);
  return connectionRefusal(nodes, edges.filter((e) => !ownLegs.includes(e)), straightThrough, null, ownLegs);
}

/** Which connect-time rule refused a connection (#439). */
export type ConnectionRefusalCode =
  | "not-a-port"
  | "stub-link-broken"
  | "same-device"
  | "connector"
  | "signal"
  | "direction"
  | "multicable"
  | "occupied";

/** A refused connection: the rule that fired, and a short sentence in AV terms saying
 *  why. It is what the ghost preview and the drop toast show the user (#439). */
export interface ConnectionRefusal {
  code: ConnectionRefusalCode;
  message: string;
}

function refuse(code: ConnectionRefusalCode, message: string): ConnectionRefusal {
  return { code, message };
}

/** `"In 1" on Mixer` — how a refusal names a port. */
function portOnDevice(nodes: SchematicNode[], nodeId: string, port: Port): string {
  const node = nodes.find((n) => n.id === nodeId);
  const device = (node?.data as DeviceData | undefined)?.label;
  return device ? `"${port.label}" on ${device}` : `"${port.label}"`;
}

function signalMismatch(a: SignalType, b: SignalType): ConnectionRefusal {
  return refuse("signal", `Signal mismatch: ${signalLabel(a)} can't connect to ${signalLabel(b)}.`);
}

function directionRefusal(source: Port, target: Port): ConnectionRefusal {
  // Each end of the gesture keeps the role it started with, so a drag from an output
  // onto another output arrives here as output → output.
  const both = (d: Port["direction"]) => source.direction === d && target.direction === d;
  if (both("output")) return refuse("direction", "Both ports are outputs. Connect an output to an input.");
  if (both("input")) return refuse("direction", "Both ports are inputs. Connect an output to an input.");
  return refuse("direction", "Wrong direction. Connect an output to an input.");
}

/** One end of a connection that lands on a port already in use, and the refusal saying so. */
interface TakenEnd {
  end: "source" | "target";
  refusal: ConnectionRefusal;
}

/** The ends of a connection whose port can't take another cable. Multi-connect ports are
 *  never taken. `excludeEdgeId` (the connection itself, when it already exists) doesn't
 *  count against either end. */
function takenEnds(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  connection: Connection,
  sourcePort: Port,
  targetPort: Port,
  excludeEdgeId: string | null,
): TakenEnd[] {
  const others = edges.filter((e) => e.id !== excludeEdgeId);
  const withJack = sourcePort.direction === "passthrough" || targetPort.direction === "passthrough";
  const taken: TakenEnd[] = [];
  const check = (end: TakenEnd["end"], nodeId: string, handle: string | null, port: Port) => {
    const name = () => portOnDevice(nodes, nodeId, port);
    const add = (message: string) => { taken.push({ end, refusal: refuse("occupied", message) }); };
    const cabledAs = (role: TakenEnd["end"], h: string | null) => others.some((e) =>
      role === "source" ? e.source === nodeId && e.sourceHandle === h : e.target === nodeId && e.targetHandle === h);
    if (!port.multiConnect) {
      // With a jack at either end, or on a two-way port, a cable counts whichever way it was
      // drawn: a jack face can be patched into or out of (#462).
      if (cabledAs(end, handle) || ((withJack || port.direction === "bidirectional") && (cabledAs("source", handle) || cabledAs("target", handle)))) {
        add(`${name()} already has a connection. To allow more, turn on Multi-connect ("M") for that port in the device editor.`);
        return;
      }
      // A circuit patched through the jack in the Patch Bay uses both faces.
      if (
        port.direction === "passthrough" &&
        others.some((e) => e.data?.patchHops?.some((h) => h.panelNodeId === nodeId && h.portId === port.id))
      ) {
        add(`${name()} is in use: a connection is patched through it in the Patch Bay. Unpatch it there first.`);
        return;
      }
    }
    // For bidirectional ports, block the opposite side if one side is already connected
    if (!withJack && port.direction === "bidirectional" && handle) {
      const suffix = end === "source" ? ["-out", "-in"] : ["-in", "-out"];
      const other = handle.replace(/-(in|out|rear|front)$/, "") + (handle.endsWith(suffix[0]) ? suffix[1] : suffix[0]);
      if (cabledAs("source", other) || cabledAs("target", other)) add(`${name()} is already connected on its other side.`);
    }
  };
  check("source", connection.source, connection.sourceHandle, sourcePort);
  check("target", connection.target, connection.targetHandle, targetPort);
  return taken;
}

/** Connect-time rules, shared by the store's isValidConnection, its refusal explanation
 *  (#439), and port-edit revalidation (#306): null when the connection is allowed,
 *  otherwise the first rule that refused it. `excludeEdgeId` is the connection itself when
 *  it already exists. Occupancy is judged only where a cable newly arrives: an end that
 *  `moving` (that connection, or both legs of a stubbed one) already sits on stays put, so
 *  a port an old file cabled twice never costs the user the cable (#462).
 *
 *  A connector mismatch between two ordinary ports is NOT a refusal — onConnect takes
 *  those into the adapter flow. A pass-through face that won't mate IS refused here
 *  (code "connector"), so React Flow won't wire it directly, but onConnect still takes
 *  it into the same adapter flow (#449). */
export function connectionRefusal(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  connection: Connection,
  excludeEdgeId: string | null,
  moving: ConnectionEdge[] = edges.filter((e) => e.id === excludeEdgeId),
): ConnectionRefusal | null {
  // Exactly one end on a stub tag means a stub leg is being re-routed — judged against
  // the far device instead, since a tag is not a port. (Tag handles are not connectable,
  // so this is only ever reached from a reconnect drag, never a fresh one.)
  const tagId = stubTagEndOf(connection, nodes);
  if (tagId) return stubLegRefusal(nodes, edges, connection, tagId, excludeEdgeId);

  const sourcePort = getPortFromHandle(
    nodes,
    connection.source,
    connection.sourceHandle,
  );
  const targetPort = getPortFromHandle(
    nodes,
    connection.target,
    connection.targetHandle,
  );

  if (!sourcePort || !targetPort) return refuse("not-a-port", "Connections run between two ports.");

  const staysOn = (nodeId: string, handle: string | null) => moving.some((e) =>
    (e.source === nodeId && e.sourceHandle === handle) || (e.target === nodeId && e.targetHandle === handle));
  const occupied = takenEnds(nodes, edges, connection, sourcePort, targetPort, excludeEdgeId).find(({ end }) =>
    end === "source"
      ? !staysOn(connection.source, connection.sourceHandle)
      : !staysOn(connection.target, connection.targetHandle))?.refusal ?? null;

  // ── Passthrough port handling ────────────────────────────────────────
  const srcIsPassthrough = sourcePort.direction === "passthrough";
  const tgtIsPassthrough = targetPort.direction === "passthrough";

  if (srcIsPassthrough || tgtIsPassthrough) {
    // Detect which face of each passthrough port this connection uses
    const srcSide = connection.sourceHandle?.endsWith("-rear") ? "rear"
      : connection.sourceHandle?.endsWith("-front") ? "front"
      : undefined;
    const tgtSide = connection.targetHandle?.endsWith("-rear") ? "rear"
      : connection.targetHandle?.endsWith("-front") ? "front"
      : undefined;

    // Block same-device connections unless both handles are "-front" on a patch-panel
    // (that's a patch cable connecting two front-face jacks on the same panel)
    if (connection.source === connection.target) {
      const srcNode = nodes.find((n) => n.id === connection.source);
      const isFrontToFront = srcSide === "front" && tgtSide === "front";
      const isPatchPanel = isPatchPoint((srcNode as DeviceNode | undefined)?.data);
      if (!isFrontToFront || !isPatchPanel) {
        return refuse("same-device", "A device can't connect to itself. Only a patch panel's or wall plate's front jacks patch to each other.");
      }
    }

    // Resolve the effective connector type for each side
    const srcConnector = faceConnector(sourcePort, connection.sourceHandle);
    const tgtConnector = faceConnector(targetPort, connection.targetHandle);

    // Signal-type check: if either port inherits its signal from edges we can't know it
    // at connection time, so we accept anything. Otherwise use effectiveSignalType.
    const srcSignal = effectiveSignalType(sourcePort, connection.source, edges, srcIsPassthrough ? srcSide : undefined);
    const tgtSignal = effectiveSignalType(targetPort, connection.target, edges, tgtIsPassthrough ? tgtSide : undefined);
    const srcInherits = sourcePort.inheritsSignal && srcSignal === sourcePort.signalType;
    const tgtInherits = targetPort.inheritsSignal && tgtSignal === targetPort.signalType;
    if (!srcInherits && !tgtInherits && srcSignal !== tgtSignal) {
      const netBypass = NETWORK_SIGNAL_TYPES.has(srcSignal) && NETWORK_SIGNAL_TYPES.has(tgtSignal);
      const bareBypass = BARE_WIRE_CONNECTORS.has(srcConnector ?? "none" as never) ||
        BARE_WIRE_CONNECTORS.has(tgtConnector ?? "none" as never);
      const pairBypass = areSignalPairsCompatible(srcSignal, tgtSignal);
      if (!netBypass && !bareBypass && !pairBypass) return signalMismatch(srcSignal, tgtSignal);
    }

    if (occupied) return occupied;

    // Connector compatibility (bare-wire always passes). Checked last, so a "connector"
    // refusal means nothing but the connectors is wrong — onConnect takes exactly that
    // case into the adapter flow, as it does for any other port (#449).
    const srcFace = srcConnector ?? sourcePort.connectorType;
    const tgtFace = tgtConnector ?? targetPort.connectorType;
    if (!areConnectorsCompatible(srcFace, tgtFace)) {
      // areConnectorsCompatible passes when either is missing, so both are set here.
      return refuse(
        "connector",
        `Connector mismatch: ${connectorLabel(srcFace!)} won't mate with ${connectorLabel(tgtFace!)}.`,
      );
    }

    return null;
  }
  // ── End passthrough handling ─────────────────────────────────────────

  // Network signal types (ethernet, dante, etc.) can connect in any direction
  const networkBypass = NETWORK_SIGNAL_TYPES.has(sourcePort.signalType) && NETWORK_SIGNAL_TYPES.has(targetPort.signalType);
  // Bare-wire connectors (phoenix/terminal-block) bypass signal type checks — if you're
  // screwing bare wire into screw terminals, you presumably know what signal you're carrying
  const bareWireBypass = !!sourcePort.connectorType && !!targetPort.connectorType &&
    BARE_WIRE_CONNECTORS.has(sourcePort.connectorType) && BARE_WIRE_CONNECTORS.has(targetPort.connectorType);
  const signalBypass = areSignalsCompatibleViaConnector(
    sourcePort.signalType, sourcePort.connectorType,
    targetPort.signalType, targetPort.connectorType,
  ) || areSignalPairsCompatible(sourcePort.signalType, targetPort.signalType);
  if (!networkBypass && !bareWireBypass) {
    const canSource = sourcePort.direction === "output" || sourcePort.direction === "bidirectional";
    const canTarget = targetPort.direction === "input" || targetPort.direction === "bidirectional";
    if (!canSource || !canTarget) {
      // onConnect takes a signal mismatch between any two ordinary ports but a pair of
      // inputs into the adapter dialog, which talks about the signals — so the reason
      // has to name the signals too, or the ghost and the drop disagree.
      const bothInputs = sourcePort.direction === "input" && targetPort.direction === "input";
      if (
        !bothInputs &&
        sourcePort.signalType !== targetPort.signalType &&
        !areSignalPairsCompatible(sourcePort.signalType, targetPort.signalType)
      ) {
        return occupied ?? signalMismatch(sourcePort.signalType, targetPort.signalType);
      }
      return directionRefusal(sourcePort, targetPort);
    }
  }
  // Occupied comes before the signals here and above: onConnect answers a signal mismatch
  // with an adapter, which a port that is already taken has no room for.
  if (sourcePort.signalType !== targetPort.signalType && !networkBypass && !bareWireBypass && !signalBypass) {
    return occupied ?? signalMismatch(sourcePort.signalType, targetPort.signalType);
  }

  // Multicable ports can only connect to other multicable ports
  const srcIsMulticable = sourcePort.isMulticable ?? false;
  const tgtIsMulticable = targetPort.isMulticable ?? false;
  if (srcIsMulticable !== tgtIsMulticable) {
    if (occupied) return occupied;
    const trunk = srcIsMulticable
      ? portOnDevice(nodes, connection.source, sourcePort)
      : portOnDevice(nodes, connection.target, targetPort);
    const single = srcIsMulticable
      ? portOnDevice(nodes, connection.target, targetPort)
      : portOnDevice(nodes, connection.source, sourcePort);
    return refuse("multicable", `${trunk} is a multicable trunk and ${single} isn't. Trunks only connect to other trunks.`);
  }

  return occupied;
}

/** connectionRefusal for a gesture in progress: a re-route that puts the connection's end
 *  back where it was is always fine, whatever the rules now say about the pair. */
function gestureRefusal(nodes: SchematicNode[], edges: ConnectionEdge[], connection: Connection): ConnectionRefusal | null {
  const moving = _reconnectingEdgeId === null ? undefined : edges.find((e) => e.id === _reconnectingEdgeId);
  if (moving && sameEnds(moving, connection)) return null;
  return connectionRefusal(nodes, edges, connection, _reconnectingEdgeId);
}

function sameEnds(edge: Edge, c: Connection): boolean {
  return edge.source === c.source && edge.target === c.target &&
    (edge.sourceHandle ?? null) === c.sourceHandle && (edge.targetHandle ?? null) === c.targetHandle;
}

export const STUB_TAG_END_MSG = "A stub label isn't a connection end — re-route the device end instead";

/** True when re-routing `edge` to `c` would pull the leg of a stubbed connection off its
 *  tag. A tag is not a connection end, and half a stub must never be left behind (#318). */
function dragsStubTag(nodes: SchematicNode[], edge: Edge, c: Connection): boolean {
  const tagId = stubTagEndOf(edge, nodes);
  return !!tagId && c.source !== tagId && c.target !== tagId;
}

/** Which face of a passthrough port a handle addresses ("p1-front" → "front"). */
function handleFace(handle: string | null | undefined): "rear" | "front" | undefined {
  return handle?.endsWith("-rear") ? "rear" : handle?.endsWith("-front") ? "front" : undefined;
}

/** The connector a cable on this handle actually mates with: the front/rear face
 *  connector for a passthrough port, plain connectorType otherwise — the same
 *  resolution connectionRefusal applies. */
function faceConnector(port: Port, handle: string | null | undefined): ConnectorType | undefined {
  if (port.direction !== "passthrough") return port.connectorType;
  const face = handleFace(handle);
  return face === "rear" ? port.rearConnectorType
    : face === "front" ? port.frontConnectorType
    : port.connectorType;
}

/** The two ends of a connection as the adapter flow needs them. With a pass-through jack
 *  at either end, each port carries the connector its cable actually plugs into (the face's
 *  own, or the port's when that side has none set) and the signal it carries. An
 *  `inheritsSignal` jack with nothing on that face yet takes the signal of the other end,
 *  so the adapter is looked up for — and its legs carry — the signal running through the
 *  panel. Two ordinary ports come back as they are. */
function connectionEnds(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  connection: Connection,
): { sourcePort: Port; targetPort: Port } | null {
  const sourcePort = getPortFromHandle(nodes, connection.source, connection.sourceHandle);
  const targetPort = getPortFromHandle(nodes, connection.target, connection.targetHandle);
  if (!sourcePort || !targetPort) return null;
  if (sourcePort.direction !== "passthrough" && targetPort.direction !== "passthrough") return { sourcePort, targetPort };
  const signalOf = (port: Port, nodeId: string, handle: string | null | undefined) =>
    effectiveSignalType(port, nodeId, edges, port.direction === "passthrough" ? handleFace(handle) : undefined);
  const srcSignal = signalOf(sourcePort, connection.source, connection.sourceHandle);
  const tgtSignal = signalOf(targetPort, connection.target, connection.targetHandle);
  const srcUnresolved = !!sourcePort.inheritsSignal && srcSignal === sourcePort.signalType;
  const tgtUnresolved = !!targetPort.inheritsSignal && tgtSignal === targetPort.signalType;
  return {
    sourcePort: {
      ...sourcePort,
      connectorType: faceConnector(sourcePort, connection.sourceHandle) ?? sourcePort.connectorType,
      signalType: srcUnresolved && !tgtUnresolved ? tgtSignal : srcSignal,
    },
    targetPort: {
      ...targetPort,
      connectorType: faceConnector(targetPort, connection.targetHandle) ?? targetPort.connectorType,
      signalType: tgtUnresolved && !srcUnresolved ? srcSignal : tgtSignal,
    },
  };
}

/** The two ends of a connection refused only because a pass-through face won't mate
 *  (#449), ready for the adapter flow. Null for any other outcome, including a connection
 *  connectionRefusal allows. */
export function passThroughMismatchPorts(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  connection: Connection,
  excludeEdgeId: string | null,
): { sourcePort: Port; targetPort: Port } | null {
  if (connectionRefusal(nodes, edges, connection, excludeEdgeId)?.code !== "connector") return null;
  return connectionEnds(nodes, edges, connection);
}

/** The same connection drawn from its other end. */
function turnRound(c: Connection): Connection {
  return { source: c.target, sourceHandle: c.targetHandle, target: c.source, targetHandle: c.sourceHandle };
}

/** Whether onConnect takes this refused pair into the signal adapter flow: two ordinary
 *  ports carrying different signals, neither already taken (the callers check that: an
 *  occupied port is refused outright). Port directions mostly don't matter: a reversed
 *  adapter legitimately bridges into a strict output (the device hosts the adapter's
 *  plug — #310), and canWireAdapterBridge inside the matcher judges direction fit per
 *  orientation. Two pairs stay out: pass-through jacks, whose refusals are final apart
 *  from the connector one above, and input-to-input, which has no drawable outcome at
 *  all — no adapter leg, nor a forced connection, can ever be drawn from a strict input. */
function takesSignalAdapterFlow(source: Port, target: Port): boolean {
  return source.direction !== "passthrough" && target.direction !== "passthrough" &&
    !(source.direction === "input" && target.direction === "input") &&
    source.signalType !== target.signalType &&
    !areSignalPairsCompatible(source.signalType, target.signalType);
}

/** passThroughMismatchPorts for a NEW connection only. A re-route drag (the reconnecting
 *  id is set) never takes the jack adapter flow: React Flow doesn't fire onReconnect for
 *  a refused port, so the App goes on to disconnect the dragged end, and an adapter
 *  inserted first would land as a separate undo step beside a deleted cable. The drag
 *  preview (opensJackAdapterFlow) and onConnect both read this, so a re-route onto a jack
 *  that won't mate previews red and is refused with a toast, as before #449. */
function jackAdapterFlowPorts(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  connection: Connection,
): { sourcePort: Port; targetPort: Port } | null {
  if (_reconnectingEdgeId !== null) return null;
  return passThroughMismatchPorts(nodes, edges, connection, null);
}

/** A connection between two ordinary ports of one device that would be made, or taken into
 *  the adapter flow — the self-loop the canvas confirms before doing either (#380, #468). A patch panel's front-to-front patch cable runs
 *  between pass-through ports, so it never counts. */
function isUnconfirmedSelfLoop(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  connection: Connection,
  excludeEdgeId: string | null,
): boolean {
  if (connection.source !== connection.target) return false;
  const src = getPortFromHandle(nodes, connection.source, connection.sourceHandle);
  const tgt = getPortFromHandle(nodes, connection.target, connection.targetHandle);
  if (!src || !tgt || src.direction === "passthrough" || tgt.direction === "passthrough") return false;
  const refusal = connectionRefusal(nodes, edges, connection, excludeEdgeId);
  return refusal === null || (refusal.code !== "occupied" && takesSignalAdapterFlow(src, tgt));
}

/** The connections left once `replaceEdgeId` makes way for what replaces it, with its bundle
 *  dissolved if that leaves a single member. Untouched when nothing is being replaced. */
function withoutReplaced(edges: ConnectionEdge[], bundles: Record<string, BundleMeta>, replaceEdgeId: string | undefined) {
  if (!replaceEdgeId) return { edges, bundles };
  const { nodes, autoRoute } = useSchematicStore.getState();
  return gcBundles(edges.filter((e) => e.id !== replaceEdgeId), bundles, bundleLeaver(nodes, autoRoute));
}

/** What the user recorded on a cable, as opposed to what follows from its ports and route. */
const CABLE_RECORD_FIELDS = [
  "cableId", "cableLength", "multicableLabel", "label", "sourceLabel", "targetLabel",
  "hideCableId", "cableIdGap", "cableIdMidOffset", "cableIdLabelMode", "lineStyle", "strokeWidth",
  "color", "cableUse", "gaugeAwg", "cableAlias", "notes", "tested", "testedDate",
] as const satisfies readonly (keyof ConnectionData)[];

/** The user's own details from the cable that `pending` replaces, to put on its replacement,
 *  and the end of the pending connection that the cable already sat on (the source when it
 *  sat on both). End labels follow their ends when `pending`, or the caller's `flip`, runs
 *  the other way from the cable. */
function replacedCableRecord(
  edges: ConnectionEdge[],
  pending: NonNullable<SchematicState["pendingIncompatibleConnection"]>,
  flip = false,
): { record: Partial<ConnectionData>; keptEnd: "source" | "target" } {
  const old = pending.replaceEdgeId ? edges.find((e) => e.id === pending.replaceEdgeId) : undefined;
  if (!old?.data) return { record: {}, keptEnd: "source" };
  const { source, sourceHandle, target, targetHandle } = pending.connection;
  const wasSource = (node: string, handle: string | null) => old.source === node && (old.sourceHandle ?? null) === handle;
  const wasTarget = (node: string, handle: string | null) => old.target === node && (old.targetHandle ?? null) === handle;
  const sameWay = wasSource(source, sourceHandle) || wasTarget(target, targetHandle);
  const reversed = !sameWay && (wasTarget(source, sourceHandle) || wasSource(target, targetHandle));
  const record: Partial<ConnectionData> = {};
  for (const k of CABLE_RECORD_FIELDS) {
    const from = reversed === flip ? k : k === "sourceLabel" ? "targetLabel" : k === "targetLabel" ? "sourceLabel" : k;
    if (old.data[from] !== undefined) (record as Record<string, unknown>)[k] = old.data[from];
  }
  return { record, keptEnd: wasSource(source, sourceHandle) || wasTarget(source, sourceHandle) ? "source" : "target" };
}

/** After a device's ports are edited, find connections on that device that the new
 *  port properties make invalid — connector/signal types, but also direction,
 *  multi-connect, and multicore — using the same rules as connect time (#306).
 *  Connections the user already accepted as mismatched (connectorMismatch /
 *  allowIncompatible) are skipped, and so is anything that was already wrong before the
 *  edit: only what the edit itself broke is listed. `before` is the schematic it was made
 *  in; left out, only this device's ports are taken to have changed. Pure so it can be
 *  unit-tested. */
export function findInvalidatedConnections(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  nodeId: string,
  oldPorts: Port[],
  before: SchematicNode[] = nodes.map((n) =>
    n.id === nodeId && n.type === "device" ? { ...n, data: { ...n.data, ports: oldPorts } } as DeviceNode : n),
): PortEditConflict[] {
  const node = nodes.find((n) => n.id === nodeId && n.type === "device");
  if (!node) return [];
  const oldById = new Map(oldPorts.map((p) => [p.id, p]));
  const changed = new Set<string>();
  for (const p of (node.data as DeviceData).ports) {
    const old = oldById.get(p.id);
    if (!old) continue;
    if (
      old.connectorType !== p.connectorType ||
      old.signalType !== p.signalType ||
      old.frontConnectorType !== p.frontConnectorType ||
      old.rearConnectorType !== p.rearConnectorType ||
      old.direction !== p.direction ||
      (old.multiConnect ?? false) !== (p.multiConnect ?? false) ||
      (old.isMulticable ?? false) !== (p.isMulticable ?? false)
    ) {
      changed.add(p.id);
    }
  }
  if (changed.size === 0) return [];

  // Handles are usually the bare port id; bidirectional/passthrough ports append
  // -in/-out/-rear/-front. Port ids can themselves end in such a suffix, so prefer
  // an exact id match before stripping — same contract as getPortFromHandle.
  const portIds = new Set((node.data as DeviceData).ports.map((p) => p.id));
  const handlePortId = (h: string) =>
    portIds.has(h) ? h : h.replace(/-(in|out|rear|front)$/, "");

  const conflicts: PortEditConflict[] = [];
  for (const e of edges) {
    const touchesEdit =
      (e.source === nodeId && changed.has(handlePortId(e.sourceHandle ?? ""))) ||
      (e.target === nodeId && changed.has(handlePortId(e.targetHandle ?? "")));
    if (!touchesEdit) continue;
    if (e.data?.connectorMismatch || e.data?.allowIncompatible) continue;

    const sourcePort = getPortFromHandle(nodes, e.source, e.sourceHandle ?? null);
    const targetPort = getPortFromHandle(nodes, e.target, e.targetHandle ?? null);
    if (!sourcePort || !targetPort) continue;

    const connection: Connection = {
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
    };

    // Classify (and later adapt) by what the cable actually plugs into: the face
    // connector on passthrough ports and the effective (possibly inherited) signal.
    const cableAt = (source: Port, target: Port) => ({
      sourceConnector: faceConnector(source, e.sourceHandle),
      targetConnector: faceConnector(target, e.targetHandle),
      sourceSignal: effectiveSignalType(source, e.source, edges, source.direction === "passthrough" ? handleFace(e.sourceHandle) : undefined),
      targetSignal: effectiveSignalType(target, e.target, edges, target.direction === "passthrough" ? handleFace(e.targetHandle) : undefined),
    });
    const { sourceConnector, targetConnector, sourceSignal, targetSignal } = cableAt(sourcePort, targetPort);

    // The same connection as it stood before the edit.
    const oldSource = getPortFromHandle(before, e.source, e.sourceHandle ?? null);
    const oldTarget = getPortFromHandle(before, e.target, e.targetHandle ?? null);
    const was = oldSource && oldTarget ? {
      ...cableAt(oldSource, oldTarget),
      code: connectionRefusal(before, edges, connection, e.id)?.code,
      taken: takenEnds(before, edges, connection, oldSource, oldTarget, e.id).map((t) => t.end),
    } : null;
    const sameConnectors = was?.sourceConnector === sourceConnector && was?.targetConnector === targetConnector;
    const sameSignals = was?.sourceSignal === sourceSignal && was?.targetSignal === targetSignal;

    const push = (reason: PortEditConflict["reason"]) =>
      conflicts.push({
        edgeId: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? null,
        targetHandle: e.targetHandle ?? null,
        sourcePort,
        targetPort,
        sourceConnector,
        targetConnector,
        sourceSignal,
        targetSignal,
        reason,
      });

    // Both ends already sit where they are, so connectionRefusal leaves occupancy out; a
    // port counts as newly taken only when the edit made it so (Multi-connect turned off).
    const code = connectionRefusal(nodes, edges, connection, e.id)?.code;
    const refusedBefore = !!code && was?.code === code &&
      (code === "signal" ? sameSignals : code === "connector" ? sameConnectors : true);
    const newlyTaken = takenEnds(nodes, edges, connection, sourcePort, targetPort, e.id)
      .some((t) => !was?.taken.includes(t.end));
    if ((code && !refusedBefore) || newlyTaken) {
      const connectorsBad =
        !!sourceConnector && !!targetConnector &&
        !areConnectorsCompatible(sourceConnector, targetConnector);
      // Matching connectors and signals that still fail validation mean a cause no
      // adapter can bridge (direction, multi-connect, multicore) — say so honestly.
      push(
        connectorsBad && sourceSignal === targetSignal ? "connector-mismatch"
          : sourceSignal !== targetSignal ? "signal-mismatch"
          : "incompatible",
      );
      continue;
    }

    // Connector mismatches don't fail isValidConnection — onConnect handles them
    // with the adapter flow — so apply the same connector checks here.
    if (
      sourceConnector && targetConnector && !sameConnectors &&
      ((sourceConnector !== targetConnector &&
        !areConnectorsCompatible(sourceConnector, targetConnector)) ||
        needsAdapter(sourceConnector, targetConnector))
    ) {
      push("connector-mismatch");
    }
  }
  return conflicts;
}

/** Revalidate every device whose ports differ between two whole-schematic states.
 *  Redo re-applies the very port edit the user undid, so it has to re-stage that
 *  edit's conflicts rather than land the invalid cables silently (#326). Devices
 *  absent from the outgoing state, and ports the restore added or removed, aren't
 *  edits — findInvalidatedConnections only looks at ports present on both sides. */
function revalidateRestoredState(
  fromNodes: SchematicNode[],
  toNodes: SchematicNode[],
  toEdges: ConnectionEdge[],
): PortEditConflict[] {
  const portsBefore = new Map<string, Port[]>();
  for (const n of fromNodes) {
    if (n.type === "device") portsBefore.set(n.id, (n.data as DeviceData).ports);
  }
  const conflicts: PortEditConflict[] = [];
  // A cable between two restored devices is found from each end — one conflict each.
  const seen = new Set<string>();
  for (const n of toNodes) {
    if (n.type !== "device") continue;
    const oldPorts = portsBefore.get(n.id);
    if (!oldPorts) continue;
    for (const c of findInvalidatedConnections(toNodes, toEdges, n.id, oldPorts, fromNodes)) {
      if (seen.has(c.edgeId)) continue;
      seen.add(c.edgeId);
      conflicts.push(c);
    }
  }
  return conflicts;
}

/** Drop connections whose device or port is gone, and point the rest at the handles their
 *  ports have, so a file saved with stale ones gets its hidden cables back. */
function removeOrphanedEdges(nodes: SchematicNode[], edges: ConnectionEdge[]): ConnectionEdge[] {
  return reattachHandles(nodes, edges.filter((e) => {
    const srcNode = nodes.find((n) => n.id === e.source);
    const tgtNode = nodes.find((n) => n.id === e.target);
    if (!srcNode || !tgtNode) return false;
    if (srcNode.type === "device" && !getPortFromHandle(nodes, e.source, e.sourceHandle ?? null)) return false;
    if (tgtNode.type === "device" && !getPortFromHandle(nodes, e.target, e.targetHandle ?? null)) return false;
    return true;
  }));
}

function loadCustomTemplates(): DeviceTemplate[] {
  return readStoredCustomTemplates() ?? [];
}

/**
 * The stored custom template list, or null when nothing has ever been saved (or storage is
 * unreadable). A stored "[]" — a library the user cleared — is a real, empty list (#251).
 */
function readStoredCustomTemplates(): DeviceTemplate[] | null {
  try {
    const raw = localStorage.getItem(TEMPLATES_KEY);
    if (raw == null) return null;
    const templates = JSON.parse(raw) as DeviceTemplate[];
    if (!Array.isArray(templates)) return null;
    // Migrate legacy custom templates: move unique key from deviceType to id
    for (const t of templates) {
      if (!t.id && t.deviceType.startsWith("custom-")) {
        t.id = t.deviceType;
      }
    }
    return templates;
  } catch {
    return null;
  }
}

function saveCustomTemplates(templates: DeviceTemplate[]) {
  try {
    localStorage.setItem(TEMPLATES_KEY, JSON.stringify(templates));
  } catch {
    // silently fail
  }
}

/**
 * The custom template list to mutate. Every tab of the app (and the installed app) shares one
 * localStorage but keeps its own in-memory copy, so a tab that missed another tab's writes
 * would otherwise save its stale list back over them — wiping devices imported elsewhere, or
 * resurrecting ones deleted or cleared there (#251). Whatever is stored is the truth; memory
 * is used only when nothing has been stored yet or storage can't be read.
 */
function withStoredCustomTemplates(inMemory: DeviceTemplate[]): DeviceTemplate[] {
  return readStoredCustomTemplates() ?? inMemory;
}

/** Same idea for the library order list (#251). */
function withStoredCustomTemplateOrder(inMemory: string[]): string[] {
  try {
    const raw = localStorage.getItem(TEMPLATE_META_KEY);
    const order = raw ? (JSON.parse(raw) as CustomTemplateMeta).order : undefined;
    if (Array.isArray(order)) return order;
  } catch { /* use memory */ }
  return inMemory;
}

function loadCustomTemplateMeta(templates: DeviceTemplate[]): CustomTemplateMeta {
  try {
    const raw = localStorage.getItem(TEMPLATE_META_KEY);
    if (raw) return JSON.parse(raw) as CustomTemplateMeta;
  } catch { /* fall through */ }
  // First load: initialize from current template order
  return { groups: [], order: templates.map((t) => templateKey(t)), groupAssignments: {} };
}

function saveCustomTemplateMeta(meta: CustomTemplateMeta) {
  try {
    localStorage.setItem(TEMPLATE_META_KEY, JSON.stringify(meta));
  } catch {
    // silently fail
  }
}

function loadCategoryOrder(): string[] | null {
  try {
    const raw = localStorage.getItem(CATEGORY_ORDER_KEY);
    return raw ? (JSON.parse(raw) as string[]) : null;
  } catch { return null; }
}

function saveCategoryOrder(order: string[] | null) {
  try {
    if (order) localStorage.setItem(CATEGORY_ORDER_KEY, JSON.stringify(order));
    else localStorage.removeItem(CATEGORY_ORDER_KEY);
  } catch { /* silently fail */ }
}

const _initCustomTemplates = loadCustomTemplates();
const _initCustomMeta = loadCustomTemplateMeta(_initCustomTemplates);

export const useSchematicStore = create<SchematicState>((set, get) => ({
  nodes: [],
  edges: [],
  schematicName: "Untitled Schematic",
  loadSeq: 0,
  docSeq: 0,
  editingNodeId: null,
  creatingNodeId: null,
  customTemplates: _initCustomTemplates,
  ownedGear: [],
  showOwnedGearPane: false,
  libraryActiveTab: "devices",
  customTemplateGroups: _initCustomMeta.groups,
  customTemplateOrder: _initCustomMeta.order,
  customTemplateGroupAssignments: _initCustomMeta.groupAssignments,
  categoryOrder: loadCategoryOrder(),
  routedEdges: {},
  focusNodeIds: null,
  routingDebugData: null,
  deviceContextMenu: null,
  setDeviceContextMenu: (menu) => set({ deviceContextMenu: menu }),
  deviceSwapTarget: null,
  edgeContextMenu: null,
  roomContextMenu: null,
  stubLabelContextMenu: null,
  textStubContextMenu: null,
  imageContextMenu: null,
  noteContextMenu: null,
  portContextMenu: null,
  autoRoute: true,
  _edgeWaypointStash: null,
  _bundleStash: null,
  _stashMembership: null,
  autoRouteConfirmPending: false,
  edgeHitboxSize: 10,
  panMode: DEFAULT_PAN_MODE,
  debugEdges: false,
  debugShowLabels: true,
  debugShowObstacles: true,
  debugShowPenalties: true,
  debugShowWaypoints: true,
  debugShowGrid: true,
  routingParamVersion: 0,
  resizeGuides: [],
  isDemo: false,
  isDragging: false,
  isRouting: false,
  overlapNodeId: null,
  undoSize: 0,
  redoSize: 0,
  printView: false,
  printPaperId: "arch-d",
  printOrientation: "landscape" as Orientation,
  printScale: 1.0,
  printCustomWidthIn: 24,
  printCustomHeightIn: 36,
  printOriginOffsetX: 0,
  printOriginOffsetY: 0,
  printTitleBlockEnabled: true,
  printContinuationName: "device",
  colorKeyEnabled: false,
  colorKeyCorner: "bottom-left" as "top-left" | "top-right" | "bottom-left" | "bottom-right",
  colorKeyColumns: 1,
  colorKeyPage: "all" as "first" | "last" | "all",
  colorKeyOverrides: undefined,
  cableCosts: undefined,
  bundles: {},
  roomDistances: undefined,
  distanceSettings: undefined,
  titleBlock: { showName: "", venue: "", designer: "", engineer: "", date: "", drawingTitle: "", company: "", revision: "", logo: "", customFields: [] },
  titleBlockLayout: createDefaultLayout(),
  signalColors: undefined,
  signalLineStyles: undefined,
  documentTypes: {},
  reportLayouts: {},
  reportHiddenColumns: {},
  globalReportHeaderLayout: null,
  globalReportFooterLayout: null,
  hiddenSignalTypes: "",
  hiddenPinSignalTypes: "",
  hideUnconnectedPorts: false,
  showPortCounts: false,
  templateHiddenSignals: {},
  templatePresets: {},
  favoriteTemplates: [],
  scrollConfig: { ...DEFAULT_SCROLL_CONFIG },
  cableNamingScheme: "type-prefix" as "sequential" | "type-prefix",
  cableIdDigits: CABLE_ID_DIGITS_DEFAULT,
  cableIdPrefixes: {} as Record<string, string>,
  cableIdSequentialPrefix: CABLE_ID_SEQUENTIAL_PREFIX_DEFAULT,
  labelCase: DEFAULT_LABEL_CASE,
  currency: "USD",
  status: undefined,
  showLineJumps: true,
  showMinimap: loadShowMinimap(),
  mcpBridgeEnabled: loadMcpEnabled(),
  mcpBridgeToken: loadMcpToken(),
  mcpBridgePort: loadMcpPort(),
  mcpEditLockedRooms: loadMcpEditLockedRooms(),
  mcpBridgeStatus: "off",
  mcpBridgeStatusDetail: undefined,
  showFacePlateDetail: false,
  showConnectionLabels: true,
  showCableIdLabels: true,
  showCustomLabels: true,
  showCableLengthLabels: false,
  showPortAddresses: false,
  cableIdGap: 4,
  cableIdMidOffset: 0,
  cableIdLabelMode: "endpoint" as "endpoint" | "midpoint",
  stubLabelShowArrow: DEFAULT_STUB_LABEL_SHOW_ARROW,
  stubLabelShowPort: DEFAULT_STUB_LABEL_SHOW_PORT,
  stubLabelShowRoom: DEFAULT_STUB_LABEL_SHOW_ROOM,
  stubLabelPageMode: DEFAULT_STUB_LABEL_PAGE_MODE,
  defaultConnectionType: DEFAULT_CONNECTION_TYPE,
  useShortNames: false,
  wrapDeviceLabels: false,
  appDefaultDeviceHeaderColor: loadAppDefaultHeaderColor(),
  defaultDeviceHeaderColor: undefined,
  appDefaultStubLabelMode: loadAppDefaultStubLabelMode(),
  defaultStubLabelMode: undefined,
  cableIdMap: {},
  cloudSchematicId: null,
  cloudSavedAt: null,
  fileHandle: null,
  isOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
  pendingIncompatibleConnection: null,
  pendingSelfConnection: null,
  pendingPortEditConflicts: null,
  hideAdapters: false,
  hiddenAdapterNodeIds: new Set(),
  hiddenVirtualEdgeIds: new Set(),
  virtualEdgeGradients: {},
  patchAssignEdgeId: null,
  patchTracedEdgeId: null,
  pages: [],
  activePage: "schematic",

  setHideAdapters: (hide) => {
    const state = get();
    // Update adapter wrapper styles now so React Flow re-measures hidden/shown adapters
    // without waiting for the next route; the route builders re-sync against the same
    // resolved set when they publish it.
    const updatedNodes = syncHiddenAdapterStyles(
      state.nodes,
      resolveHiddenAdapterIds(state.nodes, hide, state.edges),
    );
    set({ hideAdapters: hide, nodes: updatedNodes });
    get().saveToLocalStorage();
  },

  onNodesChange: (changes) => {
    const updated = applyNodeChanges(changes, get().nodes) as SchematicNode[];
    // Keep room zIndex pinned low (React Flow may reset it)
    const normalized = updated.map((n) => {
      if (n.type !== "room") return n;
      const locked = (n.data as import("./types").RoomData).locked;
      return {
        ...n,
        zIndex: -1,
        selectable: !locked,
        className: locked ? "locked" : undefined,
      };
    });
    // Mirror waypoint node positions back to canonical edge.data.manualWaypoints
    // so the router and persistence see drag/multi-select-drag results.
    const hasPositionChange = changes.some((c) => c.type === "position");
    const oldEdges = get().edges;
    const newEdges = hasPositionChange
      ? syncEdgesFromWaypointNodes(oldEdges, normalized)
      : oldEdges;
    // Same for a bundle's trunk, whose handles belong to the bundle, not to one connection.
    const oldBundles = get().bundles;
    const newBundles = hasPositionChange ? syncBundlesFromNodes(oldBundles, normalized) : oldBundles;
    set({
      nodes: normalized,
      ...(newEdges !== oldEdges ? { edges: newEdges } : {}),
      ...(newBundles !== oldBundles ? { bundles: newBundles } : {}),
    });
    scheduleAutosave();
  },

  onEdgesChange: (changes) => {
    const hasRemove = changes.some((c) => c.type === "remove");
    if (hasRemove) {
      const state = get();
      pushUndo({ nodes: state.nodes, edges: state.edges });
    }
    const newEdges = applyEdgeChanges(changes, get().edges) as ConnectionEdge[];
    if (hasRemove) {
      // Losing one leg of a stubbed connection also strands its partner leg and both
      // tags (#318) — cascade that first, so the waypoint reconcile below sees the final
      // edge list and doesn't leave path handles behind for the cascaded leg.
      const healed = reconcileStubPairs(get().nodes, newEdges);
      set({ edges: healed.edges, nodes: reconcileWaypointNodes(healed.nodes, healed.edges) });
    } else {
      set({ edges: newEdges });
    }
    scheduleAutosave();
  },

  onConnect: (connection) => {
    const state = get();
    // A device input can't be the drawn source of a connection (it renders as a target
    // only, #310), so one passed as the source into a jack is turned round (#468).
    if (
      getPortFromHandle(state.nodes, connection.source, connection.sourceHandle)?.direction === "input" &&
      getPortFromHandle(state.nodes, connection.target, connection.targetHandle)?.direction === "passthrough"
    ) {
      connection = turnRound(connection);
    }

    // Exactly one matching adapter auto-inserts (insertAdapterBetween handles its own
    // undo); zero or several show the dialog for the user to choose (or connect anyway).
    const startAdapterFlow = (
      pendingConn: NonNullable<SchematicState["pendingIncompatibleConnection"]>,
      adapterMatches: DeviceTemplate[],
    ) => {
      set({ pendingIncompatibleConnection: pendingConn });
      if (adapterMatches.length === 1 && !get().insertAdapterBetween(adapterMatches[0])) {
        // A refused insert (e.g. a preset reshaped the adapter's ports) clears the pending
        // state — restore it so the dialog reports instead of the drop ending silently (#310).
        set({ pendingIncompatibleConnection: pendingConn });
      }
    };
    const allTemplates = () => [...DEVICE_TEMPLATES, ...state.customTemplates];
    const startConnectorFlow = (ends: { sourcePort: Port; targetPort: Port }) => {
      // A drag that starts at a jack and ends on a device output runs against the signal:
      // turn it round so the adapter is matched and placed output → adapter → jack, on the
      // device side of the panel.
      const turn = ends.targetPort.direction === "output" && ends.sourcePort.direction === "passthrough";
      const { sourcePort, targetPort } = turn ? { sourcePort: ends.targetPort, targetPort: ends.sourcePort } : ends;
      startAdapterFlow(
        { connection: turn ? turnRound(connection) : connection, sourcePort, targetPort, reason: "connector-mismatch" },
        findAdaptersForConnectorBridge(
          sourcePort.connectorType!, targetPort.connectorType!, sourcePort.signalType, allTemplates(),
          { sourcePort, targetPort },
        ),
      );
    };

    if (!state.isValidConnection(connection)) {
      // A pass-through jack whose face won't mate takes the same adapter flow as any
      // other port (#449).
      const jack = jackAdapterFlowPorts(state.nodes, state.edges, connection);
      if (jack) {
        startConnectorFlow(jack);
        return;
      }
      // Check if the failure is specifically a signal-type mismatch — a signal-mismatch
      // drop must never end silently (#310).
      const srcPort = getPortFromHandle(state.nodes, connection.source, connection.sourceHandle);
      const tgtPort = getPortFromHandle(state.nodes, connection.target, connection.targetHandle);
      if (
        srcPort && tgtPort && takesSignalAdapterFlow(srcPort, tgtPort) &&
        state.explainConnectionRefusal(connection)?.code !== "occupied"
      ) {
        startAdapterFlow(
          {
            connection, sourcePort: srcPort, targetPort: tgtPort, reason: "signal-mismatch",
            // A re-route keeps its cable until the adapter (or Connect Anyway) replaces it,
            // so backing out of the dialog loses nothing.
            ...(_reconnectingEdgeId !== null ? { replaceEdgeId: _reconnectingEdgeId } : {}),
          },
          findAdaptersForSignalBridge(
            srcPort.signalType, tgtPort.signalType, allTemplates(),
            { sourcePort: srcPort, targetPort: tgtPort },
          ),
        );
      }
      return;
    }

    // A jack end is judged by the connector on the face being connected to (#468).
    const ends = connectionEnds(state.nodes, state.edges, connection);
    if (ends) {
      // Any mismatch, plus the CONNECTOR_ACCEPTS pairs that mate only through an adapter
      // cable (XLR ↔ TRS).
      const { sourcePort: { connectorType: a }, targetPort: { connectorType: b } } = ends;
      if (!areConnectorsCompatible(a, b) || needsAdapter(a, b)) {
        startConnectorFlow(ends);
        return;
      }
    }

    const sourcePort = getPortFromHandle(state.nodes, connection.source, connection.sourceHandle);
    const targetPort = getPortFromHandle(state.nodes, connection.target, connection.targetHandle);

    pushUndo({ nodes: state.nodes, edges: state.edges });

    // Check if either port is direct-attach (adapter plugs directly into device)
    const isDirectAttach = sourcePort?.directAttach || targetPort?.directAttach;

    const newEdgeData: ConnectionData = {
      signalType: sourcePort?.signalType ?? "custom",
      ...(isDirectAttach ? { directAttach: true } : {}),
    };
    const existingEdges = ensureUniqueEdgeIds(state.edges);
    const newEdge: ConnectionEdge = {
      id: nextEdgeId(existingEdges),
      source: connection.source,
      target: connection.target,
      sourceHandle: connection.sourceHandle,
      targetHandle: connection.targetHandle,
      data: newEdgeData,
      style: {
        stroke: resolveEdgeStroke(newEdgeData),
        strokeWidth: isDirectAttach ? 1 : 2,
      },
    };

    set({
      nodes: existingEdges === state.edges ? state.nodes : reconcileWaypointNodes(state.nodes, existingEdges),
      edges: [...existingEdges, newEdge],
    });

    // A "stub" default runs the brand-new connection straight through the same
    // conversion the right-click action uses, so drawing a connection and stubbing it
    // by hand land on byte-identical state (#353).
    if (!applyDefaultConnectionType(newEdge.id)) get().saveToLocalStorage();
    warnNewExclusiveConflicts(state.edges);
  },

  addDevice: (template, position) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });

    // Check for a project preset for this template
    const preset = template.id ? state.templatePresets[template.id] : undefined;

    let ports: Port[];
    let hiddenPorts: string[] | undefined;
    let color = template.color;

    if (preset) {
      // Clone preset ports, then map preset hiddenPorts through old→new ID mapping
      const cloned = clonePorts(preset.ports);
      const idMap = new Map<string, string>();
      preset.ports.forEach((p, i) => {
        idMap.set(p.id, cloned[i].id);
        // Preserve templatePortId across the preset → placement clone.
        if (p.templatePortId) cloned[i].templatePortId = p.templatePortId;
      });
      ports = cloned;
      hiddenPorts = preset.hiddenPorts?.map((id) => idMap.get(id) ?? id).filter((id) => cloned.some((p) => p.id === id));
      color = preset.color ?? template.color;
    } else {
      ports = clonePorts(template.ports);
      // Stamp templatePortId so sync can reconcile even if port IDs drift.
      ports.forEach((p, i) => { p.templatePortId = template.ports[i].id; });
    }

    // Header color for a freshly placed device — the project preset's saved color, then the
    // template's own saved color, then the project override, then the app preference, then
    // nothing at all (the theme's surface color). A color saved onto this template or its
    // preset is about this device specifically, so it beats both defaults. Stamped here so a
    // later change to any of them leaves this device alone (#354).
    const headerColor = resolveDeviceHeaderColor(
      preset?.headerColor,
      template.headerColor,
      state.defaultDeviceHeaderColor,
      state.appDefaultDeviceHeaderColor,
    );

    // Initialize expansion slots from template (recursively handles sub-slots)
    let installedSlots: InstalledSlot[] | undefined;
    let missingCards: MissingSlotCard[] = [];
    if (template.slots && template.slots.length > 0) {
      const result = processTemplateSlots(template.slots, state.customTemplates);
      installedSlots = result.installedSlots;
      missingCards = result.missingCards;
      // A template saved by an older build (or a preset saved from a fitted chassis) also lists
      // the installed cards' ports as its own; the cards just brought them again. Drop those
      // copies, keeping any whose card didn't resolve (#422).
      const { kept, replacedBy } = dropBakedCardPorts(ports, result.ports);
      if (replacedBy.size > 0 && hiddenPorts) {
        hiddenPorts = hiddenPorts.map((id) => replacedBy.get(id)?.id ?? id);
      }
      ports = [...kept, ...result.ports];
    }

    const newNode: DeviceNode = {
      id: nextNodeId(),
      type: "device",
      position,
      // stampNewDevice: new placements size themselves to their labels (#418); files
      // saved before the flag existed load without it and keep the standard width.
      data: stampNewDevice({
        label: template.label,
        deviceType: template.deviceType,
        ports,
        color,
        ...(headerColor ? { headerColor } : {}),
        baseLabel: template.label,
        model: template.label,
        ...(template.shortName ? { shortName: template.shortName } : {}),
        ...(template.id ? { templateId: template.id } : {}),
        ...(template.version ? { templateVersion: template.version } : {}),
        ...(template.manufacturer ? { manufacturer: template.manufacturer } : {}),
        ...(template.modelNumber ? { modelNumber: template.modelNumber } : {}),
        ...(template.referenceUrl ? { referenceUrl: template.referenceUrl } : {}),
        ...(template.category ? { category: template.category } : {}),
        ...(template.powerDrawW != null ? { powerDrawW: template.powerDrawW } : {}),
        ...(template.powerCapacityW != null ? { powerCapacityW: template.powerCapacityW } : {}),
        ...(template.voltage ? { voltage: template.voltage } : {}),
        ...(template.poeBudgetW != null ? { poeBudgetW: template.poeBudgetW } : {}),
        ...(template.poeDrawW != null ? { poeDrawW: template.poeDrawW } : {}),
        ...(template.unitCost != null ? { unitCost: template.unitCost } : {}),
        ...(template.thermalBtuh != null ? { thermalBtuh: template.thermalBtuh } : {}),
        ...(template.searchTerms?.length ? { searchTerms: [...template.searchTerms] } : {}),
        ...(template.heightMm != null ? { heightMm: template.heightMm } : {}),
        ...(template.widthMm != null ? { widthMm: template.widthMm } : {}),
        ...(template.depthMm != null ? { depthMm: template.depthMm } : {}),
        ...(template.weightKg != null ? { weightKg: template.weightKg } : {}),
        ...(template.rackForm ? { rackForm: template.rackForm } : {}),
        ...(template.hostname ? { hostname: template.hostname } : {}),
        ...(hiddenPorts && hiddenPorts.length > 0 ? { hiddenPorts } : {}),
        ...(template.isVenueProvided ? { isVenueProvided: true } : {}),
        ...(template.deviceType === "cable-accessory" ? { isCableAccessory: true } : {}),
        ...(template.deviceType === "cable-accessory" &&
          template.ports.some((p) => p.isMulticable && p.connectorType === "none")
          ? { integratedWithCable: true }
          : {}),
        ...(installedSlots && installedSlots.length > 0 ? { slots: installedSlots } : {}),
        // Aux data: carry template's rows, or seed a default {{deviceType}} header row so
        // new placements match the unified aux-data model from schema v27.
        ...(template.auxiliaryData?.length
          ? { auxiliaryData: template.auxiliaryData.map((r) => ({ ...r })) }
          : { auxiliaryData: [{ text: "{{deviceType}}", position: "header" as const }] }),
      }),
    };
    set({ nodes: renumberNodes([...get().nodes, newNode]) });
    get().saveToLocalStorage();

    // A card the template itself names (a slot's default, or one saved into a sub-slot) that
    // isn't in the library or your templates any more — a deleted custom card, or a template
    // from a newer library. Say so rather than leave an unexplained empty slot.
    const named = missingCards.filter((m) => m.fromTemplate);
    if (named.length > 0) {
      const list = named.slice(0, 3).map((m) => `"${m.cardId}" for ${m.slotLabel}`).join(", ");
      const more = named.length > 3 ? ` and ${named.length - 3} more` : "";
      get().addToast(
        `${template.label}: couldn't find card ${list}${more} — slot${named.length === 1 ? "" : "s"} left empty`,
        "info",
      );
    }
  },

  removeSelected: () => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const selectedNodeIds = new Set(
      state.nodes.filter((n) => n.selected).map((n) => n.id),
    );
    const selectedEdgeIds = new Set(
      state.edges.filter((e) => e.selected).map((e) => e.id),
    );

    // A connection through a hidden adapter is drawn as ONE connection — the adapter and
    // its far leg render as nothing. Deleting any part of that run (either leg, either
    // stub half of a stubbed leg, or the device at either end) must take the whole run:
    // adapter + both legs, or the far leg stays behind on an invisible adapter, still
    // holding its port so nothing can be plugged back in (#426). Only an adapter wired
    // exactly inline (two legs) cascades — a custom adapter with a third connection
    // keeps it, loses just the deleted leg, and is drawn again by the both-sides rule.
    // Cascaded adapters join the selected set below, so every reconciler (stub pairs,
    // waypoints, bundles, hops, rack placements) treats them as deleted devices.
    const cascadeCandidates = new Map<string, string[]>();
    for (const id of resolveHiddenAdapterIds(state.nodes, state.hideAdapters, state.edges)) {
      if (selectedNodeIds.has(id)) continue;
      const legIds = state.edges.filter((e) => e.source === id || e.target === id).map((e) => e.id);
      if (legIds.length === 2) cascadeCandidates.set(id, legIds);
    }
    const cascadedAdapterIds = new Set<string>();

    // Un-parent children of deleted rooms
    const deletedRoomIds = new Set(
      state.nodes
        .filter((n) => n.type === "room" && selectedNodeIds.has(n.id))
        .map((n) => n.id),
    );

    // Capture selected waypoint nodes — their indices will be spliced out of the
    // owning edge's manualWaypoints below before reconciliation re-spawns the rest.
    const selectedWaypoints = state.nodes.filter(
      (n) => n.type === "waypoint" && n.selected,
    ) as import("./types").WaypointNode[];

    // Build a map for absolute position resolution (needed for multi-level nesting)
    const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
    function computeAbsolutePos(nId: string): { x: number; y: number } {
      const n = nodeMap.get(nId);
      if (!n) return { x: 0, y: 0 };
      if (!n.parentId) return n.position;
      const p = computeAbsolutePos(n.parentId);
      return { x: n.position.x + p.x, y: n.position.y + p.y };
    }

    // One deletion pass: drop selected edges and every edge on a deleted device, then
    // heal stub pairs. Repeated until no hidden inline adapter has lost a leg — each
    // cascaded adapter can strand a stub pair or the next hidden adapter in a chain.
    const deletionPass = () => {
      // Also remove edges connected to deleted nodes (excluding waypoint nodes —
      // a waypoint's source/target relationship doesn't exist; they're floating).
      const deletedConnectingNodes = new Set(
        [...selectedNodeIds].filter((id) => {
          const n = nodeMap.get(id);
          return n && n.type !== "waypoint";
        }),
      );
      const survivingEdges = state.edges.filter(
        (e) =>
          !selectedEdgeIds.has(e.id) &&
          !deletedConnectingNodes.has(e.source) &&
          !deletedConnectingNodes.has(e.target),
      );

      // Splice manualWaypoints entries for each selected waypoint node so their
      // indices vanish from the canonical store. Waypoints belonging to deleted
      // edges are dropped wholesale by reconcileWaypointNodes below.
      const edgesAfterSplice = spliceWaypointsForRemovedNodes(survivingEdges, selectedWaypoints);

      const remainingNodes = state.nodes
        .filter((n) => !n.selected && !cascadedAdapterIds.has(n.id))
        .map((n) => {
          if (n.parentId && deletedRoomIds.has(n.parentId)) {
            // Convert to absolute position — walk the full parent chain
            return {
              ...n,
              parentId: undefined,
              extent: undefined,
              position: computeAbsolutePos(n.id),
            };
          }
          return n;
        });

      // Deleting ONE leg of a stubbed connection (or one of its two tags) leaves the other
      // half behind rendering "?" — drop the whole link instead (#318). This runs before
      // every other reconciler below so they all see the final node/edge lists; run last it
      // would leave path handles, bundle membership and hops behind for the cascaded leg.
      return reconcileStubPairs(remainingNodes, edgesAfterSplice);
    };

    let stubHealed = deletionPass();
    for (;;) {
      const kept = new Set(stubHealed.edges.map((e) => e.id));
      let grew = false;
      for (const [id, legIds] of cascadeCandidates) {
        if (cascadedAdapterIds.has(id) || legIds.every((l) => kept.has(l))) continue;
        cascadedAdapterIds.add(id);
        selectedNodeIds.add(id);
        grew = true;
      }
      if (!grew) break;
      stubHealed = deletionPass();
    }

    // Cascade-remove text stubs (#196) whose anchor device was deleted — they carry no
    // edge, so the edge-based orphan pruning above never touches them.
    const survivingNodeIds = new Set(stubHealed.nodes.map((n) => n.id));
    const remainingNodesPruned = stubHealed.nodes.filter(
      (n) => n.type !== "text-stub" || survivingNodeIds.has((n.data as import("./types").TextStubData).anchorNodeId),
    );

    // Cascade-remove rack placements for deleted devices; clear room links for deleted rooms
    const pages = state.pages.length > 0 && selectedNodeIds.size > 0
      ? state.pages.map((page): SchematicPage => {
          if (page.type !== "rack-elevation") return page;
          return {
            ...page,
            placements: page.placements.filter((p) => !selectedNodeIds.has(p.deviceNodeId)),
            racks: page.racks.map((r) =>
              r.linkedRoomId && deletedRoomIds.has(r.linkedRoomId)
                ? { ...r, linkedRoomId: undefined }
                : r
            ),
          };
        })
      : state.pages;

    // Notify user if rack placements were removed
    if (pages !== state.pages) {
      const elevPages = (ps: SchematicPage[]) => ps.filter((p): p is RackElevationPage => p.type === "rack-elevation");
      const removedCount = elevPages(state.pages).reduce((sum, p) => sum + p.placements.length, 0) -
        elevPages(pages).reduce((sum, p) => sum + p.placements.length, 0);
      if (removedCount > 0) {
        get().addToast(`Removed ${removedCount} rack placement${removedCount > 1 ? "s" : ""} for deleted device${selectedNodeIds.size > 1 ? "s" : ""}`, "info");
      }
    }

    // After deleting nodes/edges, waypoint node ids may be stale (indices shifted
    // or owning edges removed). Reconcile against the new canonical edges.
    const reconciledNodes = reconcileWaypointNodes(remainingNodesPruned, stubHealed.edges);

    // Purge any pairwise distances referencing a deleted room (#146).
    let nextDistances = state.roomDistances;
    if (state.roomDistances && deletedRoomIds.size > 0) {
      const filtered: Record<string, number> = {};
      for (const [key, value] of Object.entries(state.roomDistances)) {
        const [a, b] = key.split("|");
        if (!deletedRoomIds.has(a) && !deletedRoomIds.has(b)) {
          filtered[key] = value;
        }
      }
      nextDistances = Object.keys(filtered).length > 0 ? filtered : undefined;
    }

    // Deleting members may drop a bundle below 2 — GC dangling membership + empty bundles.
    const gc = gcBundles(stubHealed.edges, state.bundles, bundleLeaver(state.nodes, state.autoRoute));
    // Drop junction anchors orphaned by a dissolved bundle (and re-heal a live bundle whose
    // anchor was itself in the deleted selection).
    const bundles = spliceTrunkHandles(gc.bundles, selectedWaypoints);
    const healedNodes = reconcileBundleNodes(reconcileWaypointNodes(reconciledNodes, gc.edges), gc.edges, bundles);
    // Deleting a patch panel orphans any hops routed through it — strip them so
    // schedules and the patch view never chase a dead node id.
    const edgesAfterHopStrip = stripDeadHops(gc.edges, selectedNodeIds);

    set({
      nodes: renumberNodes(healedNodes),
      edges: edgesAfterHopStrip,
      bundles,
      pages,
      ...(nextDistances !== state.roomDistances ? { roomDistances: nextDistances } : {}),
    });
    get().saveToLocalStorage();
    return {
      removedStubLinks: stubHealed.removedLinks,
      ...(cascadedAdapterIds.size > 0 ? { removedHiddenAdapters: cascadedAdapterIds.size } : {}),
    };
  },

  deleteNode: (nodeId: string) => {
    // Select only this node, deselect everything else, then removeSelected
    set({
      nodes: get().nodes.map((n) => ({ ...n, selected: n.id === nodeId })),
      edges: get().edges.map((e) => ({ ...e, selected: false })),
    });
    get().removeSelected();
  },

  moveDevice: (nodeId, position) => {
    const state = get();
    if (!state.nodes.some((n) => n.id === nodeId)) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });
    // #182: keep the moved device's tags glued to it — the same helper both drag-stop
    // paths call, so an MCP move_device behaves like a drag (#346).
    const settled = settleTagsAfterMove(state.nodes, state.edges, new Set([nodeId])) ?? state.nodes;
    set({
      nodes: settled.map((n) => (n.id === nodeId ? { ...n, position } : n)),
    });
    get().saveToLocalStorage();
  },

  deleteConnection: (connectionId: string) => {
    const state = get();
    if (!state.edges.some((e) => e.id === connectionId)) return { removedStubLinks: 0 };
    // Select only this edge, deselect everything else, then removeSelected — the same
    // path the UI uses, so undo, bundle GC, junction + waypoint reconciliation all run.
    set({
      nodes: state.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
      edges: state.edges.map((e) => ({ ...e, selected: e.id === connectionId })),
    });
    return get().removeSelected();
  },

  reconnectConnectionEnd: (oldEdge: Edge, newConnection: Connection) => {
    const state = get();
    // reconnectEdge is a no-op for an edge that is already gone — bail before the
    // snapshot rather than leave a dead undo step behind.
    // The same goes for an end put back where it was.
    if (!state.edges.some((e) => e.id === oldEdge.id) || sameEnds(oldEdge, newConnection)) return "none";
    // A stub tag is not a port: dropping the TAG end on one would leave the tag with no
    // leg and render "?" at both ends of the link (#318). The device end of a stub leg
    // is a true end and re-routes like any other — the pair keeps its linkedConnectionId,
    // so both tags stay whole and re-derive their text from the new endpoint.
    if (dragsStubTag(state.nodes, oldEdge, newConnection)) return "stub-label-end";
    const tagId = stubTagEndOf(oldEdge, state.nodes);
    pushUndo({ nodes: state.nodes, edges: state.edges });
    // Keep the existing connection id (shouldReplaceId: false). Cable IDs, path handles
    // and patch hops are all keyed by it, and React Flow's default regenerates the id
    // from the new endpoints, silently orphaning every one of them.
    const updated = reconnectEdge(oldEdge, newConnection, state.edges, { shouldReplaceId: false });
    // A stub tag exists to sit beside its port, so moving the leg's device end takes the
    // tag along — clearing `placed` re-runs the same one-shot auto-place a device move
    // uses (#182), which re-anchors the box and its l/r handle to the new port. A tag the
    // user has dragged into place keeps that position, as it does on a device move.
    let nodes = state.nodes;
    if (tagId) {
      nodes = state.nodes.map((n) => {
        if (n.id !== tagId || n.type !== "stub-label") return n;
        const d = n.data as import("./types").StubLabelData;
        return d.userMoved || d.placed !== true ? n : { ...n, data: { ...d, placed: false } };
      });
    }
    set({ edges: updated as ConnectionEdge[], ...(nodes === state.nodes ? {} : { nodes }) });
    get().saveToLocalStorage();
    warnNewExclusiveConflicts(state.edges);
    return "reconnected";
  },

  disconnectConnectionEnd: (edgeId: string, draggedEndNodeId: string | null) => {
    const state = get();
    const edge = state.edges.find((e) => e.id === edgeId);
    if (!edge) return "none";
    // Releasing a stub TAG over empty space is always a fumble — the tag's handles are
    // not connectable, so that drag could never have landed anywhere (#318).
    const tagId = stubTagEndOf(edge, state.nodes);
    if (tagId && draggedEndNodeId === tagId) return "stub-label-end";
    // Everything else disconnects: the same path Delete takes, so a stub leg drops its
    // partner leg and both tags via reconcileStubPairs, and waypoint / bundle / junction
    // reconciliation all run. removeSelected pushes the single undo step — but only after
    // deleteConnection has rewritten every selection flag to isolate this edge, so hand it
    // the pre-drag state to snapshot instead; otherwise one Ctrl+Z brings the connection
    // back selected, with the user's own selection gone, primed for the next Delete.
    get().setPendingUndoSnapshot();
    get().deleteConnection(edgeId);
    return "deleted";
  },

  deleteNodeAndChildren: (nodeId: string) => {
    // Collect all descendants recursively (handles nested subrooms)
    const nodes = get().nodes;
    const toDelete = new Set<string>([nodeId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const n of nodes) {
        if (!toDelete.has(n.id) && n.parentId && toDelete.has(n.parentId)) {
          toDelete.add(n.id);
          changed = true;
        }
      }
    }
    set({
      nodes: nodes.map((n) => ({ ...n, selected: toDelete.has(n.id) })),
      edges: get().edges.map((e) => ({ ...e, selected: false })),
    });
    get().removeSelected();
  },

  copySelected: () => {
    const state = get();
    // Waypoint nodes are derived from edge.data.manualWaypoints, and bundle-junction
    // anchors are healed from bundle membership. Excluding both here keeps the clipboard
    // small and lets paste re-spawn them fresh (with re-keyed ids / the remapped bundle)
    // via reconcileWaypointNodes / reconcileBundleNodes.
    const isDerived = (n: SchematicNode) => n.type === "waypoint" || n.type === "bundle-junction";
    const ids = new Set(state.nodes.filter((n) => n.selected && !isDerived(n)).map((n) => n.id));
    // A text stub copied without its device would paste anchored to the ORIGINAL device,
    // its leader line spanning the whole offset — leave it out, like a connection with one
    // end outside the selection.
    for (const n of state.nodes) {
      if (n.type === "text-stub" && ids.has(n.id) && !ids.has((n.data as import("./types").TextStubData).anchorNodeId)) {
        ids.delete(n.id);
      }
    }
    if (ids.size === 0) return;

    // A room whose contents are all being copied comes along with them (#395). Select All
    // never selects rooms, so without this a full-schematic paste had no rooms and its
    // devices had nowhere to belong. Nested rooms bubble up: once a sub-room is in, its
    // parent may now have every child in too. The selection itself is untouched, so
    // Delete after Ctrl+A still leaves the rooms.
    //
    // Only when the selection spans more than one room, though. A selection confined to one
    // room — all of its devices, or the single device it holds — is the ordinary "make more
    // of these" gesture: those copies paste as devices and land back in that room (or
    // wherever they fall) by the enclosing-room rule, instead of spawning a duplicate room.
    // Confinement is by top-level room, so a sub-room's devices inside one building stay
    // a within-room duplicate too. An explicitly selected room is always copied.
    const byId = new Map(state.nodes.map((n) => [n.id, n]));
    const topRoomOf = (n: SchematicNode): string | null => {
      let top: string | null = n.type === "room" ? n.id : null;
      const seen = new Set<string>([n.id]);
      let pid = n.parentId;
      while (pid && !seen.has(pid)) {
        seen.add(pid);
        const p = byId.get(pid);
        if (!p) break;
        if (p.type === "room") top = p.id;
        pid = p.parentId;
      }
      return top;
    };
    const topRooms = new Set<string | null>();
    for (const id of ids) topRooms.add(topRoomOf(byId.get(id)!));
    const confinedToOneRoom = topRooms.size === 1 && !topRooms.has(null);
    const childrenOf = new Map<string, SchematicNode[]>();
    for (const n of state.nodes) {
      if (!n.parentId || isDerived(n)) continue;
      const list = childrenOf.get(n.parentId) ?? [];
      list.push(n);
      childrenOf.set(n.parentId, list);
    }
    for (let changed = !confinedToOneRoom; changed; ) {
      changed = false;
      for (const n of state.nodes) {
        if (n.type !== "room" || ids.has(n.id)) continue;
        const kids = childrenOf.get(n.id);
        if (kids?.length && kids.every((k) => ids.has(k.id))) {
          ids.add(n.id);
          changed = true;
        }
      }
    }
    // Store order: React Flow needs parents before children, and paste preserves it.
    const selectedNodes = state.nodes.filter((n) => ids.has(n.id));

    const connectedEdges = state.edges.filter(
      (e) => ids.has(e.source) && ids.has(e.target),
    );

    // Compute bounding box height of selection, in ABSOLUTE canvas coordinates — a device
    // inside a room stores a room-relative position, so mixing the two (Select All spans
    // devices in several rooms plus loose ones) under-measured the selection and the paste
    // landed on top of the originals, its wiring tangled into theirs (#395).
    const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of selectedNodes) {
      const h = n.measured?.height ?? (n.style?.height as number | undefined) ?? (n.type === "device" ? estimateDeviceHeight(n) : 48);
      const y = getAbsolutePosition(n.id, nodeMap).y;
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y + h);
    }

    // A node whose parent is copied too keeps its room-relative position and parentId.
    // Every other node is stored at its ABSOLUTE position with no parent: the paste must
    // never land under a room that isn't itself pasted (it would sit outside that room's
    // box yet still move with it), and paste re-picks membership from where it lands.
    const clipNodes = selectedNodes.map((n) => {
      const c = structuredClone(n);
      if (c.parentId && !ids.has(c.parentId)) {
        c.position = { ...getAbsolutePosition(n.id, nodeMap) };
        delete c.parentId;
        delete c.extent;
      }
      return c;
    });

    // Bundle meta rides in the clipboard, so a later paste still has the label and trunk
    // even if the original bundle was ungrouped meanwhile, and each paste's trunk can be
    // advanced like the waypoints are.
    const clipBundles: Record<string, BundleMeta> = {};
    for (const e of connectedEdges) {
      const b = e.data?.bundleId;
      if (b && state.bundles[b] && !clipBundles[b]) clipBundles[b] = structuredClone(state.bundles[b]);
    }

    clipboard = {
      nodes: clipNodes,
      edges: connectedEdges.map((e) => structuredClone(e)),
      bundles: clipBundles,
      boundsHeight: maxY - minY,
    };
  },

  pasteClipboard: () => {
    if (!clipboard || clipboard.nodes.length === 0) return;
    const state = get();

    // Build old ID → new ID mapping for nodes and ports
    const nodeIdMap = new Map<string, string>();
    // Stubbed connections are identified by a shared linkedConnectionId across
    // their stub-leg edges and stub-label nodes. Re-key it per pasted connection
    // so the copy is independent of the original — otherwise collapsing one stub
    // would delete both, and labels would resolve through the wrong partner.
    const linkIdMap = new Map<string, string>();
    const remapLink = (oldLink: string): string => {
      let v = linkIdMap.get(oldLink);
      if (!v) {
        v = newLinkedConnectionId();
        linkIdMap.set(oldLink, v);
      }
      return v;
    };
    // Bundles are likewise re-keyed per paste so the copy is an independent bundle.
    const bundleIdMap = new Map<string, string>();
    const remapBundle = (oldId: string): string => {
      let v = bundleIdMap.get(oldId);
      if (!v) {
        v = newBundleId();
        bundleIdMap.set(oldId, v);
      }
      return v;
    };

    const yOffset = clipboard.boundsHeight + PASTE_GAP;
    const shiftPoint = (p: { x: number; y: number }) => ({ x: p.x, y: p.y + yOffset });
    // A node whose parent (room) is in the clipboard too rides along inside the pasted
    // parent: it is reparented and keeps its relative position, because the parent already
    // carries the offset. Everything else was stored at its absolute position with no
    // parent (copySelected), moves by the offset, and gets its room picked from where it
    // lands below.
    const clipIds = new Set(clipboard.nodes.map((n) => n.id));
    const ridesParent = (n: SchematicNode) => !!n.parentId && clipIds.has(n.parentId);

    // Pass 1: new ids for every node, and fresh port ids per device. Port ids are only
    // unique WITHIN a device, so each device gets its own old → new map, and a connection's
    // handle is resolved against the map of the device it actually ends on.
    const portMaps = new Map<string, Map<string, string>>();
    const clonedPorts = new Map<string, Port[]>();
    for (const n of clipboard.nodes) {
      nodeIdMap.set(n.id, n.type === "room" ? nextRoomId() : nextNodeId());
      if (n.type === "device") {
        const oldPorts = (n.data as DeviceData).ports;
        const newPorts = clonePorts(oldPorts);
        portMaps.set(n.id, new Map(oldPorts.map((p, i) => [p.id, newPorts[i].id])));
        clonedPorts.set(n.id, newPorts);
      }
    }
    const remapPortId = (oldNodeId: string, portId: string): string =>
      portMaps.get(oldNodeId)?.get(portId) ?? portId;
    // A handle is the bare port id, or — on bidirectional and passthrough ports — the port
    // id plus a face suffix ("-in"/"-out"/"-rear"/"-front"). Match exactly first (plenty of
    // real port ids end in those tokens, #355), then remap the stripped port id and put the
    // face suffix back. Without the second step every pasted connection on a switch port or
    // a patch panel kept the ORIGINAL device's handle id — one the pasted device doesn't
    // have — so the copy's wiring never resolved onto the copy (#395).
    const remapHandle = (oldNodeId: string, handle: string | null | undefined) => {
      if (!handle) return handle;
      const map = portMaps.get(oldNodeId);
      if (!map) return handle;
      const exact = map.get(handle);
      if (exact) return exact;
      const base = strippedHandleId(handle);
      const mapped = base === undefined ? undefined : map.get(base);
      return mapped ? mapped + handle.slice(base!.length) : handle;
    };

    // Pass 2: build the pasted nodes.
    const pastedNodes: SchematicNode[] = clipboard.nodes.map((n) => {
      const newId = nodeIdMap.get(n.id)!;
      const placement = ridesParent(n)
        ? { position: { ...n.position }, parentId: nodeIdMap.get(n.parentId!)! }
        : { position: shiftPoint(n.position) };
      if (n.type === "device") {
        const deviceData = n.data as DeviceData;
        const portMap = portMaps.get(n.id)!;
        const newPorts = clonedPorts.get(n.id)!;
        const remappedHidden = deviceData.hiddenPorts?.length
          ? deviceData.hiddenPorts
              .map((id) => portMap.get(id) ?? id)
              .filter((id) => newPorts.some((p) => p.id === id))
          : undefined;
        return {
          ...n,
          id: newId,
          ...placement,
          selected: true,
          data: {
            ...deviceData,
            ports: newPorts,
            hiddenPorts: remappedHidden && remappedHidden.length > 0 ? remappedHidden : undefined,
            // Expansion-card bookkeeping lists the ports each card owns; on the copy they
            // must be the copy's own ports, or a card swap/remove on it misses them.
            ...(deviceData.slots
              ? { slots: deviceData.slots.map((s) => ({ ...s, portIds: s.portIds.map((id) => portMap.get(id) ?? id) })) }
              : {}),
          },
        } as DeviceNode;
      }
      if (n.type === "stub-label") {
        const sd = n.data as import("./types").StubLabelData;
        return {
          ...n,
          id: newId,
          ...placement,
          selected: true,
          data: { ...sd, linkedConnectionId: remapLink(sd.linkedConnectionId) },
        };
      }
      if (n.type === "room") {
        // The copy is a new room: it keeps the source's look and lock state, but not its
        // link to an equipment rack — that rack belongs to the original room.
        const { linkedRackPageId: _omitPage, linkedRackId: _omitRack, ...rd } = n.data as import("./types").RoomData;
        return { ...n, id: newId, ...placement, selected: !rd.locked, data: rd } as SchematicNode;
      }
      if (n.type === "text-stub") {
        const td = n.data as import("./types").TextStubData;
        // A text stub copied together with its device annotates the pasted device's port.
        const data = nodeIdMap.has(td.anchorNodeId)
          ? { ...td, anchorNodeId: nodeIdMap.get(td.anchorNodeId)!, anchorPortId: remapPortId(td.anchorNodeId, td.anchorPortId) }
          : td;
        return { ...n, id: newId, ...placement, selected: true, data } as SchematicNode;
      }
      return {
        ...n,
        id: newId,
        ...placement,
        selected: true,
      } as SchematicNode;
    });

    const existingEdges = ensureUniqueEdgeIds(state.edges);
    const pastedEdges: ConnectionEdge[] = [];
    for (const e of clipboard.edges) {
      let data = e.data;
      if (data?.linkedConnectionId) data = { ...data, linkedConnectionId: remapLink(data.linkedConnectionId) };
      if (data?.bundleId) data = { ...data, bundleId: remapBundle(data.bundleId) };
      // Manual waypoints are absolute canvas points: they move with the pasted devices, or
      // the copy's wiring is routed back up through the original's bends.
      if (data?.manualWaypoints?.length) data = { ...data, manualWaypoints: data.manualWaypoints.map(shiftPoint) };
      // A pasted connection is a NEW physical cable — it must get its own cable ID,
      // not inherit the original's (IDs are permanent and label-printable).
      if (data?.cableId) {
        const { cableId: _omitCableId, ...rest } = data;
        data = rest;
      }
      // Patch assignments are per-physical-port — a pasted duplicate would double-book
      // the same panel ports. The copy starts unpatched.
      if (data?.patchHops || data?.patchSegments) {
        const { patchHops: _omitHops, patchSegments: _omitSegs, ...rest } = data;
        data = rest;
      }
      pastedEdges.push({
        ...e,
        id: nextEdgeId([...existingEdges, ...pastedEdges]),
        source: nodeIdMap.get(e.source) ?? e.source,
        target: nodeIdMap.get(e.target) ?? e.target,
        sourceHandle: remapHandle(e.source, e.sourceHandle),
        targetHandle: remapHandle(e.target, e.targetHandle),
        data,
      });
    }

    // A stubbed connection copied with only one of its devices arrives as one leg plus its
    // tags — a half-link that renders "?". Drop it, the same way a plain connection with one
    // end outside the selection isn't copied. Only the pasted set is checked: its links are
    // re-keyed, so nothing pasted can complete (or break) an original's.
    const { nodes: newNodes, edges: newEdges } = reconcileStubPairs(pastedNodes, pastedEdges);
    // Nothing survived (e.g. only the tags of a stubbed connection were copied): no paste,
    // and no empty undo step.
    if (newNodes.length === 0) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });

    // Deselect existing nodes/edges, add pasted ones as selected
    let mergedNodes = [
      ...state.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
      ...newNodes,
    ];
    // Room membership for every pasted node that didn't ride a pasted parent: the same
    // geometric rule as a drag-stop reparent (smallest room containing its centre), so it
    // lands in whatever room it is actually inside — a pasted one, an existing one — or none.
    {
      const mergedMap = new Map(mergedNodes.map((n) => [n.id, n]));
      const updates = new Map<string, { parentId: string; position: { x: number; y: number } }>();
      for (const n of newNodes) {
        if (n.parentId) continue;
        const c = nodeCenterFromAbsolute(n, n.position);
        const room = findBestEnclosingRoom(n.id, n.type === "room", c.x, c.y, mergedNodes, mergedMap);
        if (!room) continue;
        const roomAbs = getAbsolutePosition(room.id, mergedMap);
        updates.set(n.id, { parentId: room.id, position: { x: n.position.x - roomAbs.x, y: n.position.y - roomAbs.y } });
      }
      if (updates.size > 0) {
        mergedNodes = sortNodesParentFirst(mergedNodes.map((n) => {
          const u = updates.get(n.id);
          return u ? ({ ...n, ...u } as SchematicNode) : n;
        }));
      }
    }
    const mergedEdges = [
      ...existingEdges.map((e) => (e.selected ? { ...e, selected: false } : e)),
      ...newEdges,
    ];
    // Clone BundleMeta for each remapped bundle, then GC any pasted bundle that ended up
    // with <2 members (e.g. only some members were copied) — dropping both the empty
    // bundle and the now-dangling bundleId on its lone pasted edge. A dragged trunk
    // override is absolute too, so it moves with the copy like the waypoints do.
    let finalEdges = mergedEdges;
    let finalBundles = state.bundles;
    if (bundleIdMap.size > 0) {
      const cloned: Record<string, BundleMeta> = { ...state.bundles };
      // Cloned from the clipboard's snapshot, not the live bundle: the label survives the
      // original being ungrouped, and the trunk is the one advanced for THIS paste.
      for (const [oldId, newId] of bundleIdMap) {
        const meta = clipboard.bundles[oldId];
        cloned[newId] = {
          ...(meta ? mapTrunk(meta, shiftPoint) : {}),
          id: newId,
        };
      }
      const gc = gcBundles(mergedEdges, cloned, bundleLeaver(mergedNodes, state.autoRoute));
      finalEdges = gc.edges;
      finalBundles = gc.bundles;
    }
    // Pasted edges may carry manualWaypoints; spawn fresh waypoint nodes for them. Pasted
    // bundles (remapped ids) get fresh break-in/out anchors via reconcileBundleNodes.
    set({
      nodes: renumberNodes(reconcileBundleNodes(reconcileWaypointNodes(mergedNodes, finalEdges), finalEdges, finalBundles)),
      edges: finalEdges,
      ...(finalBundles !== state.bundles ? { bundles: finalBundles } : {}),
    });

    // Update clipboard positions so repeated paste keeps offsetting — by the same rule as
    // above: a node riding a copied parent stays put relative to it.
    clipboard = {
      nodes: clipboard.nodes.map((n) => (ridesParent(n) ? n : { ...n, position: shiftPoint(n.position) })),
      edges: clipboard.edges.map((e) =>
        e.data?.manualWaypoints?.length
          ? { ...e, data: { ...e.data, manualWaypoints: e.data.manualWaypoints.map(shiftPoint) } }
          : e,
      ),
      bundles: Object.fromEntries(
        Object.entries(clipboard.bundles).map(([id, b]) => [
          id,
          mapTrunk(b, shiftPoint),
        ]),
      ),
      boundsHeight: clipboard.boundsHeight,
    };

    get().saveToLocalStorage();
  },

  alignSelectedNodes: (op) => {
    const state = get();
    const selected = state.nodes.filter((n) => n.selected);

    // Convert to absolute coordinates so alignment works across rooms.
    // Walk the full parent chain — nodes may live inside a rack inside a room.
    const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
    const parentOffsets = new Map<string, { dx: number; dy: number }>();
    const absSelected = selected.map((n) => {
      let dx = 0;
      let dy = 0;
      let pid: string | undefined = n.parentId;
      while (pid) {
        const parent = nodeMap.get(pid);
        if (!parent) break;
        dx += parent.position.x;
        dy += parent.position.y;
        pid = parent.parentId;
      }
      parentOffsets.set(n.id, { dx, dy });
      if (dx === 0 && dy === 0) return n;
      return { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } };
    });

    const raw = computeAlignment(absSelected, op);
    if (raw.size === 0) return;
    const resolved = resolveAlignmentOverlaps(absSelected, raw, op);
    if (resolved.size === 0) return;

    // Convert back to parent-relative coordinates
    const updates = new Map<string, { x: number; y: number }>();
    for (const [id, pos] of resolved) {
      const off = parentOffsets.get(id)!;
      updates.set(id, { x: pos.x - off.dx, y: pos.y - off.dy });
    }

    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      nodes: state.nodes.map((n) => {
        const pos = updates.get(n.id);
        return pos ? { ...n, position: pos } : n;
      }),
    });
    get().saveToLocalStorage();
  },

  isValidConnection: (connection) => {
    const state = get();
    return gestureRefusal(state.nodes, state.edges, connection) === null;
  },

  explainConnectionRefusal: (connection) => {
    const state = get();
    return gestureRefusal(state.nodes, state.edges, connection);
  },

  opensJackAdapterFlow: (connection) => {
    const state = get();
    return jackAdapterFlowPorts(state.nodes, state.edges, connection) !== null;
  },

  connectOrExplain: (connection, opts) => {
    const before = get();
    const moving = opts?.rerouting ? before.edges.find((e) => e.id === _reconnectingEdgeId) : undefined;
    if (moving && dragsStubTag(before.nodes, moving, connection)) {
      before.addToast(STUB_TAG_END_MSG, "info");
      return;
    }
    const refusal = before.explainConnectionRefusal(connection);
    if (before.needsSelfConnectionConfirm(connection)) {
      if (!opts?.rerouting || !refusal) {
        set({ pendingSelfConnection: { connection } });
        return;
      }
      // A re-route that would loop back and need an adapter too is only explained, and the
      // cable stays where it was.
    } else {
      before.onConnect(connection);
    }
    if (!refusal) return;
    // onConnect still acts on some refusals: a signal mismatch auto-inserts an adapter
    // or opens the adapter dialog. Only a drop that changed nothing needs explaining.
    const after = get();
    const dialogOpened = !!after.pendingIncompatibleConnection &&
      after.pendingIncompatibleConnection !== before.pendingIncompatibleConnection;
    if (dialogOpened || after.edges !== before.edges) return;
    // A jack that won't mate takes the adapter flow only for a new connection, so the
    // re-route toast says how to get one rather than promising it.
    const message = opts?.rerouting
      ? `Can't re-route to that port. ${refusal.message}${refusal.code === "connector" || (connection.source === connection.target && refusal.code === "signal") ? " That needs an adapter: draw a new connection to that port instead." : ""}`
      : refusal.message;
    after.addToast(message, "error");
  },

  connectToFirstPort: (nodeId, connections) => {
    const state = get();
    const fits = connections.find((c) => state.isValidConnection(c));
    if (fits) {
      state.connectOrExplain(fits);
      return;
    }
    for (const c of connections) {
      state.onConnect(c);
      // One click, one connection: an auto-inserted adapter ends the search just as an
      // open dialog does, or a multi-connect source would go on to the next port (#467).
      if (get().pendingIncompatibleConnection || get().edges !== state.edges) return;
    }
    // Nothing on the device took it and no adapter was offered: say so rather than
    // let the click end in silence (#439).
    const label = (get().nodes.find((n) => n.id === nodeId)?.data as DeviceData | undefined)?.label;
    get().addToast(`No free port on ${label ?? "that device"} accepts this connection.`, "error");
  },

  needsSelfConnectionConfirm: (connection) => {
    const state = get();
    return isUnconfirmedSelfLoop(state.nodes, state.edges, connection, _reconnectingEdgeId);
  },

  reconnectOrConfirm: (oldEdge, connection) => {
    const state = get();
    // Moving one end of a connection that already loops back to its own device keeps it
    // a loop the user has accepted, so only a re-route that creates one asks.
    if (
      oldEdge.source !== oldEdge.target && !dragsStubTag(state.nodes, oldEdge, connection) &&
      isUnconfirmedSelfLoop(state.nodes, state.edges, connection, oldEdge.id)
    ) {
      set({ pendingSelfConnection: { connection, reconnectEdge: oldEdge } });
      return "pending";
    }
    return state.reconnectConnectionEnd(oldEdge, connection);
  },

  confirmSelfConnection: () => {
    const pending = get().pendingSelfConnection;
    if (!pending) return;
    set({ pendingSelfConnection: null });
    // Straight to onConnect / reconnectConnectionEnd: each takes its own undo snapshot,
    // and a connector mismatch on the loop still opens the adapter flow after this one.
    if (pending.reconnectEdge) get().reconnectConnectionEnd(pending.reconnectEdge, pending.connection);
    else get().onConnect(pending.connection);
  },

  dismissSelfConnection: () => {
    set({ pendingSelfConnection: null });
  },

  updateDeviceLabel: (nodeId, label) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      nodes: renumberNodes(state.nodes.map((n) => {
        if (n.id !== nodeId || n.type !== "device") return n;
        return { ...n, data: { ...n.data, label, baseLabel: undefined } } as DeviceNode;
      })),
    });
    get().saveToLocalStorage();
  },

  batchUpdateDeviceLabels: (changes) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const changeMap = new Map(changes.map((c) => [c.nodeId, c.label]));
    set({
      nodes: renumberNodes(state.nodes.map((n) => {
        if (n.type !== "device") return n;
        const label = changeMap.get(n.id);
        if (label === undefined) return n;
        return { ...n, data: { ...n.data, label, baseLabel: undefined } } as DeviceNode;
      })),
    });
    get().saveToLocalStorage();
  },

  updateDeviceShortName: (nodeId, shortName) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const trimmed = shortName.trim();
    set({
      nodes: state.nodes.map((n) => {
        if (n.id !== nodeId || n.type !== "device") return n;
        const next = { ...n.data } as DeviceData;
        if (trimmed) next.shortName = trimmed;
        else delete next.shortName;
        return { ...n, data: next } as DeviceNode;
      }),
    });
    get().saveToLocalStorage();
  },

  batchUpdateDeviceShortNames: (changes) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const changeMap = new Map(changes.map((c) => [c.nodeId, c.shortName.trim()]));
    set({
      nodes: state.nodes.map((n) => {
        if (n.type !== "device") return n;
        const v = changeMap.get(n.id);
        if (v === undefined) return n;
        const next = { ...n.data } as DeviceData;
        if (v) next.shortName = v;
        else delete next.shortName;
        return { ...n, data: next } as DeviceNode;
      }),
    });
    get().saveToLocalStorage();
  },

  updateDevice: (nodeId, data) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });

    // Diff old vs new ports to find removed port IDs
    const oldNode = state.nodes.find((n) => n.id === nodeId && n.type === "device");
    const oldPortIds = oldNode
      ? new Set((oldNode.data as DeviceData).ports.map((p) => p.id))
      : new Set<string>();
    const newPortIds = new Set(data.ports.map((p) => p.id));
    const removedPortIds = new Set([...oldPortIds].filter((id) => !newPortIds.has(id)));

    // Remove edges connected to removed ports FIRST so React Flow doesn't
    // reassign them to other handles when the node DOM updates
    if (removedPortIds.size > 0) {
      set({
        edges: state.edges.filter((e) => {
          const srcHandle = e.sourceHandle ?? "";
          const tgtHandle = e.targetHandle ?? "";
          if (e.source === nodeId && removedPortIds.has(srcHandle.replace(/-(in|out|rear|front)$/, ""))) return false;
          if (e.target === nodeId && removedPortIds.has(tgtHandle.replace(/-(in|out|rear|front)$/, ""))) return false;
          return true;
        }),
      });
    }

    // baseLabel means "this device is still auto-named"; a rename clears it so
    // renumberNodes stops owning the label. Only a rename — the editor saves every
    // other field through here too, and dropping baseLabel on those made swapDevice
    // read the device as user-renamed and keep the stale name (#333).
    const renamed = !oldNode || data.label !== (oldNode.data as DeviceData).label;
    const baseLabel = renamed ? undefined : (oldNode.data as DeviceData).baseLabel;

    const nodes = renumberNodes(get().nodes.map((n) => {
      if (n.id !== nodeId || n.type !== "device") return n;
      return { ...n, data: { ...data, baseLabel } } as DeviceNode;
    }));
    set({ nodes, edges: reattachHandles(nodes, get().edges) });

    // Sync directAttach flag on connected edges when port DA changes
    const newPortMap = new Map(data.ports.map((p) => [p.id, p]));
    const currentEdges = get().edges;
    let edgesChanged = false;
    const syncedEdges = currentEdges.map((e) => {
      // Check if this edge connects to the updated device
      let portOnThisDevice: Port | undefined;
      if (e.source === nodeId) {
        const portId = e.sourceHandle?.replace(/-(in|out|rear|front)$/, "") ?? "";
        portOnThisDevice = newPortMap.get(portId);
      } else if (e.target === nodeId) {
        const portId = e.targetHandle?.replace(/-(in|out|rear|front)$/, "") ?? "";
        portOnThisDevice = newPortMap.get(portId);
      }
      if (!portOnThisDevice) return e;

      const shouldBeDA = portOnThisDevice.directAttach ?? false;
      const currentlyDA = e.data?.directAttach ?? false;
      if (shouldBeDA === currentlyDA) return e;

      edgesChanged = true;
      const nextData = {
        ...e.data!,
        directAttach: shouldBeDA || undefined,
      };
      return {
        ...e,
        data: nextData,
        style: {
          ...e.style,
          stroke: resolveEdgeStroke(nextData),
          strokeWidth: shouldBeDA ? 1 : 2,
        },
      };
    });
    if (edgesChanged) {
      set({ edges: syncedEdges });
    }

    // A connector/signal edit can strand existing connections in an invalid state —
    // surface them so the user can disconnect, adapt, or knowingly keep them (#306)
    if (oldNode) {
      const conflicts = findInvalidatedConnections(
        get().nodes,
        get().edges,
        nodeId,
        (oldNode.data as DeviceData).ports,
      );
      if (conflicts.length > 0) {
        set({ pendingPortEditConflicts: conflicts });
      }
    }

    settleFitWidthChanges(state.nodes); // #418: right-side tags/waypoints follow a width change
    get().saveToLocalStorage();
  },

  patchDeviceData: (nodeId, patch) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      nodes: state.nodes.map((n) => {
        if (n.id !== nodeId || n.type !== "device") return n;
        return { ...n, data: { ...n.data, ...patch } } as DeviceNode;
      }),
    });
    settleFitWidthChanges(state.nodes); // #418: right-side tags/waypoints follow a width change
    get().saveToLocalStorage();
  },

  setDevicesFitWidth: (nodeIds, fit) => {
    const state = get();
    const ids = new Set(nodeIds);
    const targets = state.nodes.some((n) =>
      ids.has(n.id) && n.type === "device" && !!(n.data as DeviceData).fitWidth !== fit);
    if (!targets) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      nodes: state.nodes.map((n) => {
        if (!ids.has(n.id) || n.type !== "device") return n;
        const rest = { ...(n.data as DeviceData) };
        delete rest.fitWidth;
        return { ...n, data: fit ? { ...rest, fitWidth: true } : rest } as DeviceNode;
      }),
    });
    // The width change moves each device's right edge; right-side stub tags and the
    // manual waypoints nearest right-side handles move with it, in this undo step.
    settleFitWidthChanges(state.nodes);
    get().saveToLocalStorage();
  },

  convertPortsToPassthrough: (nodeId, inputPortId, outputPortId, newPort) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });

    const removedIds = new Set([inputPortId, outputPortId]);
    const newNodes = state.nodes.map((n) => {
      if (n.id !== nodeId || n.type !== "device") return n;
      const data = n.data as DeviceData;
      const insertAt = data.ports.findIndex((p) => removedIds.has(p.id));
      const newPorts = [
        ...data.ports.slice(0, insertAt).filter((p) => !removedIds.has(p.id)),
        newPort,
        ...data.ports.slice(insertAt).filter((p) => !removedIds.has(p.id)),
      ];
      return { ...n, data: { ...data, ports: newPorts } } as DeviceNode;
    });

    const newPortId = newPort.id;
    const newEdges = state.edges.map((e) => {
      if (e.source === nodeId && (e.sourceHandle === inputPortId || e.sourceHandle === `${inputPortId}-out`)) {
        return { ...e, sourceHandle: `${newPortId}-rear` };
      }
      if (e.target === nodeId && (e.targetHandle === inputPortId || e.targetHandle === `${inputPortId}-in`)) {
        return { ...e, targetHandle: `${newPortId}-rear` };
      }
      if (e.source === nodeId && (e.sourceHandle === outputPortId || e.sourceHandle === `${outputPortId}-out`)) {
        return { ...e, sourceHandle: `${newPortId}-front` };
      }
      if (e.target === nodeId && (e.targetHandle === outputPortId || e.targetHandle === `${outputPortId}-in`)) {
        return { ...e, targetHandle: `${newPortId}-front` };
      }
      return e;
    });

    set({ nodes: newNodes, edges: newEdges });
    settleFitWidthChanges(state.nodes); // #418: right-side tags/waypoints follow a width change
    get().saveToLocalStorage();
  },

  convertAllPairsToPassthrough: (nodeId, conversions) => {
    if (conversions.length === 0) return;
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });

    const inputToNew = new Map<string, string>();
    const outputToNew = new Map<string, string>();
    const newPortById = new Map<string, import("./types").Port>();
    for (const c of conversions) {
      inputToNew.set(c.inputPortId, c.newPort.id);
      outputToNew.set(c.outputPortId, c.newPort.id);
      newPortById.set(c.newPort.id, c.newPort);
    }

    const newNodes = state.nodes.map((n) => {
      if (n.id !== nodeId || n.type !== "device") return n;
      const data = n.data as DeviceData;
      const newPorts: import("./types").Port[] = [];
      for (const p of data.ports) {
        if (inputToNew.has(p.id)) {
          const replacement = newPortById.get(inputToNew.get(p.id)!);
          if (replacement) newPorts.push(replacement);
        } else if (outputToNew.has(p.id)) {
          // skip — its pair's input port already emitted the replacement
        } else {
          newPorts.push(p);
        }
      }
      return { ...n, data: { ...data, ports: newPorts } } as DeviceNode;
    });

    const newEdges = state.edges.map((e) => {
      if (e.source === nodeId && e.sourceHandle) {
        const bare = e.sourceHandle.replace(/-(in|out)$/, "");
        const rearId = inputToNew.get(bare);
        if (rearId) return { ...e, sourceHandle: `${rearId}-rear` };
        const frontId = outputToNew.get(bare);
        if (frontId) return { ...e, sourceHandle: `${frontId}-front` };
      }
      if (e.target === nodeId && e.targetHandle) {
        const bare = e.targetHandle.replace(/-(in|out)$/, "");
        const rearId = inputToNew.get(bare);
        if (rearId) return { ...e, targetHandle: `${rearId}-rear` };
        const frontId = outputToNew.get(bare);
        if (frontId) return { ...e, targetHandle: `${frontId}-front` };
      }
      return e;
    });

    set({ nodes: newNodes, edges: newEdges });
    settleFitWidthChanges(state.nodes); // #418: right-side tags/waypoints follow a width change
    get().saveToLocalStorage();
  },

  syncDeviceFromTemplate: (nodeId) => {
    const state = get();
    const node = state.nodes.find((n) => n.id === nodeId && n.type === "device") as DeviceNode | undefined;
    if (!node?.data.templateId) return null;
    const template = getTemplateById(node.data.templateId, state.customTemplates);
    if (!template || template.version == null) return null;

    const result = syncDeviceWithTemplate(node.data, template, nodeId, state.edges);
    const oldPorts = node.data.ports;

    pushUndo({ nodes: state.nodes, edges: state.edges });
    const nodes = state.nodes.map((n) =>
      n.id === nodeId && n.type === "device"
        ? ({ ...n, data: result.updatedData } as DeviceNode)
        : n,
    );
    set({ nodes, edges: reattachHandles(nodes, state.edges) });

    // Syncing keeps port IDs stable but can change a port's signal type under a live
    // cable, stranding it exactly like a hand edit — so stage the same conflicts
    // updateDevice and propagateTemplateToInstances do (#306). Without this the dialog
    // only appeared when the sync was redone, since redo revalidates (#326).
    const conflicts = findInvalidatedConnections(get().nodes, get().edges, nodeId, oldPorts);
    if (conflicts.length > 0) {
      const existing = get().pendingPortEditConflicts ?? [];
      const seen = new Set(existing.map((c) => c.edgeId));
      const fresh = conflicts.filter((c) => !seen.has(c.edgeId));
      if (fresh.length > 0) set({ pendingPortEditConflicts: [...existing, ...fresh] });
    }

    settleFitWidthChanges(state.nodes); // #418: right-side tags/waypoints follow a width change
    get().saveToLocalStorage();
    return result;
  },

  propagateTemplateToInstances: (sourceTemplateId, newTemplate, excludeNodeId, previousTemplate) => {
    const state = get();
    const targetIds = new Set(
      state.nodes
        .filter(
          (n) =>
            n.type === "device" &&
            (n.data as DeviceData).templateId === sourceTemplateId &&
            n.id !== excludeNodeId,
        )
        .map((n) => n.id),
    );
    if (targetIds.size === 0) return { updated: 0, kept: [] };

    pushUndo({ nodes: state.nodes, edges: state.edges });

    // Reconcile each instance against the new definition. syncDeviceWithTemplate keeps
    // device-side port IDs stable (so live edges stay attached), adds new template ports,
    // preserves per-instance overrides, and only orphans removed ports — never touching the
    // edge list. Re-point templateId/version so a forked built-in now tracks the user copy.
    const oldPortsByNodeId = new Map<string, Port[]>();
    const kept: KeptPorts[] = [];
    const newNodes = state.nodes.map((n) => {
      if (!targetIds.has(n.id) || n.type !== "device") return n;
      const dn = n as DeviceNode;
      oldPortsByNodeId.set(n.id, dn.data.ports);
      const { updatedData, preview } = syncDeviceWithTemplate(dn.data, newTemplate, n.id, state.edges, previousTemplate, true);
      const patchedLabels = preview.portsOrphanedWithPatches.map((p) => p.label);
      if (preview.portsOrphanedWithEdges.length + patchedLabels.length > 0) {
        kept.push({
          deviceLabel: dn.data.label,
          portLabels: preview.portsOrphanedWithEdges.map((p) => p.label),
          ...(patchedLabels.length > 0 ? { patchedLabels } : {}),
        });
      }
      return {
        ...dn,
        data: {
          ...updatedData,
          ...(newTemplate.id ? { templateId: newTemplate.id } : {}),
          ...(newTemplate.version != null ? { templateVersion: newTemplate.version } : {}),
        },
      } as DeviceNode;
    });

    set({ nodes: newNodes, edges: reattachHandles(newNodes, state.edges) });

    // The propagated port changes can strand these instances' connections exactly like a
    // direct edit, so run the same revalidation over every updated instance and fold the
    // failures into the pending list — the editor's updateDevice may already have staged
    // the edited instance's conflicts, and one dialog should cover them all (#306).
    const propagated: PortEditConflict[] = [];
    for (const [id, oldPorts] of oldPortsByNodeId) {
      propagated.push(...findInvalidatedConnections(get().nodes, get().edges, id, oldPorts, state.nodes));
    }
    if (propagated.length > 0) {
      // A cable between two updated instances is found once from each end — dedupe
      // across the merged list so each edge stages a single conflict.
      const existing = get().pendingPortEditConflicts ?? [];
      const seen = new Set(existing.map((c) => c.edgeId));
      const fresh = propagated.filter((c) => {
        if (seen.has(c.edgeId)) return false;
        seen.add(c.edgeId);
        return true;
      });
      if (fresh.length > 0) set({ pendingPortEditConflicts: [...existing, ...fresh] });
    }

    settleFitWidthChanges(state.nodes); // #418: right-side tags/waypoints follow a width change
    get().saveToLocalStorage();
    return { updated: targetIds.size, kept };
  },

  updateDeviceAndInstances: (nodeId, data, sourceTemplateId, newTemplate, previousTemplate) => {
    let result: { updated: number; kept: KeptPorts[] } = { updated: 0, kept: [] };
    const before = get().nodes;
    runAsSingleUndoStep([nodeId], (id) => {
      get().updateDevice(id, data);
      result = get().propagateTemplateToInstances(sourceTemplateId, newTemplate, id, previousTemplate);
    });
    const deviceIn = (nodes: SchematicNode[]) => {
      const byId = new Map(nodes.map((n) => [n.id, n]));
      return (id: string) => byId.get(id)?.data as DeviceData | undefined;
    };
    return { ...result, rackClashes: rackHeightClashes(get().pages, deviceIn(before), deviceIn(get().nodes)) };
  },

  swapDevice: (nodeId, plan) => {
    const state = get();
    const node = state.nodes.find((n) => n.id === nodeId && n.type === "device") as DeviceNode | undefined;
    if (!node) {
      set({ deviceSwapTarget: null });
      return;
    }

    pushUndo({ nodes: state.nodes, edges: state.edges });

    const oldData = node.data;
    const newTemplate = plan.newTemplate;
    const customTemplates = state.customTemplates;

    // 1. Build base ports — clone with fresh IDs and stamp templatePortId.
    const basePorts = clonePorts(newTemplate.ports);
    basePorts.forEach((p, i) => { p.templatePortId = newTemplate.ports[i].id; });
    const baseByTemplateId = new Map<string, Port>();
    newTemplate.ports.forEach((tp, i) => { baseByTemplateId.set(tp.id, basePorts[i]); });

    // 2. Build slots respecting plan.installedCards (only enabled cards installed).
    //    Walk slot defs depth-first; empty/unmatched slots get their template defaults.
    const installedSlots: InstalledSlot[] = [];
    const cardPorts: Port[] = [];
    const cardByRef = new Map<string, Map<string, Port>>(); // slotId → (cardTemplatePortId → clonedPort)

    // A user template's nested-slot overrides (`parent/child` ids) are applied where the walk
    // reaches that path, not walked as extra top-level slots (#422).
    const { topLevel: newTopSlots, overrides: newSlotOverrides } = splitSlotOverrides(newTemplate.slots);
    const walkSlotDefs = (slotDefs: SlotDefinition[], parentPath: string | undefined, parentLabel: string | undefined) => {
      for (const rawSd of slotDefs) {
        const fullId = parentPath ? `${parentPath}/${rawSd.id}` : rawSd.id;
        const sd = parentPath ? applySlotOverride(rawSd, fullId, newSlotOverrides) : rawSd;
        const fullLabel = parentLabel ? `${parentLabel} > ${sd.label}` : sd.label;
        const planned = plan.installedCards.find((c) => c.slotId === fullId && c.enabled);
        const cardTplId = planned ? planned.cardTemplateId : sd.defaultCardId;
        const cardTpl = cardTplId ? getTemplateById(cardTplId, customTemplates) : undefined;

        if (cardTpl) {
          const cloned = cloneCardPorts(cardTpl.ports, fullId, fullLabel);
          cloned.forEach((p, i) => { p.templatePortId = cardTpl.ports[i].id; });
          cardPorts.push(...cloned);
          const refMap = new Map<string, Port>();
          cardTpl.ports.forEach((cp, i) => refMap.set(cp.id, cloned[i]));
          cardByRef.set(fullId, refMap);

          installedSlots.push({
            slotId: fullId,
            label: sd.label,
            slotFamily: sd.slotFamily,
            ...(parentPath ? { parentSlotId: parentPath } : {}),
            ...(sd.hideWhenEmpty ? { hideWhenEmpty: true } : {}),
            cardTemplateId: cardTpl.id,
            cardLabel: cardTpl.label,
            cardManufacturer: cardTpl.manufacturer,
            cardModelNumber: cardTpl.modelNumber,
            cardUnitCost: cardTpl.unitCost,
            portIds: cloned.map((p) => p.id),
          });
          if (cardTpl.slots && cardTpl.slots.length > 0) {
            walkSlotDefs(cardTpl.slots, fullId, fullLabel);
          }
        } else {
          installedSlots.push({
            slotId: fullId,
            label: sd.label,
            slotFamily: sd.slotFamily,
            ...(parentPath ? { parentSlotId: parentPath } : {}),
            ...(sd.hideWhenEmpty ? { hideWhenEmpty: true } : {}),
            portIds: [],
          });
        }
      }
    };
    if (newTopSlots.length > 0) {
      walkSlotDefs(newTopSlots, undefined, undefined);
    }

    // Drop the new template's copies of ports its installed cards just brought (templates
    // saved by older builds kept them as chassis ports — #422); a ref to a dropped copy
    // follows to the card port that replaced it.
    const { kept: keptBasePorts, replacedBy: bakedReplacedBy } = dropBakedCardPorts(basePorts, cardPorts);
    const newPorts: Port[] = [...keptBasePorts, ...cardPorts];

    // 3. Resolve NewPortRef → final Port.
    const resolveRef = (ref: NewPortRef): Port | undefined => {
      if (ref.kind === "base") {
        const base = baseByTemplateId.get(ref.templatePortId);
        return base ? bakedReplacedBy.get(base.id) ?? base : undefined;
      }
      return cardByRef.get(ref.slotId)?.get(ref.cardTemplatePortId);
    };

    // 4. Per-port preservation: carry user customizations (label, flipped, network config,
    //    notes, etc.) from old port onto its remapped new port. mergePort-style.
    const mergedNewPortIds = new Set<string>();
    for (const m of [...plan.mappings, ...plan.patches]) {
      if (!m.newPortRef) continue;
      const target = resolveRef(m.newPortRef);
      if (!target) continue;
      if (mergedNewPortIds.has(target.id)) continue;
      mergedNewPortIds.add(target.id);
      const op = m.oldPort;
      // A patch the user moved from "Port 3" to another jack: that jack isn't number 3.
      const movedOffNumber = "position" in m && m.matchSource === "manual" && printedJackNumber(op.label) !== null;
      if (op.label && !movedOffNumber) target.label = op.label;
      if (op.flipped) target.flipped = op.flipped;
      if (op.notes) target.notes = op.notes;
      if (op.activeConfig) target.activeConfig = { ...op.activeConfig };
      if (op.linkSpeed) target.linkSpeed = op.linkSpeed;
      if (op.gender) target.gender = op.gender;
      if (op.poeDrawW != null) target.poeDrawW = op.poeDrawW;
      if (op.networkConfig && NETWORK_SIGNAL_TYPES.has(target.signalType)) {
        target.networkConfig = { ...op.networkConfig };
      }
    }

    // 5. Build new DeviceData. Take factual fields from template; preserve a small set
    //    of instance-level customizations from the old device.
    const userRenamed = !isAutoNamedDevice(oldData);
    const preservedLabel = userRenamed ? oldData.label : newTemplate.label;
    // The device's own header color survives the swap — a swap changes the model, not the
    // color the user (or the default header color setting) gave this device. Only a device
    // that never had one picks up a color the new template carries, so swapping into a
    // template that was saved with a header color still colors the device (#354).
    const swappedHeaderColor = oldData.headerColor ?? normalizeHeaderColor(newTemplate.headerColor);
    const newData: DeviceData = {
      label: preservedLabel,
      deviceType: newTemplate.deviceType,
      ports: newPorts,
      ...(newTemplate.color ? { color: newTemplate.color } : {}),
      ...(userRenamed ? {} : { baseLabel: newTemplate.label }),
      model: newTemplate.label,
      ...(newTemplate.shortName ? { shortName: newTemplate.shortName } : {}),
      ...(newTemplate.id ? { templateId: newTemplate.id } : {}),
      ...(newTemplate.version ? { templateVersion: newTemplate.version } : {}),
      ...(newTemplate.manufacturer ? { manufacturer: newTemplate.manufacturer } : {}),
      ...(newTemplate.modelNumber ? { modelNumber: newTemplate.modelNumber } : {}),
      ...(newTemplate.referenceUrl ? { referenceUrl: newTemplate.referenceUrl } : {}),
      ...(newTemplate.category ? { category: newTemplate.category } : {}),
      ...(newTemplate.powerDrawW != null ? { powerDrawW: newTemplate.powerDrawW } : {}),
      ...(newTemplate.powerCapacityW != null ? { powerCapacityW: newTemplate.powerCapacityW } : {}),
      ...(newTemplate.voltage ? { voltage: newTemplate.voltage } : {}),
      ...(newTemplate.poeBudgetW != null ? { poeBudgetW: newTemplate.poeBudgetW } : {}),
      ...(newTemplate.poeDrawW != null ? { poeDrawW: newTemplate.poeDrawW } : {}),
      ...(newTemplate.unitCost != null ? { unitCost: newTemplate.unitCost } : {}),
      ...(newTemplate.thermalBtuh != null ? { thermalBtuh: newTemplate.thermalBtuh } : {}),
      ...(newTemplate.searchTerms?.length ? { searchTerms: [...newTemplate.searchTerms] } : {}),
      ...(newTemplate.heightMm != null ? { heightMm: newTemplate.heightMm } : {}),
      ...(newTemplate.widthMm != null ? { widthMm: newTemplate.widthMm } : {}),
      ...(newTemplate.depthMm != null ? { depthMm: newTemplate.depthMm } : {}),
      ...(newTemplate.weightKg != null ? { weightKg: newTemplate.weightKg } : {}),
      ...(newTemplate.rackForm ? { rackForm: newTemplate.rackForm } : {}),
      ...(newTemplate.isVenueProvided ? { isVenueProvided: true } : {}),
      ...(newTemplate.deviceType === "cable-accessory" ? { isCableAccessory: true } : {}),
      ...(installedSlots.length > 0 ? { slots: installedSlots } : {}),
      ...(newTemplate.auxiliaryData?.length
        ? { auxiliaryData: newTemplate.auxiliaryData.map((r) => ({ ...r })) }
        : { auxiliaryData: [{ text: "{{deviceType}}", position: "header" as const }] }),
      // Preserved instance fields:
      ...(oldData.hostname ? { hostname: oldData.hostname } : (newTemplate.hostname ? { hostname: newTemplate.hostname } : {})),
      ...(oldData.useShortName !== undefined ? { useShortName: oldData.useShortName } : {}),
      ...(oldData.wrapLabel !== undefined ? { wrapLabel: oldData.wrapLabel } : {}),
      // Width mode belongs to the instance, not the model: a swap neither opts in nor out (#418).
      ...(oldData.fitWidth ? { fitWidth: true } : {}),
      // Which way signal runs through a panel is how it's installed, not which model it is (#238).
      ...(oldData.patchFlipped && isPatchPoint(newTemplate) ? { patchFlipped: true } : {}),
      // A virtual panel stays virtual: the node itself is still hidden.
      ...(oldData.offCanvas ? { offCanvas: true } : {}),
      ...(swappedHeaderColor ? { headerColor: swappedHeaderColor } : {}),
    };

    // 6. Remap edges. For each mapping with a target, compute the new handle. Otherwise drop.
    const droppedEdgeIds = new Set<string>();
    const linkedIdsToDrop = new Set<string>();
    const edgeHandleUpdates = new Map<string, { sourceHandle?: string; targetHandle?: string }>();
    let remappedCount = 0;

    const markDropped = (edges: ConnectionEdge[]) => {
      for (const e of edges) {
        droppedEdgeIds.add(e.id);
        if (e.data?.linkedConnectionId) linkedIdsToDrop.add(e.data.linkedConnectionId);
      }
    };

    for (const m of plan.mappings) {
      if (!m.newPortRef) {
        markDropped(m.edges);
        continue;
      }
      const target = resolveRef(m.newPortRef);
      if (!target) {
        markDropped(m.edges);
        continue;
      }
      const newSuffix = chooseNewHandleSuffix(m.oldHandleSuffix, target.direction);
      if (newSuffix === null) {
        markDropped(m.edges);
        continue;
      }
      const newHandle = target.id + newSuffix;
      for (const e of m.edges) {
        const upd = edgeHandleUpdates.get(e.id) ?? {};
        if (m.oldEndpoint === "source") upd.sourceHandle = newHandle;
        else upd.targetHandle = newHandle;
        edgeHandleUpdates.set(e.id, upd);
        remappedCount++;
      }
    }

    // 7. Cascade drops to stub-leg partners and stub-label nodes.
    if (linkedIdsToDrop.size > 0) {
      for (const e of state.edges) {
        if (e.data?.linkedConnectionId && linkedIdsToDrop.has(e.data.linkedConnectionId)) {
          droppedEdgeIds.add(e.id);
        }
      }
    }

    // 8. Assemble new edges + node array. Patches made on the Patch Bay follow their jack;
    //    one with no jack to go to leaves the panel, and its connection stays.
    const oldPortIds = new Set(oldData.ports.map((p) => p.id));
    const movedJacks = new Map<string, string>();
    for (const p of plan.patches) {
      const target = p.newPortRef && resolveRef(p.newPortRef);
      if (target) movedJacks.set(p.oldPort.id, target.id);
    }
    let patchesKept = 0;
    let patchesLost = 0;
    const newEdges: ConnectionEdge[] = [];
    for (const e of state.edges) {
      if (droppedEdgeIds.has(e.id)) continue;
      const moved = movePanelHops(e, nodeId, oldPortIds, movedJacks);
      patchesKept += moved.kept;
      patchesLost += moved.lost;
      const upd = edgeHandleUpdates.get(e.id);
      newEdges.push(upd ? { ...moved.edge, ...upd } : moved.edge);
    }

    let newNodes: SchematicNode[] = state.nodes.map((n) => {
      if (n.id !== nodeId) return n;
      return { ...n, data: newData } as DeviceNode;
    });
    if (linkedIdsToDrop.size > 0) {
      newNodes = newNodes.filter((n) => {
        if (n.type !== "stub-label") return true;
        const sd = n.data as import("./types").StubLabelData;
        return !linkedIdsToDrop.has(sd.linkedConnectionId);
      });
    }

    set({
      nodes: renumberNodes(newNodes),
      edges: newEdges,
      deviceSwapTarget: null,
    });

    const droppedCount = [...droppedEdgeIds].filter((id) => state.edges.some((e) => e.id === id)).length;
    const installedCount = plan.installedCards.filter((c) => c.enabled).length;
    const hadPatches = patchesKept + patchesLost > 0;
    const results: string[] = [];
    if (!hadPatches || remappedCount + droppedCount > 0) {
      results.push(`${remappedCount} connection${remappedCount !== 1 ? "s" : ""} remapped` +
        (droppedCount > 0 ? `, ${droppedCount} dropped` : ""));
    }
    if (hadPatches) {
      results.push(`${patchesKept} patch${patchesKept !== 1 ? "es" : ""} kept` +
        (patchesLost > 0 ? `, ${patchesLost} lost` : ""));
    }
    let toast = `Swapped to ${newTemplate.label}: ${results.join("; ")}`;
    if (installedCount > 0) toast += `; ${installedCount} card${installedCount !== 1 ? "s" : ""} installed`;
    get().addToast(toast, "success");
    settleFitWidthChanges(state.nodes); // #418: right-side tags/waypoints follow a width change
    get().saveToLocalStorage();
  },

  swapCard: (nodeId, slotId, cardTemplateId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });

    const nodeIdx = state.nodes.findIndex((n) => n.id === nodeId && n.type === "device");
    if (nodeIdx === -1) return;
    const node = state.nodes[nodeIdx] as DeviceNode;
    const data = node.data;
    const slots = data.slots ?? [];
    const slotIdx = slots.findIndex((s) => s.slotId === slotId);
    if (slotIdx === -1) return;

    const oldSlot = slots[slotIdx];

    // Collect ALL port IDs from this slot and any descendant slots. Match on whole
    // path segments (slotId itself, or slotId + "/..."), not a raw prefix — otherwise
    // a sibling whose id merely starts with this one (e.g. "slot1" vs "slot10", or
    // nested "slot-1/sub" vs "slot-1/sub2") would be wrongly swept in and its card/
    // ports/edges dropped.
    const descendantSlots = slots.filter(
      (s) => s.parentSlotId && (s.parentSlotId === slotId || s.parentSlotId.startsWith(`${slotId}/`)),
    );
    const allOldPortIds = new Set([
      ...oldSlot.portIds,
      ...descendantSlots.flatMap((s) => s.portIds),
    ]);
    const descendantSlotIds = new Set(descendantSlots.map((s) => s.slotId));

    // Remove old card's ports (including descendant ports)
    let newPorts = data.ports.filter((p) => !allOldPortIds.has(p.id));

    // Remove edges connected to old card's ports
    const newEdges = allOldPortIds.size > 0
      ? state.edges.filter((e) => {
          const srcHandle = e.sourceHandle ?? "";
          const tgtHandle = e.targetHandle ?? "";
          if (e.source === nodeId && allOldPortIds.has(srcHandle)) return false;
          if (e.target === nodeId && allOldPortIds.has(tgtHandle)) return false;
          if (e.source === nodeId && allOldPortIds.has(srcHandle.replace(/-(in|out|rear|front)$/, ""))) return false;
          if (e.target === nodeId && allOldPortIds.has(tgtHandle.replace(/-(in|out|rear|front)$/, ""))) return false;
          return true;
        })
      : state.edges;

    // Remove descendant slots from the array
    let newSlots = slots.filter((s) => !descendantSlotIds.has(s.slotId));

    // Build new slot (with recursive sub-slot processing)
    let newSlot: InstalledSlot;
    let childSlots: InstalledSlot[] = [];
    if (cardTemplateId) {
      const cardTpl = getTemplateById(cardTemplateId, state.customTemplates);
      if (!cardTpl) return;

      // Determine display label for port sections
      const parentLabel = oldSlot.parentSlotId
        ? slots.find((s) => s.slotId === oldSlot.parentSlotId)?.label
        : undefined;
      const displayLabel = parentLabel ? `${parentLabel} > ${oldSlot.label}` : oldSlot.label;

      const cardPorts = cloneCardPorts(cardTpl.ports, slotId, displayLabel);
      newPorts = [...newPorts, ...cardPorts];
      newSlot = {
        slotId,
        label: oldSlot.label,
        slotFamily: oldSlot.slotFamily,
        ...(oldSlot.parentSlotId ? { parentSlotId: oldSlot.parentSlotId } : {}),
        ...(oldSlot.hideWhenEmpty ? { hideWhenEmpty: true } : {}),
        cardTemplateId: cardTpl.id,
        cardLabel: cardTpl.label,
        cardManufacturer: cardTpl.manufacturer,
        cardModelNumber: cardTpl.modelNumber,
        cardUnitCost: cardTpl.unitCost,
        portIds: cardPorts.map((p) => p.id),
      };

      // Process new card's sub-slots recursively
      if (cardTpl.slots && cardTpl.slots.length > 0) {
        const nested = processTemplateSlots(cardTpl.slots, state.customTemplates, slotId, displayLabel);
        childSlots = nested.installedSlots;
        newPorts = [...newPorts, ...nested.ports];
      }
    } else {
      newSlot = {
        slotId,
        label: oldSlot.label,
        slotFamily: oldSlot.slotFamily,
        ...(oldSlot.parentSlotId ? { parentSlotId: oldSlot.parentSlotId } : {}),
        ...(oldSlot.hideWhenEmpty ? { hideWhenEmpty: true } : {}),
        portIds: [],
      };
    }

    newSlots = newSlots.map((s) => (s.slotId === slotId ? newSlot : s));
    // Insert child slots right after the parent slot
    if (childSlots.length > 0) {
      const parentIdx = newSlots.findIndex((s) => s.slotId === slotId);
      newSlots.splice(parentIdx + 1, 0, ...childSlots);
    }

    const newNode = {
      ...node,
      data: { ...data, ports: newPorts, slots: newSlots },
    } as DeviceNode;

    const newNodes = state.nodes.map((n, i) => (i === nodeIdx ? newNode : n));
    set({ nodes: newNodes, edges: newEdges });
    settleFitWidthChanges(state.nodes); // #418: right-side tags/waypoints follow a width change
    get().saveToLocalStorage();
  },

  addSlot: (nodeId, { label, slotFamily }) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });

    const nodeIdx = state.nodes.findIndex((n) => n.id === nodeId && n.type === "device");
    if (nodeIdx === -1) return;
    const node = state.nodes[nodeIdx] as DeviceNode;
    const data = node.data;
    const slots = data.slots ?? [];

    const newSlot: InstalledSlot = {
      slotId: `slot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label,
      slotFamily,
      portIds: [],
    };

    const newNode = {
      ...node,
      data: { ...data, slots: [...slots, newSlot] },
    } as DeviceNode;

    set({ nodes: state.nodes.map((n, i) => (i === nodeIdx ? newNode : n)) });
    get().saveToLocalStorage();
  },

  addSlots: (nodeId, slots) => {
    if (slots.length === 0) return;
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });

    const nodeIdx = state.nodes.findIndex((n) => n.id === nodeId && n.type === "device");
    if (nodeIdx === -1) return;
    const node = state.nodes[nodeIdx] as DeviceNode;
    const data = node.data;
    const existing = data.slots ?? [];

    const stamp = Date.now();
    const newSlots: InstalledSlot[] = slots.map((s, i) => ({
      slotId: `slot-${stamp}-${Math.random().toString(36).slice(2, 6)}-${i}`,
      label: s.label,
      slotFamily: s.slotFamily,
      portIds: [],
    }));

    const newNode = {
      ...node,
      data: { ...data, slots: [...existing, ...newSlots] },
    } as DeviceNode;

    set({ nodes: state.nodes.map((n, i) => (i === nodeIdx ? newNode : n)) });
    get().saveToLocalStorage();
  },

  updateSlot: (nodeId, slotId, patch) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });

    const nodeIdx = state.nodes.findIndex((n) => n.id === nodeId && n.type === "device");
    if (nodeIdx === -1) return;
    const node = state.nodes[nodeIdx] as DeviceNode;
    const data = node.data;
    const slots = data.slots ?? [];
    if (!slots.some((s) => s.slotId === slotId)) return;

    const newSlots = slots.map((s) =>
      s.slotId === slotId
        ? {
            ...s,
            ...(patch.label !== undefined ? { label: patch.label } : {}),
            ...(patch.slotFamily !== undefined ? { slotFamily: patch.slotFamily } : {}),
            ...(patch.hidden !== undefined ? { hidden: patch.hidden } : {}),
          }
        : s,
    );

    const newNode = { ...node, data: { ...data, slots: newSlots } } as DeviceNode;
    set({ nodes: state.nodes.map((n, i) => (i === nodeIdx ? newNode : n)) });
    get().saveToLocalStorage();
  },

  removeSlot: (nodeId, slotId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });

    const nodeIdx = state.nodes.findIndex((n) => n.id === nodeId && n.type === "device");
    if (nodeIdx === -1) return;
    const node = state.nodes[nodeIdx] as DeviceNode;
    const data = node.data;
    const slots = data.slots ?? [];
    const target = slots.find((s) => s.slotId === slotId);
    if (!target) return;

    // Slot and all descendants (nested cards). Match whole path segments, not a raw
    // prefix, so a sibling whose id merely starts with this one (e.g. "slot1" vs
    // "slot10") isn't swept in. (Mirrors the descendant match in swapCard.)
    const descendants = slots.filter(
      (s) => s.parentSlotId && (s.parentSlotId === slotId || s.parentSlotId.startsWith(`${slotId}/`)),
    );
    const removedSlotIds = new Set<string>([slotId, ...descendants.map((s) => s.slotId)]);
    const removedPortIds = new Set<string>([
      ...target.portIds,
      ...descendants.flatMap((s) => s.portIds),
    ]);

    const newPorts = data.ports.filter((p) => !removedPortIds.has(p.id));
    const newSlots = slots.filter((s) => !removedSlotIds.has(s.slotId));

    const newEdges = removedPortIds.size > 0
      ? state.edges.filter((e) => {
          const srcHandle = e.sourceHandle ?? "";
          const tgtHandle = e.targetHandle ?? "";
          if (e.source === nodeId && removedPortIds.has(srcHandle)) return false;
          if (e.target === nodeId && removedPortIds.has(tgtHandle)) return false;
          if (e.source === nodeId && removedPortIds.has(srcHandle.replace(/-(in|out|rear|front)$/, ""))) return false;
          if (e.target === nodeId && removedPortIds.has(tgtHandle.replace(/-(in|out|rear|front)$/, ""))) return false;
          return true;
        })
      : state.edges;

    const newNode = {
      ...node,
      data: { ...data, ports: newPorts, slots: newSlots },
    } as DeviceNode;

    set({ nodes: state.nodes.map((n, i) => (i === nodeIdx ? newNode : n)), edges: newEdges });
    settleFitWidthChanges(state.nodes); // #418: right-side tags/waypoints follow a width change
    get().saveToLocalStorage();
  },

  restoreDeviceSlotState: (nodeId, snapshot) => {
    const state = get();
    const nodeIdx = state.nodes.findIndex((n) => n.id === nodeId && n.type === "device");
    if (nodeIdx === -1) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const node = state.nodes[nodeIdx] as DeviceNode;

    // Only this device's connections are swapped. Ones that survive keep their place in
    // the list; ones the snapshot brings back (e.g. undoing a slot removal) are appended.
    const snapIds = new Set(snapshot.edges.map((e) => e.id));
    const currentIds = new Set(state.edges.map((e) => e.id));
    const touches = (e: ConnectionEdge) => e.source === nodeId || e.target === nodeId;
    const newEdges = [
      ...state.edges.filter((e) => !touches(e) || snapIds.has(e.id)),
      ...snapshot.edges.filter((e) => !currentIds.has(e.id)),
    ];

    const { slots: _drop, ...rest } = node.data;
    const newNode = {
      ...node,
      data: { ...rest, ports: snapshot.ports, ...(snapshot.slots ? { slots: snapshot.slots } : {}) },
    } as DeviceNode;
    set({ nodes: state.nodes.map((n, i) => (i === nodeIdx ? newNode : n)), edges: newEdges });
    settleFitWidthChanges(state.nodes); // #418: right-side tags/waypoints follow a width change
    get().saveToLocalStorage();
  },

  setEditingNodeId: (id) => {
    set({ editingNodeId: id });
  },

  setCreatingNodeId: (id) => {
    if (!id) provisionalUndoMark = null; // committed (or discarded) — no longer provisional
    set({ creatingNodeId: id });
  },

  createAndEditDevice: (template, position) => {
    const topBefore = undoStack[undoStack.length - 1];
    get().addDevice(template, position);
    const nodes = get().nodes;
    const newNodeId = nodes[nodes.length - 1].id;
    const topAfter = undoStack[undoStack.length - 1];
    provisionalUndoMark = topAfter && topAfter !== topBefore ? { nodeId: newNodeId, entry: topAfter } : null;
    set({ editingNodeId: newNodeId, creatingNodeId: newNodeId });
  },

  discardProvisionalDevice: (nodeId) => {
    // Only the device still awaiting its first Apply — never one already committed.
    if (get().creatingNodeId !== nodeId) return;
    const mark = provisionalUndoMark?.nodeId === nodeId ? provisionalUndoMark.entry : null;
    provisionalUndoMark = null;
    const idx = mark ? undoStack.lastIndexOf(mark) : -1;
    if (idx >= 0) {
      // Drop every step pushed since the device was placed, then undo the placement
      // itself — the schematic is back exactly as it was (labels renumbered by the
      // placement included) and none of those steps linger in canvas history.
      undoStack.length = idx + 1;
      get().undo();
      redoStack.length = 0;
      set({ creatingNodeId: null, undoSize: undoStack.length, redoSize: 0 });
      return;
    }
    // The placement step has aged out of the history cap: remove the device directly.
    const state = get();
    if (!state.nodes.some((n) => n.id === nodeId)) {
      set({ creatingNodeId: null });
      return;
    }
    set({
      nodes: renumberNodes(state.nodes.filter((n) => n.id !== nodeId)),
      edges: state.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
      creatingNodeId: null,
    });
    get().saveToLocalStorage();
  },

  addRoom: (label, position, size, options) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const newRoom: SchematicNode = {
      id: nextRoomId(),
      type: "room",
      position,
      data: { label },
      style: { width: size?.width ?? 400, height: size?.height ?? 300 },
      selected: true,
      zIndex: -1,
    };
    // Rooms must appear before their potential children in the array
    // Deselect everything else so the new room is the sole selection
    const deselected = state.nodes.map((n) => (n.selected ? { ...n, selected: false } : n));
    set({ nodes: [newRoom, ...deselected] });
    // Capture any existing devices that now fall inside the new room's bounds
    get().reparentAllDevices({ skipUndo: true, hold: options?.hold });
    get().saveToLocalStorage();
  },

  updateRoomLabel: (nodeId, label) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      nodes: state.nodes.map((n) => {
        if (n.id !== nodeId) return n;
        return { ...n, data: { ...n.data, label } } as SchematicNode;
      }),
    });
    get().saveToLocalStorage();
  },

  updateRoom: (nodeId, data) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const existingRoom = state.nodes.find((n) => n.id === nodeId && n.type === "room");
    const existingData = existingRoom?.data as import("./types").RoomData | undefined;
    const prevLinkedRackPageId = existingData?.linkedRackPageId;
    const prevLinkedRackId = existingData?.linkedRackId;
    const newLinkedRackPageId = data.linkedRackPageId;
    const newLinkedRackId = data.linkedRackId;
    const linkChanged = newLinkedRackPageId !== prevLinkedRackPageId || newLinkedRackId !== prevLinkedRackId;

    const updatedNodes = state.nodes.map((n) => {
      if (n.id !== nodeId || n.type !== "room") return n;
      const wasLocked = (n.data as import("./types").RoomData).locked;
      const merged = wasLocked ? { ...data, locked: true } : data;
      return { ...n, data: merged } as SchematicNode;
    });

    // Update rack backpointers atomically when link changes
    let updatedPages = state.pages;
    if (linkChanged) {
      updatedPages = state.pages.map((p): SchematicPage => {
        if (p.type !== "rack-elevation") return p;
        // Set new rack's linkedRoomId
        if (newLinkedRackPageId && newLinkedRackId && p.id === newLinkedRackPageId) {
          return { ...p, racks: p.racks.map((r) => {
            // Clear any previous link this rack had to a different room
            if (r.id === newLinkedRackId) return { ...r, linkedRoomId: nodeId };
            // Clear other racks on this page if they were linked to the same room
            if (r.linkedRoomId === nodeId) return { ...r, linkedRoomId: undefined };
            return r;
          })};
        }
        // Clear old rack's linkedRoomId
        if (prevLinkedRackPageId && prevLinkedRackId && p.id === prevLinkedRackPageId) {
          return { ...p, racks: p.racks.map((r) => r.id === prevLinkedRackId ? { ...r, linkedRoomId: undefined } : r) };
        }
        return p;
      });
    }

    set({ nodes: updatedNodes, pages: updatedPages });
    get().saveToLocalStorage();
  },

  updateAnnotation: (nodeId, data, size) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      nodes: state.nodes.map((n) => {
        if (n.id !== nodeId || n.type !== "annotation") return n;
        // width/height are what a drag-resize writes, and they win over the style the shape
        // was created with.
        return { ...n, ...(size ? { ...size, measured: size } : {}), data: { ...n.data, ...data } } as SchematicNode;
      }),
    });
    get().saveToLocalStorage();
  },

  toggleRoomLock: (nodeId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      nodes: state.nodes.map((n) => {
        if (n.id !== nodeId || n.type !== "room") return n;
        const wasLocked = (n.data as import("./types").RoomData).locked;
        const locked = !wasLocked;
        return {
          ...n,
          draggable: locked ? false : undefined,
          selectable: !locked,
          className: locked ? "locked" : undefined,
          data: {
            ...n.data,
            locked: locked || undefined, // keep JSON clean
          },
        } as SchematicNode;
      }),
    });
    get().saveToLocalStorage();
  },

  toggleEquipmentRack: (nodeId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      nodes: state.nodes.map((n) => {
        if (n.id !== nodeId || n.type !== "room") return n;
        const wasRack = (n.data as import("./types").RoomData).isEquipmentRack;
        return {
          ...n,
          data: {
            ...n.data,
            isEquipmentRack: wasRack ? undefined : true,
          },
        } as SchematicNode;
      }),
    });
    get().saveToLocalStorage();
  },

  addImage: (picture, center) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const scale = Math.min(1, 800 / Math.max(picture.width, picture.height));
    const width = Math.max(40, Math.round(picture.width * scale)), height = Math.max(40, Math.round(picture.height * scale));
    const snap = (v: number) => Math.round(v / GRID_SIZE) * GRID_SIZE;
    const image: SchematicNode = {
      id: uniqueId("image"),
      type: "image",
      position: { x: snap(center.x - width / 2), y: snap(center.y - height / 2) },
      data: { imageId: addImageSrc(picture.src), ...(picture.name ? { name: picture.name } : {}) },
      style: { width, height },
      measured: { width, height },
      selected: true,
    };
    set({ nodes: [...state.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), image] });
    get().reparentNode(image.id, image.position, { skipUndo: true });
    get().saveToLocalStorage();
  },

  patchImage: (nodeId, patch) => {
    const nodes = get().nodes.map((n) => {
      if (n.id !== nodeId || n.type !== "image") return n;
      const data = { ...n.data, ...patch };
      return { ...n, data, ...(data.locked ? { selected: false } : {}) };
    });
    applyRoomLockState(nodes.filter((n) => n.id === nodeId));
    set({ nodes });
    get().saveToLocalStorage();
  },

  addNote: (position) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const newNote: SchematicNode = {
      id: nextNoteId(),
      type: "note",
      position,
      data: { html: "" },
      style: { width: 200, height: 100 },
    };
    set({ nodes: [...state.nodes, newNote] });
    get().saveToLocalStorage();
  },

  updateNoteHtml: (nodeId, html) => {
    set({
      nodes: get().nodes.map((n) =>
        n.id === nodeId && n.type === "note"
          ? { ...n, data: { ...n.data, html } } as SchematicNode
          : n,
      ),
    });
    get().saveToLocalStorage();
  },

  moveNotesInLayers: (nodeIds, move) => {
    const state = get();
    const nodes = moveNoteLayers(state.nodes, new Set(nodeIds), move, noteLayerCables(state));
    if (!nodes) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({ nodes });
    get().saveToLocalStorage();
  },

  reparentNode: (nodeId, absolutePosition, options) => {
    const state = get();
    const node = state.nodes.find((n) => n.id === nodeId);
    if (!node) return;

    const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
    const isRoom = node.type === "room";
    const center = nodeCenterFromAbsolute(node, absolutePosition);

    const targetRoom = findBestEnclosingRoom(nodeId, isRoom, center.x, center.y, state.nodes, nodeMap);

    const currentParent = node.parentId;
    const newParent = targetRoom?.id;

    if (currentParent === newParent) return; // no change

    if (!options?.skipUndo) {
      pushUndo({ nodes: state.nodes, edges: state.edges });
    }

    let updated = state.nodes.map((n) => {
      if (n.id !== nodeId) return n;
      if (newParent && targetRoom) {
        const targetAbsPos = getAbsolutePosition(targetRoom.id, nodeMap);
        return {
          ...n,
          parentId: newParent,
          position: {
            x: absolutePosition.x - targetAbsPos.x,
            y: absolutePosition.y - targetAbsPos.y,
          },
        };
      } else {
        return {
          ...n,
          parentId: undefined,
          position: absolutePosition,
        };
      }
    });

    updated = sortNodesParentFirst(updated);

    set({ nodes: updated });
    get().saveToLocalStorage();
  },

  placeDeviceInRoom: (nodeId, roomId, relativePosition) => {
    const state = get();
    const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
    const room = nodeMap.get(roomId);
    const device = nodeMap.get(nodeId);
    // Unknown room/device, or the target isn't a room -> no-op. Return false so the
    // caller never mistakes a non-placement for success (the read-back alone can't tell
    // a rejected placement of an already-in-this-room device from a real one).
    if (!room || room.type !== "room" || !device) return false;

    const roomAbs = getAbsolutePosition(roomId, nodeMap);
    const rel = relativePosition ?? { x: 16, y: 16 };
    const absPos = { x: roomAbs.x + rel.x, y: roomAbs.y + rel.y };

    // PRE-CHECK (atomicity): will the device's center land in THIS room? Use the same
    // center math + enclosing-room logic reparentNode will use, so a success here
    // guarantees the commit below reparents into roomId. If the target room would not
    // win (the point is outside it, or inside a smaller nested room), change NOTHING —
    // no undo snapshot, no set, no save — and return false so a rejected placement has
    // no side effects and is never reported as success.
    const center = nodeCenterFromAbsolute(device, absPos);
    const winner = findBestEnclosingRoom(nodeId, false, center.x, center.y, state.nodes, nodeMap);
    if (winner?.id !== roomId) return false;

    // Idempotent: already in this room at exactly this position -> the desired end state
    // already holds, so report success without mutating or pushing an empty undo step.
    if (device.parentId === roomId && device.position.x === rel.x && device.position.y === rel.y) {
      return true;
    }

    // COMMIT: re-anchor the device's tags (as a drag/move would), move the device
    // to the absolute target as a temporarily top-level node, then let reparentNode do
    // the geometric reparent + relative-coord conversion + parent-first sort. Clearing
    // parentId first avoids reparentNode's "parent unchanged" early-return.
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const settled = settleTagsAfterMove(state.nodes, state.edges, new Set([nodeId])) ?? state.nodes;
    set({
      nodes: settled.map((n) =>
        n.id === nodeId ? { ...n, parentId: undefined, position: absPos } : n,
      ),
    });
    get().reparentNode(nodeId, absPos, { skipUndo: true });
    get().saveToLocalStorage();
    return true;
  },

  reparentAllDevices: (options) => {
    const state = get();
    const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
    const updates = new Map<string, { parentId: string | undefined; position: { x: number; y: number } }>();

    // Diagnostic fingerprint — should never fire on current code paths. If it
    // does, some mutation is parenting waypoints under rooms despite the skip
    // here and the migration. Surfaces in user consoles too so support can ask
    // "do you see [waypoint-orphan] anywhere?" for a 5-second triage.
    const orphaned = state.nodes.filter((n) => n.type === "waypoint" && n.parentId);
    if (orphaned.length > 0) {
      console.warn(
        "[waypoint-orphan]",
        orphaned.length,
        "waypoints carrying parentId at reparent time",
        orphaned.slice(0, 5).map((n) => ({
          id: n.id,
          parentId: n.parentId,
          edgeId: (n.data as { edgeId?: string } | undefined)?.edgeId,
        })),
      );
    }

    for (const node of state.nodes) {
      // Waypoints belong to edges, not rooms — reparenting them turns their
      // .position into relative-to-room coords, which downstream sync code
      // mistakes for absolute and corrupts manualWaypoints.
      if (node.type === "room" || node.type === "waypoint") continue;

      const absPos = getAbsolutePosition(node.id, nodeMap);
      const nodeW = node.measured?.width ?? 144;
      const nodeH = node.measured?.height ?? 48;
      const centerX = absPos.x + nodeW / 2;
      const centerY = absPos.y + nodeH / 2;

      const targetRoom = findBestEnclosingRoom(node.id, false, centerX, centerY, state.nodes, nodeMap);
      const newParent = targetRoom?.id;
      if (node.parentId === newParent) continue;
      if (options?.hold?.(node, newParent)) continue;

      if (targetRoom) {
        const targetAbs = getAbsolutePosition(targetRoom.id, nodeMap);
        updates.set(node.id, {
          parentId: targetRoom.id,
          position: { x: absPos.x - targetAbs.x, y: absPos.y - targetAbs.y },
        });
      } else {
        updates.set(node.id, { parentId: undefined, position: absPos });
      }
    }

    if (updates.size === 0) return;

    if (!options?.skipUndo) {
      pushUndo({ nodes: state.nodes, edges: state.edges });
    }

    let updated = state.nodes.map((n) => {
      const u = updates.get(n.id);
      if (!u) return n;
      return { ...n, parentId: u.parentId, position: u.position };
    });
    updated = sortNodesParentFirst(updated);
    set({ nodes: updated });
    get().saveToLocalStorage();
  },

  onRoomResizeEnd: (nodeId, options) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    // Capture the descendant set BEFORE reconciling membership: a shrink can push
    // a child's center outside the new bounds, and reparentAllDevices then detaches
    // it (or hands it to another room) at its origin-shifted, off-grid absolute
    // position — the snap below must still cover those escapees.
    const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
    const wasUnderRoom = new Set<string>();
    for (const n of state.nodes) {
      if (isAncestorOf(nodeId, n.id, nodeMap)) wasUnderRoom.add(n.id);
    }
    get().reparentAllDevices({ skipUndo: true, hold: options?.hold });
    // A left/top-edge resize moves the room origin by arbitrary px — children
    // travel with it, so pull them back onto the absolute grid.
    get().snapRoomChildrenToGrid(nodeId, wasUnderRoom);
  },

  snapRoomChildrenToGrid: (roomId, extraIds) => {
    const state = get();
    const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
    // state.nodes is kept parent-first (sortNodesParentFirst), so reading parent
    // offsets from newPos-then-nodeMap sums final positions for nested parents
    // (rack-in-room) too.
    const newPos = new Map<string, { x: number; y: number }>();
    for (const n of state.nodes) {
      // Same exclusions as snapNodesToGrid — stubs sit at sub-grid, port-centred Y.
      if (n.type === "stub-label" || n.type === "text-stub") continue;
      if (!isAncestorOf(roomId, n.id, nodeMap) && !extraIds?.has(n.id)) continue;
      const { dx, dy } = parentOffsetFromMap(n, nodeMap, newPos);
      const x = Math.round((n.position.x + dx) / GRID_SIZE) * GRID_SIZE - dx;
      const y = Math.round((n.position.y + dy) / GRID_SIZE) * GRID_SIZE - dy;
      if (x !== n.position.x || y !== n.position.y) newPos.set(n.id, { x, y });
    }
    if (newPos.size === 0) return;

    // Carry each tag along with the device it hangs off (#334). The correction above
    // is up to half a grid cell, and a tag left behind by it sits that far off its
    // port row for good: this writes nodes directly, so the reanchor pass never runs,
    // and healStubPortAlignment's band stops strictly short of half a cell. Moving the
    // pair rigidly means the gap is never opened — on a group drag, on a plain room
    // drag, and on a left/top-edge resize alike.
    const absShiftOf = (id: string): { dx: number; dy: number } | undefined => {
      const n = nodeMap.get(id);
      if (!n) return undefined;
      const moved = newPos.get(id) ?? n.position;
      const pre = parentOffsetFromMap(n, nodeMap);
      const post = parentOffsetFromMap(n, nodeMap, newPos);
      return {
        dx: moved.x + post.dx - (n.position.x + pre.dx),
        dy: moved.y + post.dy - (n.position.y + pre.dy),
      };
    };
    for (const n of state.nodes) {
      if (n.type !== "stub-label" && n.type !== "text-stub") continue;
      const hostId = tagHostId(n, state.nodes, state.edges, state.hiddenAdapterNodeIds);
      const host = hostId === undefined ? undefined : absShiftOf(hostId);
      if (!host) continue;
      // A tag inside the room already travels with its own parent; only the
      // remainder of its device's shift is still owed.
      const own = n.parentId ? absShiftOf(n.parentId) : undefined;
      const dx = host.dx - (own?.dx ?? 0);
      const dy = host.dy - (own?.dy ?? 0);
      if (dx === 0 && dy === 0) continue;
      newPos.set(n.id, { x: n.position.x + dx, y: n.position.y + dy });
    }
    set({
      nodes: state.nodes.map((n) => {
        const p = newPos.get(n.id);
        return p ? { ...n, position: p } : n;
      }),
    });
    get().saveToLocalStorage();
  },

  pushSnapshot: () => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
  },

  setPendingUndoSnapshot: () => {
    const state = get();
    pendingUndoSnapshot = structuredClone({ nodes: state.nodes, edges: state.edges, pages: state.pages, bundles: state.bundles });
  },

  clearPendingUndoSnapshot: () => {
    pendingUndoSnapshot = null;
  },

  flushPendingSnapshot: () => {
    if (pendingUndoSnapshot) {
      // pushUndo consumes pendingUndoSnapshot automatically
      pushUndo({ nodes: get().nodes, edges: get().edges });
    }
  },

  undo: () => {
    const prev = undoStack.pop();
    if (!prev) return;
    const state = get();
    redoStack.push(structuredClone({ nodes: state.nodes, edges: state.edges, pages: state.pages, bundles: state.bundles, autoRoute: state.autoRoute }));
    const edges = prev.edges.map(({ zIndex: _, selected: _s, ...rest }) => ({ ...rest, zIndex: 0 })) as typeof prev.edges;
    const restoreAutoRoute = prev.autoRoute !== undefined ? { autoRoute: prev.autoRoute } : {};
    // Staged port-edit conflicts describe cables in the state being replaced — acting on
    // them against the restored state would disconnect or flag valid cables (#306).
    set({ nodes: prev.nodes, edges, pages: prev.pages ?? state.pages, bundles: prev.bundles ?? state.bundles, ...restoreAutoRoute, pendingPortEditConflicts: null, undoSize: undoStack.length, redoSize: redoStack.length });
    get().saveToLocalStorage();
  },

  redo: () => {
    const next = redoStack.pop();
    if (!next) return;
    const state = get();
    undoStack.push(structuredClone({ nodes: state.nodes, edges: state.edges, pages: state.pages, bundles: state.bundles, autoRoute: state.autoRoute }));
    const edges = next.edges.map(({ zIndex: _, selected: _s, ...rest }) => ({ ...rest, zIndex: 0 })) as typeof next.edges;
    const restoreAutoRoute = next.autoRoute !== undefined ? { autoRoute: next.autoRoute } : {};
    // Redoing a port edit re-applies it, so the conflicts undo cleared have to come
    // back with it — otherwise the invalid cables land with no dialog (#326).
    const conflicts = revalidateRestoredState(state.nodes, next.nodes, edges);
    set({ nodes: next.nodes, edges, pages: next.pages ?? state.pages, bundles: next.bundles ?? state.bundles, ...restoreAutoRoute, pendingPortEditConflicts: conflicts.length > 0 ? conflicts : null, undoSize: undoStack.length, redoSize: redoStack.length });
    get().saveToLocalStorage();
  },

  canUndo: () => undoStack.length > 0,
  canRedo: () => redoStack.length > 0,

  selectAll: () => {
    const state = get();
    // In a room's tab "all" is what the tab shows: the next key may well be Delete.
    const roomId = roomOfPage(existingPage(state.activePage, state.pages, state.nodes));
    const view = roomId ? roomView(roomId, state.nodes, state.edges, state.hiddenAdapterNodeIds) : null;
    set({
      nodes: state.nodes.map((n) => ({ ...n, selected: n.type !== "room" && (!view || view.nodeIds.has(n.id)) })),
      edges: state.edges.map((e) => ({ ...e, selected: !view || view.edgeIds.has(e.id) })),
    });
  },

  keepInRoom: (nodeIds, roomId) => {
    const state = get();
    const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
    const room = nodeMap.get(roomId);
    if (room?.type !== "room") return;
    const ids = new Set(nodeIds);
    // Cable handles sit in canvas coordinates and never belong to a room; anything whose
    // parent is in the group rides along with it.
    const moving = state.nodes.filter((n) =>
      ids.has(n.id) && n.id !== roomId && n.type !== "waypoint" && n.type !== "bundle-junction" && !(n.parentId && ids.has(n.parentId)),
    );
    const frame = boxAt(room, getAbsolutePosition(roomId, nodeMap));
    const at = new Map(moving.map((n) => [n.id, getAbsolutePosition(n.id, nodeMap)]));
    const { dx, dy } = shiftIntoFrame(moving.map((n) => boxAt(n, at.get(n.id)!)), frame, GRID_SIZE);

    const inRoom = (n: SchematicNode | undefined): boolean => {
      for (let p = n; p; p = p.parentId ? nodeMap.get(p.parentId) : undefined) if (p.id === roomId) return true;
      return false;
    };
    const placed = new Map<string, SchematicNode>();
    for (const n of moving) {
      if (!dx && !dy && inRoom(n)) continue;
      const abs = { x: at.get(n.id)!.x + dx, y: at.get(n.id)!.y + dy };
      const center = nodeCenterFromAbsolute(n, abs);
      const best = findBestEnclosingRoom(n.id, n.type === "room", center.x, center.y, state.nodes, nodeMap);
      // A room inside this one may take it; a neighbour that overlaps the frame may not.
      const parentId = best && inRoom(best) ? best.id : roomId;
      const origin = getAbsolutePosition(parentId, nodeMap);
      placed.set(n.id, { ...n, parentId, position: { x: abs.x - origin.x, y: abs.y - origin.y } } as SchematicNode);
    }
    if (placed.size === 0) return;
    set({ nodes: sortNodesParentFirst(state.nodes.map((n) => placed.get(n.id) ?? n)) });
    get().saveToLocalStorage();
  },

  selectEdges: (ids) => {
    const want = new Set(ids);
    const state = get();
    set({
      nodes: state.nodes.some((n) => n.selected) ? state.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)) : state.nodes,
      edges: state.edges.map((e) => {
        const sel = want.has(e.id);
        return e.selected === sel ? e : { ...e, selected: sel };
      }),
    });
  },

  addCustomTemplate: (template) => {
    const updated = [...withStoredCustomTemplates(get().customTemplates), template];
    const order = [...withStoredCustomTemplateOrder(get().customTemplateOrder), templateKey(template)];
    set({ customTemplates: updated, customTemplateOrder: order });
    saveCustomTemplates(updated);
    saveCustomTemplateMeta({ groups: get().customTemplateGroups, order, groupAssignments: get().customTemplateGroupAssignments });
  },

  updateCustomTemplate: (id, template) => {
    const updated = withStoredCustomTemplates(get().customTemplates).map((t) => (t.id === id ? template : t));
    set({ customTemplates: updated });
    saveCustomTemplates(updated);
  },

  addOwnedGear: (template, quantity = 1) => {
    const normalizedQuantity = Math.max(1, Math.floor(quantity));
    const key = templateKey(template);
    const current = get().ownedGear;
    // Build a new array immutably (mirrors updateOwnedGearQuantity). Mutating the matched item's
    // quantity in place would clobber the live state object before set().
    // Target the FIRST match only, exactly like the previous find()-based code: load/import paths
    // take `ownedGear` verbatim, so a hand-edited file can carry two rows with the same key, and a
    // blanket map() would bump both.
    const index = current.findIndex((item) => templateKey(item.template) === key);
    const ownedGear =
      index === -1
        ? [...current, { template: structuredClone(template), quantity: normalizedQuantity }]
        : [
            ...current.slice(0, index),
            { ...current[index], quantity: current[index].quantity + normalizedQuantity },
            ...current.slice(index + 1),
          ];
    set({ ownedGear, showOwnedGearPane: true });
    get().saveToLocalStorage();
  },

  setOwnedGear: (items) => {
    const ownedGear = items
      .map((item) => ({
        template: structuredClone(item.template),
        quantity: Math.max(1, Math.floor(item.quantity)),
      }))
      .filter((item) => item.template && item.quantity > 0);
    set({ ownedGear, showOwnedGearPane: true });
    get().saveToLocalStorage();
  },

  updateOwnedGearQuantity: (key, quantity) => {
    const nextQuantity = Math.max(0, Math.floor(quantity));
    const ownedGear = nextQuantity === 0
      ? get().ownedGear.filter((item) => templateKey(item.template) !== key)
      : get().ownedGear.map((item) =>
          templateKey(item.template) === key
            ? { ...item, quantity: nextQuantity }
            : item,
        );
    set({ ownedGear });
    get().saveToLocalStorage();
  },

  removeOwnedGear: (key) => {
    set({ ownedGear: get().ownedGear.filter((item) => templateKey(item.template) !== key) });
    get().saveToLocalStorage();
  },

  setShowOwnedGearPane: (show) => {
    set({
      showOwnedGearPane: show,
      libraryActiveTab: show ? get().libraryActiveTab : "devices",
    });
    get().saveToLocalStorage();
  },

  setLibraryActiveTab: (tab) => {
    set({ libraryActiveTab: tab });
    get().saveToLocalStorage();
  },

  removeCustomTemplate: (key) => {
    const updated = withStoredCustomTemplates(get().customTemplates).filter((t) => templateKey(t) !== key);
    const order = withStoredCustomTemplateOrder(get().customTemplateOrder).filter((k) => k !== key);
    const { [key]: _, ...groupAssignments } = get().customTemplateGroupAssignments;
    set({ customTemplates: updated, customTemplateOrder: order, customTemplateGroupAssignments: groupAssignments });
    saveCustomTemplates(updated);
    saveCustomTemplateMeta({ groups: get().customTemplateGroups, order, groupAssignments });
  },

  clearAllCustomTemplates: () => {
    set({
      customTemplates: [],
      customTemplateOrder: [],
      customTemplateGroups: [],
      customTemplateGroupAssignments: {},
    });
    saveCustomTemplates([]);
    saveCustomTemplateMeta({ groups: [], order: [], groupAssignments: {} });
  },

  // Custom template organization (#62)
  reorderCustomTemplate: (key, targetIndex) => {
    const order = get().customTemplateOrder.filter((k) => k !== key);
    order.splice(targetIndex, 0, key);
    set({ customTemplateOrder: order });
    saveCustomTemplateMeta({ groups: get().customTemplateGroups, order, groupAssignments: get().customTemplateGroupAssignments });
  },

  moveCustomTemplateToGroup: (key, groupId) => {
    const groupAssignments = { ...get().customTemplateGroupAssignments };
    if (groupId) {
      groupAssignments[key] = groupId;
    } else {
      delete groupAssignments[key];
    }
    set({ customTemplateGroupAssignments: groupAssignments });
    saveCustomTemplateMeta({ groups: get().customTemplateGroups, order: get().customTemplateOrder, groupAssignments });
  },

  addCustomTemplateGroup: (label) => {
    const id = `group-${Date.now()}`;
    const groups = [...get().customTemplateGroups, { id, label }];
    set({ customTemplateGroups: groups });
    saveCustomTemplateMeta({ groups, order: get().customTemplateOrder, groupAssignments: get().customTemplateGroupAssignments });
    return id;
  },

  removeCustomTemplateGroup: (groupId) => {
    const groups = get().customTemplateGroups.filter((g) => g.id !== groupId);
    const groupAssignments = { ...get().customTemplateGroupAssignments };
    for (const [dt, gid] of Object.entries(groupAssignments)) {
      if (gid === groupId) delete groupAssignments[dt];
    }
    set({ customTemplateGroups: groups, customTemplateGroupAssignments: groupAssignments });
    saveCustomTemplateMeta({ groups, order: get().customTemplateOrder, groupAssignments });
  },

  renameCustomTemplateGroup: (groupId, label) => {
    const groups = get().customTemplateGroups.map((g) => g.id === groupId ? { ...g, label } : g);
    set({ customTemplateGroups: groups });
    saveCustomTemplateMeta({ groups, order: get().customTemplateOrder, groupAssignments: get().customTemplateGroupAssignments });
  },

  reorderCustomTemplateGroup: (groupId, newIndex) => {
    const groups = get().customTemplateGroups.filter((g) => g.id !== groupId);
    const group = get().customTemplateGroups.find((g) => g.id === groupId);
    if (!group) return;
    groups.splice(newIndex, 0, group);
    set({ customTemplateGroups: groups });
    saveCustomTemplateMeta({ groups, order: get().customTemplateOrder, groupAssignments: get().customTemplateGroupAssignments });
  },

  toggleCustomGroupCollapsed: (groupId) => {
    const groups = get().customTemplateGroups.map((g) =>
      g.id === groupId ? { ...g, collapsed: !g.collapsed } : g,
    );
    set({ customTemplateGroups: groups });
    saveCustomTemplateMeta({ groups, order: get().customTemplateOrder, groupAssignments: get().customTemplateGroupAssignments });
  },

  // Category order (#62)
  reorderCategory: (category, targetIndex) => {
    // Build from current order or default
    const current = get().categoryOrder;
    const arr = current ? [...current] : [...CATEGORY_ORDER_DEFAULT];
    const fromIndex = arr.indexOf(category);
    if (fromIndex === -1) return;
    arr.splice(fromIndex, 1);
    arr.splice(targetIndex, 0, category);
    set({ categoryOrder: arr });
    saveCategoryOrder(arr);
  },

  resetCategoryOrder: () => {
    set({ categoryOrder: null });
    saveCategoryOrder(null);
  },

  dismissIncompatibleDialog: () => {
    set({ pendingIncompatibleConnection: null });
  },

  forceIncompatibleConnection: () => {
    const state = get();
    const pending = state.pendingIncompatibleConnection;
    if (!pending) return;
    // An edge's sourceHandle only resolves against source-type handles, and a strict
    // `input` port renders target-only — a connection drawn from one sits in the
    // model but never appears (#310). Flip the ends so the drawable port is the
    // source; with two strict inputs no orientation is drawable, so refuse outright
    // (onConnect keeps that pair from ever staging, this guards other callers).
    const flip = pending.sourcePort.direction === "input";
    if (flip && pending.targetPort.direction === "input") {
      set({ pendingIncompatibleConnection: null });
      return;
    }
    pushUndo({ nodes: state.nodes, edges: state.edges });

    const incompatibleData: ConnectionData = {
      ...replacedCableRecord(state.edges, pending, flip).record,
      signalType: (flip ? pending.targetPort : pending.sourcePort).signalType,
      connectorMismatch: true,
      allowIncompatible: true,
    };
    const kept = withoutReplaced(state.edges, state.bundles, pending.replaceEdgeId);
    const existingEdges = ensureUniqueEdgeIds(kept.edges);
    const newEdge: ConnectionEdge = {
      id: nextEdgeId(existingEdges),
      source: flip ? pending.connection.target : pending.connection.source,
      target: flip ? pending.connection.source : pending.connection.target,
      sourceHandle: flip ? pending.connection.targetHandle : pending.connection.sourceHandle,
      targetHandle: flip ? pending.connection.sourceHandle : pending.connection.targetHandle,
      data: incompatibleData,
      style: {
        stroke: resolveEdgeStroke(incompatibleData),
        strokeWidth: 2,
      },
    };

    set({
      nodes: existingEdges === state.edges
        ? state.nodes
        : reconcileBundleNodes(reconcileWaypointNodes(state.nodes, existingEdges), existingEdges, kept.bundles),
      edges: [...existingEdges, newEdge],
      bundles: kept.bundles,
      pendingIncompatibleConnection: null,
    });
    // "Connect anyway" is the same drawn connection the user started, so it obeys the
    // same default (#353). The adapter-insertion path below deliberately does not: it
    // produces two connections around a device the user never placed, and stubbing
    // both would put four stub labels and a floating adapter where one link belongs.
    if (!applyDefaultConnectionType(newEdge.id)) get().saveToLocalStorage();
    warnNewExclusiveConflicts(state.edges);
  },

  insertAdapterBetween: (template) => {
    const state = get();
    const pending = state.pendingIncompatibleConnection;
    if (!pending) return false;
    pushUndo({ nodes: state.nodes, edges: state.edges });

    // Resolve source and target device absolute positions for midpoint
    const sourceNode = state.nodes.find((n) => n.id === pending.connection.source);
    const targetNode = state.nodes.find((n) => n.id === pending.connection.target);
    if (!sourceNode || !targetNode) {
      undoFailedPush();
      set({ pendingIncompatibleConnection: null, undoSize: undoStack.length });
      return false;
    }

    // Compute absolute positions, walking the full parent chain so devices
    // inside a rack inside a room resolve correctly.
    const adapterNodeMap = new Map(state.nodes.map((n) => [n.id, n]));
    const absPos = (node: SchematicNode): { x: number; y: number } => {
      let x = node.position.x;
      let y = node.position.y;
      let pid: string | undefined = node.parentId;
      while (pid) {
        const parent = adapterNodeMap.get(pid);
        if (!parent) break;
        x += parent.position.x;
        y += parent.position.y;
        pid = parent.parentId;
      }
      return { x, y };
    };

    const srcAbs = absPos(sourceNode);
    const tgtAbs = absPos(targetNode);
    // Same width fallback chain the placement search below uses, so the midpoint it
    // aims for and the boxes it tests agree about how wide an unmeasured device is.
    const deviceWidth = (n: SchematicNode) =>
      n.measured?.width ?? (n.width as number) ?? (n.style?.width as number) ?? DEVICE_W_EST;
    const srcW = deviceWidth(sourceNode);
    const tgtW = deviceWidth(targetNode);

    // Midpoint between the right edge of the left device and left edge of the right device
    // (or just center-to-center if they're stacked vertically)
    const srcCenterX = srcAbs.x + srcW / 2;
    const tgtCenterX = tgtAbs.x + tgtW / 2;
    // Port rows, not a flat 48px: the same estimate the placement search below uses to
    // size neighbours, so the row it aims for is the row the cable actually runs on.
    const srcCenterY = srcAbs.y + (sourceNode.measured?.height ?? estimateDeviceHeight(sourceNode)) / 2;
    const tgtCenterY = tgtAbs.y + (targetNode.measured?.height ?? estimateDeviceHeight(targetNode)) / 2;

    const idealAbsX = Math.round(((srcCenterX + tgtCenterX) / 2) / GRID_SIZE) * GRID_SIZE;
    const idealAbsY = Math.round(((srcCenterY + tgtCenterY) / 2) / GRID_SIZE) * GRID_SIZE;

    // If both are in the same room, parent the adapter there too
    const adapterParentId = (sourceNode.parentId && sourceNode.parentId === targetNode.parentId)
      ? sourceNode.parentId : undefined;

    // Everything below works in the adapter's own frame: parent-relative when it is
    // parented, absolute when it isn't. The offset walks the full parent chain so a
    // room nested in another room resolves like every other coordinate here.
    const adapterParent = adapterParentId ? adapterNodeMap.get(adapterParentId) : undefined;
    const parentOrigin = adapterParent ? absPos(adapterParent) : { x: 0, y: 0 };

    const idealX = Math.round((idealAbsX - parentOrigin.x) / GRID_SIZE) * GRID_SIZE;
    const idealY = Math.round((idealAbsY - parentOrigin.y) / GRID_SIZE) * GRID_SIZE;

    // Create adapter device
    const preset = template.id ? state.templatePresets[template.id] : undefined;
    let adapterPorts: Port[];
    let hiddenPorts: string[] | undefined;
    let color = template.color;

    if (preset) {
      const cloned = clonePorts(preset.ports);
      const idMap = new Map<string, string>();
      preset.ports.forEach((p, i) => { idMap.set(p.id, cloned[i].id); });
      adapterPorts = cloned;
      hiddenPorts = preset.hiddenPorts?.map((id) => idMap.get(id) ?? id).filter((id) => cloned.some((p) => p.id === id));
      color = preset.color ?? template.color;
    } else {
      adapterPorts = clonePorts(template.ports);
    }

    // An auto-inserted adapter is a new device like any other, so it resolves its header
    // color the same way — preset, then template, then the two defaults (#354).
    const adapterHeaderColor = resolveDeviceHeaderColor(
      preset?.headerColor,
      template.headerColor,
      state.defaultDeviceHeaderColor,
      state.appDefaultDeviceHeaderColor,
    );

    const adapterId = nextNodeId();
    let adapterNode: DeviceNode = {
      id: adapterId,
      type: "device",
      position: { x: idealX, y: idealY },
      ...(adapterParentId ? { parentId: adapterParentId } : {}),
      data: stampNewDevice({ // a new device like any other (#418)
        label: template.label,
        deviceType: template.deviceType,
        ports: adapterPorts,
        color,
        ...(adapterHeaderColor ? { headerColor: adapterHeaderColor } : {}),
        baseLabel: template.label,
        model: template.label,
        ...(template.shortName ? { shortName: template.shortName } : {}),
        ...(template.id ? { templateId: template.id } : {}),
        ...(template.version ? { templateVersion: template.version } : {}),
        ...(template.manufacturer ? { manufacturer: template.manufacturer } : {}),
        ...(template.modelNumber ? { modelNumber: template.modelNumber } : {}),
        ...(template.referenceUrl ? { referenceUrl: template.referenceUrl } : {}),
        ...(template.category ? { category: template.category } : {}),
        ...(hiddenPorts && hiddenPorts.length > 0 ? { hiddenPorts } : {}),
      }),
    };

    // Move the adapter off the midpoint if devices are already sitting there. Every
    // neighbour is re-checked against every candidate slot, on both axes: the old
    // single pass only moved along X and never revisited a device it had cleared, so
    // it could push the adapter straight onto one it had already checked (#363).
    //
    // Every device on the page is an obstacle, resolved into the adapter's own frame.
    // The old loop only looked at devices sharing the adapter's parent, which meant
    // that on the ordinary cross-room drag — endpoints in two different rooms, so the
    // adapter is unparented — the filter matched nothing and the adapter dropped
    // straight onto whatever room-parented device happened to sit at the midpoint.
    //
    // Heights come from the shared port-row estimate — the flat 48px guess used to
    // miss an overlap outright whenever a neighbour's first port row was the part
    // being covered — and sizes follow the same fallback chain snapUtils uses, so a
    // device carrying an explicit size but no measurement yet is not guessed at.
    const deviceBox = (n: SchematicNode) => {
      const abs = absPos(n);
      return {
        x: abs.x - parentOrigin.x,
        y: abs.y - parentOrigin.y,
        w: deviceWidth(n),
        h: n.measured?.height ?? (n.height as number) ?? (n.style?.height as number) ?? estimateDeviceHeight(n),
      };
    };
    // Stub tags and text stubs are obstacles too (#371): they sit near the cable path,
    // so the midpoint is exactly where one tends to be.
    // They are tag-sized, not device-sized, until React Flow measures them.
    const tagBox = (n: SchematicNode) => {
      const abs = absPos(n);
      return {
        x: abs.x - parentOrigin.x,
        y: abs.y - parentOrigin.y,
        w: n.measured?.width ?? STUB_W_EST,
        h: n.measured?.height ?? STUB_H_EST,
      };
    };
    const obstacles = state.nodes.flatMap((n) =>
      n.type === "device" ? [deviceBox(n)]
      : n.type === "stub-label" || n.type === "text-stub" ? [tagBox(n)]
      : [],
    );

    // Staying inside the parent room is more than cosmetic: room membership is
    // geometric (findBestEnclosingRoom), so an adapter parked outside the room it
    // claims is detached by the next reparent pass — silently changing which room it
    // is filed under in the room-grouped reports. Sizes use the same fallback order
    // that membership check does, so the two can't disagree about the room's edges.
    const roomBounds = adapterParent
      ? {
          x: 0,
          y: 0,
          w: adapterParent.measured?.width ?? (adapterParent.style?.width as number) ?? (adapterParent.width as number) ?? 400,
          h: adapterParent.measured?.height ?? (adapterParent.style?.height as number) ?? (adapterParent.height as number) ?? 300,
        }
      : undefined;

    adapterNode = {
      ...adapterNode,
      position: findFreeAdapterSlot(
        { x: idealX, y: idealY },
        { w: DEVICE_W_EST, h: estimateDeviceHeight(adapterNode) },
        obstacles,
        ADAPTER_GAP,
        roomBounds,
      ),
    };

    // Find matching ports on adapter, using the same resolver the matcher used so the
    // two can't disagree. Both resolvers also match the adapter used in reverse —
    // dragging Ethernet→USB onto a USB→Ethernet dongle, or USB-A→USB-C onto a
    // USB-C→USB-A one — so the two ends follow whichever orientation was matched.
    // A connector mismatch must resolve by connector: picking ports by signal type
    // alone would wire a USB-A→USB-C drag into the adapter's USB-C end and leave both
    // legs connector-mismatched. Signal resolution and the per-end finds remain as
    // fallbacks so a partially-matching adapter still wires the end it can, as before.
    let bridge =
      (pending.reason === "connector-mismatch" &&
      pending.sourcePort.connectorType &&
      pending.targetPort.connectorType
        ? resolveConnectorBridgePorts(
            { ports: adapterPorts },
            pending.sourcePort.connectorType,
            pending.targetPort.connectorType,
            pending.sourcePort.signalType,
          )
        : null) ??
      resolveSignalBridgePorts(
        { ports: adapterPorts },
        pending.sourcePort.signalType,
        pending.targetPort.signalType,
      );

    // A reversed match is the same physical part used in its other orientation:
    // signal enters the declared output side and leaves the declared input side.
    // Flip the instance's strict port directions to match, so the outgoing leg gets a
    // source-type handle on the adapter (a strict input renders target-only, and an
    // edge's sourceHandle only resolves against source handles, #310). A direction
    // swap already mirrors a strict port's rendered side, so only bidirectional and
    // passthrough ports need the `flipped` placement toggle (the same thing "Flip
    // all ports" does) for the legs to approach from facing sides instead of reading
    // as crossed. Handle IDs are unaffected: strict ports use the bare port ID
    // whichever direction they face, and bidirectional ports stay bidirectional.
    if (bridge?.reversed) {
      const sourceSideId = bridge.sourceSidePort.id;
      const targetSideId = bridge.targetSidePort.id;
      adapterPorts = adapterPorts.map((p) =>
        p.direction === "input" ? { ...p, direction: "output" as const }
        : p.direction === "output" ? { ...p, direction: "input" as const }
        : { ...p, flipped: !p.flipped || undefined });
      adapterNode = {
        ...adapterNode,
        data: { ...adapterNode.data, ports: adapterPorts },
      };
      bridge = {
        reversed: true,
        sourceSidePort: adapterPorts.find((p) => p.id === sourceSideId)!,
        targetSidePort: adapterPorts.find((p) => p.id === targetSideId)!,
      };
    }

    const adapterInput = bridge?.sourceSidePort ?? adapterPorts.find(
      (p) => (p.direction === "input" || p.direction === "bidirectional") && p.signalType === pending.sourcePort.signalType,
    );
    const adapterOutput = bridge?.targetSidePort ?? adapterPorts.find(
      (p) => (p.direction === "output" || p.direction === "bidirectional") && p.signalType === pending.targetPort.signalType,
    );

    // Replacing an existing cable must be atomic (#306): a project preset can reshape
    // the adapter's ports out from under the template the dialog matched against, and
    // committing with an unresolved leg would silently delete the user's cable. Leave
    // the cable and state untouched and report failure so the caller can re-offer the
    // remaining resolutions.
    if (pending.replaceEdgeId && (!adapterInput || !adapterOutput)) {
      undoFailedPush();
      set({ pendingIncompatibleConnection: null, undoSize: undoStack.length });
      return false;
    }

    // A drawn leg must put its edge source on a source-type handle: React Flow
    // resolves sourceHandle only against handleBounds.source (ConnectionMode.Loose
    // relaxes the target end only), and DeviceNode renders a strict `input` port as a
    // target-only handle. Leg 1 draws source device → adapter, so the device source
    // port must not be a strict input; leg 2 draws adapter → device, so the
    // adapter-side port must not be. The reversed flip above guarantees the latter
    // for bridge matches — this guard covers the fallback port resolution and direct
    // callers, refusing whole rather than committing an adapter the canvas can only
    // half-draw (#310).
    if ((adapterInput && pending.sourcePort.direction === "input") ||
        (adapterOutput && adapterOutput.direction === "input")) {
      undoFailedPush();
      set({ pendingIncompatibleConnection: null, undoSize: undoStack.length });
      return false;
    }

    // Replacing an existing connection (#306): the invalid cable makes way for the adapter legs
    const kept = withoutReplaced(state.edges, state.bundles, pending.replaceEdgeId);
    const existingEdges = ensureUniqueEdgeIds(kept.edges);
    const newEdges: ConnectionEdge[] = [];
    // The replaced cable's details go on the leg at the end that stayed put, unless the
    // adapter plugs straight in there and only the other leg is a cable.
    const { record, keptEnd } = replacedCableRecord(state.edges, pending);
    const recordOnInput = keptEnd === "source"
      ? !adapterInput?.directAttach || !!adapterOutput?.directAttach
      : !!adapterOutput?.directAttach && !adapterInput?.directAttach;

    if (adapterInput) {
      // A strict `input` port renders as a target-only handle, but ConnectionMode.Loose
      // lets a targetHandle resolve against source handles too — so the incoming leg is
      // safe whichever direction the adapter was matched in.
      const inputHandle = adapterInput.direction === "bidirectional" ? `${adapterInput.id}-in` : adapterInput.id;
      const inputData: ConnectionData = {
        ...(recordOnInput ? record : {}),
        signalType: pending.sourcePort.signalType,
        ...(!areConnectorsCompatible(pending.sourcePort.connectorType, adapterInput.connectorType) ? { connectorMismatch: true } : {}),
        ...(adapterInput.directAttach ? { directAttach: true } : {}),
      };
      newEdges.push({
        id: nextEdgeId([...existingEdges, ...newEdges]),
        source: pending.connection.source,
        target: adapterId,
        sourceHandle: pending.connection.sourceHandle,
        targetHandle: inputHandle,
        data: inputData,
        style: {
          stroke: resolveEdgeStroke(inputData),
          strokeWidth: adapterInput.directAttach ? 1 : 2,
        },
      });
    }

    if (adapterOutput) {
      const outputHandle = adapterOutput.direction === "bidirectional" ? `${adapterOutput.id}-out` : adapterOutput.id;
      const outputData: ConnectionData = {
        ...(recordOnInput ? {} : record),
        signalType: pending.targetPort.signalType,
        ...(!areConnectorsCompatible(adapterOutput.connectorType, pending.targetPort.connectorType) ? { connectorMismatch: true } : {}),
        ...(adapterOutput.directAttach ? { directAttach: true } : {}),
      };
      // Always drawn adapter → device: the reversed flip above guarantees the adapter
      // side is a source-type handle, and the device end resolves under
      // ConnectionMode.Loose whatever its direction (target handles fall back to
      // source bounds). One inbound and one outbound leg is also the shape the
      // hide-adapters virtual-edge builder collapses.
      newEdges.push({
        id: nextEdgeId([...existingEdges, ...newEdges]),
        source: adapterId,
        target: pending.connection.target,
        sourceHandle: outputHandle,
        targetHandle: pending.connection.targetHandle,
        data: outputData,
        style: {
          stroke: resolveEdgeStroke(outputData),
          strokeWidth: adapterOutput.directAttach ? 1 : 2,
        },
      });
    }

    const updatedNodes = renumberNodes([...state.nodes, adapterNode]);
    set({
      nodes: existingEdges === state.edges
        ? updatedNodes
        : reconcileBundleNodes(
            reconcileWaypointNodes(updatedNodes, [...existingEdges, ...newEdges]),
            [...existingEdges, ...newEdges],
            kept.bundles,
          ),
      edges: [...existingEdges, ...newEdges],
      bundles: kept.bundles,
      pendingIncompatibleConnection: null,
    });
    get().saveToLocalStorage();
    warnNewExclusiveConflicts(state.edges);
    return true;
  },

  resolvePortEditConflict: (edgeId, action, adapterTemplate) => {
    const state = get();
    const conflicts = state.pendingPortEditConflicts;
    const conflict = conflicts?.find((c) => c.edgeId === edgeId);
    if (!conflict) return;
    const remaining = conflicts!.filter((c) => c.edgeId !== edgeId);
    const rest = remaining.length > 0 ? remaining : null;

    if (action === "adapter") {
      if (!adapterTemplate || conflict.reason === "incompatible") return;
      // Reuse the adapter auto-insert machinery: stage the pair as a pending
      // connection that replaces the invalid cable (insertAdapterBetween pushes undo).
      // insertAdapterBetween reads connectorType/signalType off the pending ports for
      // bridge resolution and leg mismatch flags, so hand it the effective face
      // connector and signal — a passthrough Port's own connectorType is not the
      // connector this cable mates with.
      set({
        pendingIncompatibleConnection: {
          connection: {
            source: conflict.source,
            target: conflict.target,
            sourceHandle: conflict.sourceHandle,
            targetHandle: conflict.targetHandle,
          },
          sourcePort: { ...conflict.sourcePort, connectorType: conflict.sourceConnector, signalType: conflict.sourceSignal },
          targetPort: { ...conflict.targetPort, connectorType: conflict.targetConnector, signalType: conflict.targetSignal },
          reason: conflict.reason,
          replaceEdgeId: conflict.edgeId,
        },
      });
      // The replace path is atomic: on failure the cable is untouched, so keep the
      // conflict listed — marked, so the dialog can say the adapter didn't fit.
      if (get().insertAdapterBetween(adapterTemplate)) {
        set({ pendingPortEditConflicts: rest });
      } else {
        set({
          pendingPortEditConflicts: conflicts!.map((c) =>
            c.edgeId === edgeId ? { ...c, adapterFailed: true } : c,
          ),
        });
      }
      return;
    }

    pushUndo({ nodes: state.nodes, edges: state.edges });
    if (action === "disconnect") {
      const { edges, bundles } = gcBundles(
        state.edges.filter((e) => e.id !== edgeId), state.bundles, bundleLeaver(state.nodes, state.autoRoute),
      );
      set({
        edges,
        bundles,
        nodes: reconcileBundleNodes(reconcileWaypointNodes(state.nodes, edges), edges, bundles),
        pendingPortEditConflicts: rest,
      });
    } else {
      // keep — flag the connection as a known mismatch so it renders as knowingly-wrong
      set({
        edges: state.edges.map((e) => {
          if (e.id !== edgeId) return e;
          const nextData: ConnectionData = {
            ...e.data!,
            signalType: conflict.sourceSignal,
            connectorMismatch: true,
          };
          return { ...e, data: nextData, style: { ...e.style, stroke: resolveEdgeStroke(nextData) } };
        }),
        pendingPortEditConflicts: rest,
      });
    }
    get().saveToLocalStorage();
  },

  resolveAllPortEditConflicts: (action) => {
    const state = get();
    const conflicts = state.pendingPortEditConflicts;
    if (!conflicts || conflicts.length === 0) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const byEdgeId = new Map(conflicts.map((c) => [c.edgeId, c]));
    if (action === "disconnect") {
      const { edges, bundles } = gcBundles(
        state.edges.filter((e) => !byEdgeId.has(e.id)), state.bundles, bundleLeaver(state.nodes, state.autoRoute),
      );
      set({
        edges,
        bundles,
        nodes: reconcileBundleNodes(reconcileWaypointNodes(state.nodes, edges), edges, bundles),
        pendingPortEditConflicts: null,
      });
    } else {
      set({
        edges: state.edges.map((e) => {
          const c = byEdgeId.get(e.id);
          if (!c) return e;
          const nextData: ConnectionData = {
            ...e.data!,
            signalType: c.sourceSignal,
            connectorMismatch: true,
          };
          return { ...e, data: nextData, style: { ...e.style, stroke: resolveEdgeStroke(nextData) } };
        }),
        pendingPortEditConflicts: null,
      });
    }
    get().saveToLocalStorage();
  },

  dismissPortEditConflicts: () => {
    set({ pendingPortEditConflicts: null });
  },

  setPrintView: (v) => { set({ printView: v }); },
  setPrintPaperId: (id) => { set({ printPaperId: id }); get().saveToLocalStorage(); },
  setPrintOrientation: (o) => { set({ printOrientation: o }); get().saveToLocalStorage(); },
  setPrintScale: (s) => { set({ printScale: Math.max(0.25, Math.min(2, s)) }); get().saveToLocalStorage(); },
  setPrintCustomWidthIn: (w) => { set({ printCustomWidthIn: Math.max(1, w) }); get().saveToLocalStorage(); },
  setPrintCustomHeightIn: (h) => { set({ printCustomHeightIn: Math.max(1, h) }); get().saveToLocalStorage(); },
  setPrintOriginOffset: (x, y) => { set({ printOriginOffsetX: x, printOriginOffsetY: y }); get().saveToLocalStorage(); },
  setPrintTitleBlockEnabled: (v) => { set({ printTitleBlockEnabled: v }); get().saveToLocalStorage(); },
  setPrintContinuationName: (v) => { set({ printContinuationName: v }); get().saveToLocalStorage(); },
  setColorKeyEnabled: (v) => { set({ colorKeyEnabled: v }); get().saveToLocalStorage(); },
  setColorKeyCorner: (c) => { set({ colorKeyCorner: c }); get().saveToLocalStorage(); },
  setColorKeyColumns: (n) => { set({ colorKeyColumns: Math.max(1, Math.min(4, n)) }); get().saveToLocalStorage(); },
  setColorKeyPage: (p) => { set({ colorKeyPage: p }); get().saveToLocalStorage(); },
  setColorKeyOverrides: (o) => { set({ colorKeyOverrides: o && Object.keys(o).length > 0 ? o : undefined }); get().saveToLocalStorage(); },
  setCableCost: (key, cost) => {
    const current = { ...get().cableCosts };
    if (cost == null || cost <= 0) { delete current[key]; } else { current[key] = cost; }
    set({ cableCosts: Object.keys(current).length > 0 ? current : undefined });
    get().saveToLocalStorage();
  },
  setRoomDistance: (roomIdA, roomIdB, distance) => {
    if (roomIdA === roomIdB) return;
    const current = { ...(get().roomDistances ?? {}) };
    const key = pairKey(roomIdA, roomIdB);
    if (distance == null || !Number.isFinite(distance) || distance <= 0) {
      delete current[key];
    } else {
      current[key] = distance;
    }
    set({ roomDistances: Object.keys(current).length > 0 ? current : undefined });
    get().saveToLocalStorage();
  },
  clearRoomDistance: (roomIdA, roomIdB) => {
    get().setRoomDistance(roomIdA, roomIdB, undefined);
  },
  setDistanceSettings: (partial) => {
    const merged: DistanceSettings = {
      ...DEFAULT_DISTANCE_SETTINGS,
      ...(get().distanceSettings ?? {}),
      ...partial,
    };
    // Clamp slack values so UI-typed garbage never propagates.
    if (!Number.isFinite(merged.slackPercent) || merged.slackPercent < 0) merged.slackPercent = 0;
    if (!Number.isFinite(merged.slackFixed) || merged.slackFixed < 0) merged.slackFixed = 0;
    set({ distanceSettings: merged });
    get().saveToLocalStorage();
  },
  setTitleBlock: (tb) => { set({ titleBlock: tb }); get().saveToLocalStorage(); },
  setTitleBlockLayout: (layout) => { set({ titleBlockLayout: layout }); get().saveToLocalStorage(); },

  setSignalColors: (colors) => {
    const overrides = getSignalColorOverrides(colors);
    set({ signalColors: overrides });
    applySignalColors(colors);
    saveSignalColors(colors);
    get().saveToLocalStorage();
  },

  setSignalLineStyles: (styles) => {
    // Only store non-solid entries
    const clean: Partial<Record<SignalType, LineStyle>> = {};
    for (const [k, v] of Object.entries(styles)) {
      if (v && v !== "solid") clean[k as SignalType] = v;
    }
    set({ signalLineStyles: Object.keys(clean).length > 0 ? clean : undefined });
    get().saveToLocalStorage();
  },

  toggleSignalTypeVisibility: (type) => {
    const current = get().hiddenSignalTypes;
    const set_ = new Set(current ? current.split(",").filter(Boolean) : []);
    if (set_.has(type)) set_.delete(type);
    else set_.add(type);
    const next = [...set_].sort().join(",");
    set({ hiddenSignalTypes: next });
    get().saveToLocalStorage();
  },

  togglePinSignalTypeVisibility: (type) => {
    const current = get().hiddenPinSignalTypes;
    const set_ = new Set(current ? current.split(",").filter(Boolean) : []);
    if (set_.has(type)) set_.delete(type);
    else set_.add(type);
    const next = [...set_].sort().join(",");
    set({ hiddenPinSignalTypes: next });
    get().saveToLocalStorage();
  },

  setHideUnconnectedPorts: (hide) => {
    set({ hideUnconnectedPorts: hide });
    get().saveToLocalStorage();
  },

  setShowPortCounts: (show) => {
    set({ showPortCounts: show });
    get().saveToLocalStorage();
  },

  setTemplateHiddenSignals: (templateId, hidden) => {
    const current = get().templateHiddenSignals;
    if (hidden.length === 0) {
      const { [templateId]: _, ...rest } = current;
      set({ templateHiddenSignals: rest });
    } else {
      set({ templateHiddenSignals: { ...current, [templateId]: hidden } });
    }
    get().saveToLocalStorage();
  },

  setReportLayout: (key, layout) => {
    set({ reportLayouts: { ...get().reportLayouts, [key]: layout } });
    get().saveToLocalStorage();
  },

  updateDocumentType: (kind, def) => {
    const key = kind === "signal" ? "signals" : kind === "connector" ? "connectors" : "deviceTypes";
    const docTypes = get().documentTypes;
    const list = (docTypes[key] ?? []) as { id: string }[];
    if (!list.some((d) => d.id === def.id)) return;
    const next = normalizeTypeDefs({ ...docTypes, [key]: list.map((d) => (d.id === def.id ? def : d)) });
    set({ documentTypes: next });
    get().saveToLocalStorage();
  },

  setReportHiddenColumns: (tableId, columnIds) => {
    const next = { ...get().reportHiddenColumns };
    if (columnIds) next[tableId] = columnIds;
    else delete next[tableId];
    set({ reportHiddenColumns: next });
    get().saveToLocalStorage();
  },

  setGlobalReportHeaderLayout: (layout) => {
    set({ globalReportHeaderLayout: layout });
    get().saveToLocalStorage();
  },
  setGlobalReportFooterLayout: (layout) => {
    set({ globalReportFooterLayout: layout });
    get().saveToLocalStorage();
  },

  setEdgeHitboxSize: (size) => {
    set({ edgeHitboxSize: size });
    get().saveToLocalStorage();
  },

  showAllSignalTypes: () => {
    set({ hiddenSignalTypes: "", hiddenPinSignalTypes: "" });
    get().saveToLocalStorage();
  },

  setTemplatePreset: (templateId, preset) => {
    const current = get().templatePresets;
    if (preset === null) {
      const { [templateId]: _, ...rest } = current;
      set({ templatePresets: rest });
    } else {
      set({ templatePresets: { ...current, [templateId]: preset } });
    }
    get().saveToLocalStorage();
  },

  toggleFavoriteTemplate: (templateKey) => {
    const current = get().favoriteTemplates;
    const next = current.includes(templateKey)
      ? current.filter((k) => k !== templateKey)
      : [...current, templateKey];
    set({ favoriteTemplates: next });
    get().saveToLocalStorage();
  },

  setScrollConfig: (v) => {
    set({ scrollConfig: v });
    get().saveToLocalStorage();
  },

  setCableNamingScheme: (v) => {
    set({ cableNamingScheme: v });
    get().saveToLocalStorage();
  },

  setCableIdDigits: (v) => {
    set({ cableIdDigits: normalizeCableIdDigits(v) });
    get().saveToLocalStorage();
  },

  setCableIdPrefix: (signalType, prefix) => {
    const next = { ...get().cableIdPrefixes };
    const p = normalizeCableIdPrefix(prefix);
    if (p) next[signalType] = p;
    else delete next[signalType];
    set({ cableIdPrefixes: next });
    get().saveToLocalStorage();
  },

  renumberAllCableIds: () => {
    const state = get();
    const plan = planCableRenumber(state.nodes, state.edges, cableNamingOptions(state));
    if (plan.assign.size === 0 && plan.clear.length === 0) return [];
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const clear = new Set(plan.clear);
    set({
      edges: state.edges.map((e) => {
        const to = plan.assign.get(e.id);
        if (to !== undefined && e.data) return { ...e, data: { ...e.data, cableId: to } };
        if (clear.has(e.id) && e.data) {
          const { cableId: _drop, ...rest } = e.data;
          void _drop;
          return { ...e, data: rest as typeof e.data };
        }
        return e;
      }),
    });
    get().recomputeCableIds();
    get().saveToLocalStorage();
    return plan.changes;
  },

  setCableIdSequentialPrefix: (v) => {
    set({ cableIdSequentialPrefix: normalizeCableIdPrefix(v) ?? CABLE_ID_SEQUENTIAL_PREFIX_DEFAULT });
    get().saveToLocalStorage();
  },

  setLabelCase: (mode) => {
    const state = get();
    set({ labelCase: mode });
    // Case changes label widths, so every fit-width device may resize (#418). The label
    // case is a preference, not an undoable edit, so the re-anchor isn't one either.
    settleFitWidthChanges(state.nodes, state.labelCase);
    get().saveToLocalStorage();
  },

  setPanMode: (mode) => {
    set({ panMode: mode });
    get().saveToLocalStorage();
  },

  setCurrency: (code) => {
    set({ currency: code });
    get().saveToLocalStorage();
  },

  setProjectStatus: (status) => {
    set({ status });
    get().saveToLocalStorage();
  },

  setShowLineJumps: (show) => {
    set({ showLineJumps: show });
    get().saveToLocalStorage();
  },

  setShowMinimap: (show) => {
    // Persisted to localStorage (editor preference), not the schematic file. (#210)
    try { localStorage.setItem(MINIMAP_PREF_KEY, show ? "1" : "0"); } catch { /* ignore */ }
    set({ showMinimap: show });
  },

  setMcpBridgeEnabled: (enabled) => {
    try { localStorage.setItem(MCP_ENABLED_KEY, enabled ? "1" : "0"); } catch { /* ignore */ }
    set({ mcpBridgeEnabled: enabled });
  },
  setMcpBridgeToken: (token) => {
    try { localStorage.setItem(MCP_TOKEN_KEY, token); } catch { /* ignore */ }
    set({ mcpBridgeToken: token });
  },
  setMcpEditLockedRooms: (allowed) => {
    try { localStorage.setItem(MCP_EDIT_LOCKED_ROOMS_KEY, allowed ? "1" : "0"); } catch { /* ignore */ }
    set({ mcpEditLockedRooms: allowed });
  },
  setMcpBridgePort: (port) => {
    try { localStorage.setItem(MCP_PORT_KEY, String(port)); } catch { /* ignore */ }
    set({ mcpBridgePort: port });
  },

  setShowFacePlateDetail: (show) => {
    set({ showFacePlateDetail: show });
    get().saveToLocalStorage();
  },

  setShowConnectionLabels: (show) => {
    set({ showConnectionLabels: show, showCableIdLabels: show });
    get().saveToLocalStorage();
  },

  setShowCableIdLabels: (show) => {
    set({ showCableIdLabels: show, showConnectionLabels: show });
    get().saveToLocalStorage();
  },

  setShowCustomLabels: (show) => {
    set({ showCustomLabels: show });
    get().saveToLocalStorage();
  },

  setShowCableLengthLabels: (show) => {
    set({ showCableLengthLabels: show });
    get().saveToLocalStorage();
  },

  setShowPortAddresses: (show) => {
    set({ showPortAddresses: show });
    get().saveToLocalStorage();
  },

  setCableIdGap: (gap) => {
    set({ cableIdGap: gap });
    get().saveToLocalStorage();
  },

  setCableIdMidOffset: (offset) => {
    set({ cableIdMidOffset: offset });
    get().saveToLocalStorage();
  },

  setCableIdLabelMode: (mode) => {
    set({ cableIdLabelMode: mode });
    get().saveToLocalStorage();
  },

  setStubLabelShowArrow: (show) => {
    set({ stubLabelShowArrow: show });
    get().saveToLocalStorage();
  },

  setStubLabelShowPort: (show) => {
    set({ stubLabelShowPort: show });
    get().saveToLocalStorage();
  },

  setStubLabelShowRoom: (show) => {
    set({ stubLabelShowRoom: show });
    get().saveToLocalStorage();
  },

  setStubLabelPageMode: (mode) => {
    set({ stubLabelPageMode: mode });
    get().saveToLocalStorage();
  },

  setUseShortNames: (use) => {
    set({ useShortNames: use });
    get().saveToLocalStorage();
  },

  setWrapDeviceLabels: (wrap) => {
    set({ wrapDeviceLabels: wrap });
    get().saveToLocalStorage();
  },

  // The app-level default header color is an editor preference, so it goes to
  // localStorage rather than into the schematic file (#354). Neither setter touches
  // existing devices — the color is stamped at placement, not resolved at paint time.
  setAppDefaultDeviceHeaderColor: (color) => {
    const normalized = normalizeHeaderColor(color);
    set({ appDefaultDeviceHeaderColor: normalized });
    saveAppDefaultHeaderColor(normalized);
  },

  setDefaultDeviceHeaderColor: (color) => {
    set({ defaultDeviceHeaderColor: normalizeHeaderColor(color) });
    get().saveToLocalStorage();
  },

  // Same split as the header color: the app preference is an editor preference kept in
  // localStorage, the project override is document data. Neither touches existing tags —
  // the mode is stamped when a connection is stubbed (#377).
  setAppDefaultStubLabelMode: (mode) => {
    const normalized = normalizeStubLabelMode(mode) ?? DEFAULT_STUB_LABEL_MODE;
    set({ appDefaultStubLabelMode: normalized });
    saveAppDefaultStubLabelMode(normalized);
  },

  setDefaultStubLabelMode: (mode) => {
    set({ defaultStubLabelMode: normalizeStubLabelMode(mode) });
    get().saveToLocalStorage();
  },

  recomputeCableIds: () => {
    const state = get();
    const rows = computeCableSchedule(state.nodes, state.edges, cableNamingOptions(state));
    const map: Record<string, string> = {};
    for (const r of rows) {
      if (map[r.edgeId]) continue;                // patched edges emit N segment rows — first wins
      map[r.edgeId] = r.baseCableId ?? r.cableId; // persist/display the BASE id, never a suffixed segment id
    }
    // Mirror cable IDs to the partner stub-leg edge so both halves render the same
    // cable label. The schedule emits one row per logical connection (source-side leg);
    // the target-side leg shares the same cable ID via linkedConnectionId.
    const linkById = new Map<string, string>();
    const idsByLink = new Map<string, string[]>();
    for (const e of state.edges) {
      const link = e.data?.linkedConnectionId;
      if (!link) continue;
      linkById.set(e.id, link);
      const list = idsByLink.get(link) ?? [];
      list.push(e.id);
      idsByLink.set(link, list);
    }
    for (const e of state.edges) {
      if (map[e.id]) continue;
      const link = linkById.get(e.id);
      if (!link) continue;
      const partners = idsByLink.get(link) ?? [];
      for (const pid of partners) {
        if (map[pid]) { map[e.id] = map[pid]; break; }
      }
    }
    // Persist generated IDs onto the edges themselves. Cable IDs are PERMANENT once
    // assigned — users print labels and reference them in pull sheets — so they ride
    // the save file (edge.data.cableId) instead of being re-derived per session.
    // Only edges MISSING an ID are written (stored/user-set IDs are never touched),
    // so this is a no-op on every run after the first and can't loop the App effect
    // that calls it. Not undo-tracked: assignment is derived bookkeeping, not an edit.
    let persisted = false;
    const edges = state.edges.map((e) => {
      const id = map[e.id];
      if (!id || !e.data || e.data.cableId) return e;
      persisted = true;
      return { ...e, data: { ...e.data, cableId: id } };
    });
    if (persisted) {
      set({ cableIdMap: map, edges });
      get().saveToLocalStorage();
    } else {
      set({ cableIdMap: map });
    }
  },

  setPatchAssignEdge: (edgeId) => set({ patchAssignEdgeId: edgeId }),
  setPatchTracedEdge: (edgeId) => set({ patchTracedEdgeId: edgeId }),

  addEdgePatchHop: (edgeId, hop) => {
    const state = get();
    const edge = state.edges.find((e) => e.id === edgeId);
    if (!edge?.data) return false;
    const occ = getPanelOccupancy(state.nodes, state.edges);
    if (!isPortAvailable(occ, hop.panelNodeId, hop.portId)) return false;
    const panel = state.nodes.find((n) => n.id === hop.panelNodeId);
    if (panel?.type !== "device") return false;
    // Occupancy (the availability source of truth) only tracks panels and wall plates —
    // a passthrough port on any other device would never surface in views/schedules.
    if (!isPatchPoint(panel.data as DeviceData)) return false;
    const port = (panel.data as DeviceData).ports.find((p) => p.id === hop.portId);
    if (!port || port.direction !== "passthrough") return false;

    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      edges: state.edges.map((e) => {
        if (e.id !== edgeId) return e;
        const data = { ...e.data!, patchHops: [...(e.data!.patchHops ?? []), hop] };
        // Hop list changed → per-segment override indices are stale. Drop them.
        delete (data as Record<string, unknown>).patchSegments;
        return { ...e, data };
      }),
      undoSize: undoStack.length,
      redoSize: 0,
    });
    get().saveToLocalStorage();
    return true;
  },

  clearEdgePatchHops: (edgeId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      edges: state.edges.map((e) => {
        if (e.id !== edgeId || !e.data) return e;
        const data = { ...e.data };
        delete (data as Record<string, unknown>).patchHops;
        delete (data as Record<string, unknown>).patchSegments;
        return { ...e, data };
      }),
      undoSize: undoStack.length,
      redoSize: 0,
    });
    get().saveToLocalStorage();
  },

  setPatchSegmentOverride: (edgeId, segIndex, patch) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      edges: state.edges.map((e) => {
        if (e.id !== edgeId || !e.data) return e;
        return { ...e, data: { ...e.data, patchSegments: withSegmentOverride(e.data.patchSegments, segIndex, patch) } };
      }),
      undoSize: undoStack.length,
      redoSize: 0,
    });
    get().saveToLocalStorage();
  },

  addOffCanvasPanel: (template) => {
    // Reuse addDevice for port cloning / presets / numbering, then mark the node
    // off-canvas. Parked above the top-left of existing content so the minZoom
    // bounds aren't skewed far from the drawing.
    const before = get();
    let anchor = { x: 0, y: 0 };
    for (const n of before.nodes) {
      if (n.type !== "device") continue;
      anchor = { x: Math.min(anchor.x, n.position.x), y: Math.min(anchor.y, n.position.y) };
    }
    get().addDevice(template, { x: anchor.x, y: anchor.y - 400 });
    const after = get();
    const newNode = after.nodes[after.nodes.length - 1];
    set({
      nodes: after.nodes.map((n): SchematicNode =>
        n.id === newNode.id && n.type === "device"
          ? { ...n, hidden: true, data: { ...n.data, offCanvas: true } }
          : n,
      ),
    });
    get().saveToLocalStorage();
    return newNode.id;
  },

  setPanelOffCanvas: (nodeId, offCanvas) => {
    const state = get();
    const node = state.nodes.find((n) => n.id === nodeId);
    if (node?.type !== "device") return false;
    if (offCanvas) {
      // A physically wired panel must stay on canvas — its edges have nowhere to land.
      const wired = state.edges.some((e) => e.source === nodeId || e.target === nodeId);
      if (wired) return false;
    }
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      nodes: state.nodes.map((n): SchematicNode =>
        n.id === nodeId && n.type === "device"
          ? { ...n, hidden: offCanvas, data: { ...n.data, offCanvas: offCanvas || undefined } }
          : n,
      ),
      undoSize: undoStack.length,
      redoSize: 0,
    });
    get().saveToLocalStorage();
    return true;
  },

  addPatchPanelPage: () => {
    const state = get();
    const existing = state.pages.find((p) => p.type === "patch-panel");
    if (existing) {
      set({ activePage: existing.id });
      return existing.id;
    }
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const page: PatchPanelViewPage = { id: "patchbay-1", label: "Patch Bay", type: "patch-panel" };
    set({ pages: [...state.pages, page], activePage: page.id, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
    return page.id;
  },

  removePatchPanelPage: (pageId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const pages = state.pages.filter((p) => p.id !== pageId);
    const activePage = state.activePage === pageId ? "schematic" : state.activePage;
    // The page is gone — its assign/trace state has nothing left to point at.
    set({ pages, activePage, patchAssignEdgeId: null, patchTracedEdgeId: null, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
  },

  renamePatchPanelPage: (pageId, label) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      pages: state.pages.map((p) => (p.id === pageId ? { ...p, label } : p)),
      undoSize: undoStack.length,
      redoSize: 0,
    });
    get().saveToLocalStorage();
  },

  exportCustomTemplates: () => {
    return structuredClone(get().customTemplates);
  },

  pendingPlacedUpdate: null,
  dismissPlacedUpdate: () => set({ pendingPlacedUpdate: null }),

  confirmPlacedUpdate: () => {
    const pending = get().pendingPlacedUpdate;
    set({ pendingPlacedUpdate: null });
    const result = { updated: 0, kept: [] as KeptPorts[], rackClashes: [] as string[], toReview: 0 };
    if (!pending || pending.docSeq !== get().docSeq) return result;
    const before = get().nodes;
    const byId = new Map(pending.replaced.map((r) => [r.template.id!, r]));
    runAsSingleUndoStep([...byId.keys()], (id) => {
      const { previous, template } = byId.get(id)!;
      const old = get().nodes;
      const targets = placedToUpdate(old, get().edges, byId.get(id)!);
      if (targets.length === 0) return;
      const oldVersions = new Map(targets
        .filter((n) => leavesDifferences(n.data, template, n.id, get().edges, previous))
        .map((n) => [n.id, n.data.templateVersion]));
      set({
        nodes: renumberNodes(old.map((n) =>
          n.type === "device" && (n.data as DeviceData).templateId === id
            ? ({ ...n, data: renamedWithTemplate(n.data as DeviceData, previous, template) } as DeviceNode)
            : n)),
      });
      settleFitWidthChanges(old);
      result.kept.push(...get().propagateTemplateToInstances(id, template, undefined, previous).kept);
      result.updated += targets.length;
      result.toReview += oldVersions.size;
      if (oldVersions.size > 0) {
        // Not marked current, so that the device editor offers the rest.
        set({
          nodes: get().nodes.map((n) => oldVersions.has(n.id)
            ? ({ ...n, data: { ...n.data, templateVersion: oldVersions.get(n.id) } } as DeviceNode)
            : n),
        });
        get().saveToLocalStorage();
      }
    });
    const deviceIn = (nodes: SchematicNode[]) => {
      const nodeById = new Map(nodes.map((n) => [n.id, n]));
      return (id: string) => nodeById.get(id)?.data as DeviceData | undefined;
    };
    result.rackClashes = rackHeightClashes(get().pages, deviceIn(before), deviceIn(get().nodes));
    return result;
  },

  previewTemplateImport: (templates) =>
    mergeTemplates(withStoredCustomTemplates(get().customTemplates), templates, false).counts,

  importCustomTemplates: (templates, customTypes, replaceExisting = false) => {
    // An archive's own types join the library first, so its templates render right away.
    if (customTypes) importUserTypes(customTypes);
    const existing = withStoredCustomTemplates(get().customTemplates);
    const { merged, added, replaced, counts } = mergeTemplates(existing, templates, replaceExisting);
    if (added.length > 0 || (replaceExisting && counts.changed > 0)) {
      const order = [...withStoredCustomTemplateOrder(get().customTemplateOrder), ...added.map((t) => templateKey(t))];
      set({ customTemplates: merged, customTemplateOrder: order });
      saveCustomTemplates(merged);
      saveCustomTemplateMeta({ groups: get().customTemplateGroups, order, groupAssignments: get().customTemplateGroupAssignments });
    }
    const { nodes, edges, docSeq } = get();
    const count = replaced.reduce((sum, r) => sum + placedToUpdate(nodes, edges, r).length, 0);
    set({ pendingPlacedUpdate: count > 0 ? { replaced, count, docSeq } : null });
    return counts;
  },

  setCloudSchematicId: (id) => { set({ cloudSchematicId: id }); get().saveToLocalStorage(); },
  setCloudSavedAt: (ts) => { set({ cloudSavedAt: ts }); get().saveToLocalStorage(); },
  setFileHandle: (handle) => set({ fileHandle: handle }),

  adoptLocalFile: (handle) => {
    const name = handle.name.replace(/\.json$/i, "");
    set({
      fileHandle: handle,
      // Only rename when the filename yields a non-empty name (e.g. not ".json").
      ...(name ? { schematicName: name } : {}),
      // A local file is now the document of record — drop any cloud link so
      // Ctrl+S writes to the file rather than the previously-linked cloud copy.
      cloudSchematicId: null,
      cloudSavedAt: null,
    });
    get().saveToLocalStorage();
  },

  setIsOnline: (online) => set({ isOnline: online }),

  // Toasts
  toasts: [],
  addToast: (message, type, durationMs) => {
    const id = uniqueId("toast");
    set((s) => ({ toasts: [...s.toasts, { id, message, type }] }));
    const duration = durationMs ?? (type === "error" ? 8000 : 5000);
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, duration);
  },
  removeToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  // ── Rack builder actions ──────────────────────────────────────────

  setActivePage: (pageId) => {
    const state = get();
    // Assign/trace state is scoped to the Patch Bay page, so drop it on the way out.
    // This lives here rather than in a PatchPanelRenderer unmount cleanup because
    // StrictMode double-invokes effects (mount → cleanup → mount), and that cleanup
    // wiped an arm set moments earlier by "Patch via Panel..." on the schematic.
    const target = state.pages.find((p) => p.id === pageId);
    // A selection made on one tab can be out of sight on the next, where Delete would still
    // act on it. Only room tabs hide anything.
    if (pageId !== state.activePage && (roomOfPage(pageId) !== null || roomOfPage(state.activePage) !== null)) {
      set({
        nodes: state.nodes.some((n) => n.selected) ? state.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)) : state.nodes,
        edges: state.edges.some((e) => e.selected) ? state.edges.map((e) => (e.selected ? { ...e, selected: false } : e)) : state.edges,
      });
    }
    set(target?.type === "patch-panel"
      ? { activePage: pageId }
      : { activePage: pageId, patchAssignEdgeId: null, patchTracedEdgeId: null });
  },

  addRackPage: (label) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const id = nextRackPageId();
    const page: RackElevationPage = { id, label, type: "rack-elevation", racks: [], placements: [], accessories: [] };
    set({ pages: [...state.pages, page], activePage: id, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
    return id;
  },

  removeRackPage: (pageId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const pages = state.pages.filter((p) => p.id !== pageId);
    const activePage = state.activePage === pageId ? "schematic" : state.activePage;
    set({ pages, activePage, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
  },

  renameRackPage: (pageId, label) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({ pages: state.pages.map((p) => p.id === pageId ? { ...p, label } : p), undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
  },

  addRack: (pageId, rackData) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const id = nextRackId();
    const rack: RackData = { ...rackData, id };
    set({
      pages: mapElevationPage(state.pages, pageId, (p) => ({ ...p, racks: [...p.racks, rack] })),
      undoSize: undoStack.length, redoSize: 0,
    });
    get().saveToLocalStorage();
    return id;
  },

  removeRack: (pageId, rackId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    // Find the rack's linked room before removing, so we can clear the backpointer
    const srcPage = state.pages.find((p) => p.id === pageId && p.type === "rack-elevation") as RackElevationPage | undefined;
    const linkedRoomId = srcPage?.racks.find((r) => r.id === rackId)?.linkedRoomId;
    const updatedPages = mapElevationPage(state.pages, pageId, (p) => ({
      ...p,
      racks: p.racks.filter((r) => r.id !== rackId),
      placements: p.placements.filter((pl) => pl.rackId !== rackId),
      accessories: p.accessories.filter((a) => a.rackId !== rackId),
    }));
    set({ pages: updatedPages, undoSize: undoStack.length, redoSize: 0 });
    // Clear the backpointer on the linked room node
    if (linkedRoomId) {
      set({
        nodes: get().nodes.map((n) =>
          n.id === linkedRoomId && n.type === "room"
            ? { ...n, data: { ...n.data, linkedRackPageId: undefined, linkedRackId: undefined } }
            : n
        ),
      });
    }
    get().saveToLocalStorage();
  },

  updateRack: (pageId, rackId, patch) => {
    const state = get();
    set({
      pages: mapElevationPage(state.pages, pageId, (p) => ({
        ...p,
        racks: p.racks.map((r) => r.id === rackId ? { ...r, ...patch } : r),
      })),
    });
    get().saveToLocalStorage();
  },

  addRackPlacement: (pageId, placementData) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const id = nextPlacementId();
    const placement: RackDevicePlacement = { ...placementData, id };
    set({
      pages: mapElevationPage(state.pages, pageId, (p) => ({ ...p, placements: [...p.placements, placement] })),
      undoSize: undoStack.length, redoSize: 0,
    });
    get().saveToLocalStorage();
    return id;
  },

  addPlacementSmart: (pageId, rackId, deviceNodeId, uPosition, face, preferredHalfRackSide, markShelfCreatedByBridge) => {
    const state = get();
    const page = state.pages.find((p) => p.id === pageId && p.type === "rack-elevation") as RackElevationPage | undefined;
    if (!page) return { ok: false, reason: "no-page" };
    const rack = page.racks.find((r) => r.id === rackId);
    if (!rack) return { ok: false, reason: "no-page" };
    const device = state.nodes.find((n) => n.id === deviceNodeId)?.data as DeviceData | undefined;
    if (!device) return { ok: false, reason: "no-device" };

    const form = inferRackForm(device);

    if (form === "oversize") {
      return { ok: false, reason: "oversize" };
    }

    if (form === "shelf-only") {
      // Atomic shelf + placement: one undo entry covers both.
      pushUndo({ nodes: state.nodes, edges: state.edges });
      const shelfId = nextAccessoryId();
      const placementId = nextPlacementId();
      const innerWMm = shelfInnerWidthMm();
      const shelf: RackAccessory = {
        id: shelfId,
        rackId,
        type: "shelf",
        uPosition,
        heightU: 1,
        face,
        // Bridge-created shelves are stamped with the placement they were made for, atomically
        // here (same set/pushUndo) so there is no window where the shelf persists unflagged.
        // Editor drag-drop passes no flag, so user-created shelves stay unmarked.
        bridgeCreatedForPlacementId: markShelfCreatedByBridge ? placementId : undefined,
      };
      const newW = device.widthMm ?? innerWMm;
      // Center on the shelf when there's room; otherwise pin to the left rail.
      const centeredX = Math.max(0, (innerWMm - newW) / 2);
      const placement: RackDevicePlacement = {
        id: placementId,
        rackId,
        deviceNodeId,
        uPosition,
        face,
        mountedOnShelfId: shelfId,
        shelfOffsetMm: { x: centeredX, y: 0 },
      };
      set({
        pages: mapElevationPage(state.pages, pageId, (p) => ({
          ...p,
          accessories: [...p.accessories, shelf],
          placements: [...p.placements, placement],
        })),
        undoSize: undoStack.length, redoSize: 0,
      });
      get().saveToLocalStorage();
      return { ok: true, placementId, shelfId };
    }

    if (form === "half") {
      // Honor cursor-side preference when free; otherwise flip to the other side.
      // Falls back to "left first" if no preference was supplied (legacy callers).
      const sideTaken = (side: "left" | "right") => page.placements.some((p) =>
        p.rackId === rackId && p.face === face && !p.mountedOnShelfId
        && p.halfRackSide === side
        && p.uPosition === uPosition
      );
      const preferred: "left" | "right" = preferredHalfRackSide ?? "left";
      const other: "left" | "right" = preferred === "left" ? "right" : "left";
      const halfRackSide: "left" | "right" = sideTaken(preferred) ? other : preferred;
      pushUndo({ nodes: state.nodes, edges: state.edges });
      const id = nextPlacementId();
      const placement: RackDevicePlacement = { id, rackId, deviceNodeId, uPosition, face, halfRackSide };
      set({
        pages: mapElevationPage(state.pages, pageId, (p) => ({ ...p, placements: [...p.placements, placement] })),
        undoSize: undoStack.length, redoSize: 0,
      });
      get().saveToLocalStorage();
      return { ok: true, placementId: id };
    }

    // full / unknown — direct placement, current behavior
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const id = nextPlacementId();
    const placement: RackDevicePlacement = { id, rackId, deviceNodeId, uPosition, face };
    set({
      pages: mapElevationPage(state.pages, pageId, (p) => ({ ...p, placements: [...p.placements, placement] })),
      undoSize: undoStack.length, redoSize: 0,
    });
    get().saveToLocalStorage();
    return { ok: true, placementId: id };
  },

  removeRackPlacement: (pageId, placementId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      pages: mapElevationPage(state.pages, pageId, (p) => ({ ...p, placements: p.placements.filter((pl) => pl.id !== placementId) })),
      undoSize: undoStack.length, redoSize: 0,
    });
    get().saveToLocalStorage();
  },

  updateRackPlacement: (pageId, placementId, patch) => {
    const state = get();
    // A user editing/moving a shelf-mounted device adopts/detaches the shelves involved, so
    // drop bridge auto-cleanup provenance on BOTH: the shelf this placement was the bridge's
    // original occupant of (source detach), AND any shelf it is being (re)mounted onto via a
    // cross-shelf drag (destination adoption — the user just put a device on it). Same single
    // chokepoint + non-undoing caveat as updateRackAccessory.
    const destShelfId = patch.mountedOnShelfId;
    set({
      pages: mapElevationPage(state.pages, pageId, (p) => ({
        ...p,
        placements: p.placements.map((pl) => pl.id === placementId ? { ...pl, ...patch } : pl),
        accessories: p.accessories.map((a) =>
          (a.bridgeCreatedForPlacementId === placementId || (destShelfId != null && a.id === destShelfId))
            ? { ...a, bridgeCreatedForPlacementId: undefined }
            : a),
      })),
    });
    get().saveToLocalStorage();
  },

  addRackAccessory: (pageId, accessoryData) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const id = nextAccessoryId();
    const accessory: RackAccessory = { ...accessoryData, id };
    set({
      pages: mapElevationPage(state.pages, pageId, (p) => ({ ...p, accessories: [...p.accessories, accessory] })),
      undoSize: undoStack.length, redoSize: 0,
    });
    get().saveToLocalStorage();
    return id;
  },

  removeRackAccessory: (pageId, accessoryId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      pages: mapElevationPage(state.pages, pageId, (p) => ({ ...p, accessories: p.accessories.filter((a) => a.id !== accessoryId) })),
      undoSize: undoStack.length, redoSize: 0,
    });
    get().saveToLocalStorage();
  },

  updateRackAccessory: (pageId, accessoryId, patch) => {
    const state = get();
    set({
      pages: mapElevationPage(state.pages, pageId, (p) => ({
        ...p,
        // Any user edit (rename/resize/depth/move) marks the shelf as adopted, so the MCP
        // bridge will never auto-remove it. Clearing bridgeCreatedForPlacementId here is the
        // single chokepoint for that (all editor shelf-edit paths route through this action;
        // the bridge never calls it). NOTE: like the rest of updateRackAccessory this does not
        // pushUndo, so the provenance clear is not reverted by undo — acceptable because it
        // only ever loosens auto-cleanup (an un-adopted shelf can still be removed manually).
        accessories: p.accessories.map((a) => a.id === accessoryId ? { ...a, ...patch, bridgeCreatedForPlacementId: undefined } : a),
      })),
    });
    get().saveToLocalStorage();
  },

  removeRackAccessoryWithOccupants: (pageId, accessoryId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      pages: mapElevationPage(state.pages, pageId, (p) => ({
        ...p,
        accessories: p.accessories.filter((a) => a.id !== accessoryId),
        // Drop occupant placements — devices remain in the schematic, return to unracked pool
        placements: p.placements.filter((pl) => pl.mountedOnShelfId !== accessoryId),
      })),
      undoSize: undoStack.length, redoSize: 0,
    });
    get().saveToLocalStorage();
  },

  addShelfMountedDevice: (pageId, shelfId, deviceNodeId) => {
    const state = get();
    const page = state.pages.find((p) => p.id === pageId && p.type === "rack-elevation") as RackElevationPage | undefined;
    if (!page) return null;
    const shelf = page.accessories.find((a) => a.id === shelfId);
    if (!shelf || shelf.type !== "shelf") return null;
    const newDevice = state.nodes.find((n) => n.id === deviceNodeId)?.data as DeviceData | undefined;
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const id = nextPlacementId();

    // Auto-place: walk row by row from y=0 upward. On each row, push past occupants
    // whose y range intersects [rowY, rowY + newH]. If the device fits horizontally
    // there, drop it. Otherwise hop above the tallest occupant on that row and retry.
    // Lets users keep stacking small devices when the bottom row is full.
    const innerWidthMm = shelfInnerWidthMm();
    const newW = newDevice?.widthMm ?? innerWidthMm;
    const newH = newDevice?.heightMm ?? 44.45;
    const GAP = 4;
    const MAX_ROWS = 8;
    const occupants = page.placements.filter((pl) => pl.mountedOnShelfId === shelfId);
    let rowY = 0;
    let nextX = 0;
    for (let attempt = 0; attempt < MAX_ROWS; attempt++) {
      let attemptX = 0;
      let rowCeiling = rowY;
      for (const occ of occupants) {
        const dd = state.nodes.find((n) => n.id === occ.deviceNodeId)?.data as DeviceData | undefined;
        if (!dd) continue;
        const { wMm: ow, hMm: oh } = shelfFootprintMm(occ, dd);
        const ox = occ.shelfOffsetMm?.x ?? 0;
        const oy = occ.shelfOffsetMm?.y ?? 0;
        if (oy < rowY + newH && oy + oh > rowY) {
          attemptX = Math.max(attemptX, ox + ow + GAP);
          rowCeiling = Math.max(rowCeiling, oy + oh);
        }
      }
      if (attemptX + newW <= innerWidthMm + 0.5) {
        nextX = attemptX;
        break;
      }
      // Row full — hop above the tallest occupant and try again.
      rowY = rowCeiling + GAP;
    }
    const offset = { x: nextX, y: rowY };

    const placement: RackDevicePlacement = {
      id,
      rackId: shelf.rackId,
      deviceNodeId,
      uPosition: shelf.uPosition,
      face: shelf.face,
      mountedOnShelfId: shelfId,
      shelfOffsetMm: offset,
    };
    set({
      pages: mapElevationPage(state.pages, pageId, (p) => ({
        ...p,
        placements: [...p.placements, placement],
        // A user manually stacking a device onto this shelf adopts it — drop the bridge's
        // auto-cleanup provenance so the shelf is never auto-removed out from under them.
        accessories: p.accessories.map((a) => a.id === shelfId ? { ...a, bridgeCreatedForPlacementId: undefined } : a),
      })),
      undoSize: undoStack.length, redoSize: 0,
    });
    get().saveToLocalStorage();
    return id;
  },

  isRackSlotAvailable: (pageId, rackId, uPosition, heightU, face, halfRackSide, excludePlacementId, excludeAccessoryId) => {
    const state = get();
    const page = state.pages.find((p) => p.id === pageId && p.type === "rack-elevation") as RackElevationPage | undefined;
    if (!page) return false;
    const rack = page.racks.find((r) => r.id === rackId);
    if (!rack) return false;

    return isRackRunFree(
      page,
      rack,
      (id) => state.nodes.find((n) => n.id === id)?.data as DeviceData | undefined,
      { uPosition, heightU, face, halfRackSide },
      { placementId: excludePlacementId, accessoryId: excludeAccessoryId },
    );
  },

  placeDevicesInRack: (pageId, placements) => {
    const byDevice = new Map(placements.map((p) => [p.deviceNodeId, p]));
    runAsSingleUndoStep([...byDevice.keys()], (id) => {
      const p = byDevice.get(id)!;
      get().addPlacementSmart(pageId, p.rackId, id, p.uPosition, p.face, p.halfRackSide);
    });
  },

  setRackedDeviceHeight: (pageId, placementId, heightU) => {
    const state = get();
    const elevationPages = state.pages.filter((p): p is RackElevationPage => p.type === "rack-elevation");
    const deviceNodeId = elevationPages.find((p) => p.id === pageId)
      ?.placements.find((pl) => pl.id === placementId)?.deviceNodeId;
    const device = state.nodes.find((n) => n.id === deviceNodeId)?.data as DeviceData | undefined;
    if (!deviceNodeId || !device) return { ok: false, message: "Device not found" };
    if (!Number.isInteger(heightU) || heightU < 1) {
      return { ok: false, message: "Height must be a whole number of U, 1 or more" };
    }
    const currentU = inferRackHeightU(device);
    // Already that tall: keep the exact height on file rather than rounding it to the U.
    if (heightU === currentU && hasRackHeight(device)) return { ok: true };

    // The height belongs to the device, so it changes everywhere the device is racked
    // (a duplicated rack page holds a second placement). Only the U it grows into matter.
    for (const page of elevationPages) {
      for (const pl of page.placements) {
        if (pl.deviceNodeId !== deviceNodeId || pl.mountedOnShelfId) continue;
        const rack = page.racks.find((r) => r.id === pl.rackId);
        if (!rack) continue;
        const refuse = (why: string) => ({
          ok: false as const,
          message: `Can't make ${device.label} ${heightU}U: ${why} in ${rack.label}${page.id === pageId ? "" : ` (${page.label})`}`,
        });
        for (let u = pl.uPosition + currentU; u < pl.uPosition + heightU; u++) {
          if (u > rack.heightU) return refuse("it would go past the top");
          if (!state.isRackSlotAvailable(page.id, rack.id, u, 1, pl.face, pl.halfRackSide, pl.id)) {
            return refuse(`U${u} is already taken`);
          }
        }
      }
    }
    get().patchDeviceData(deviceNodeId, { heightMm: uToMm(heightU) });
    return { ok: true };
  },

  linkRoomToRack: (roomId, pageId, rackId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    // Find the room's current link so we can clear the old rack's backpointer
    const roomNode = state.nodes.find((n) => n.id === roomId && n.type === "room");
    const prevRackPageId = (roomNode?.data as { linkedRackPageId?: string }).linkedRackPageId;
    const prevRackId = (roomNode?.data as { linkedRackId?: string }).linkedRackId;
    // Find the target rack's current linked room so we can clear that room's link
    const targetPage = state.pages.find((p) => p.id === pageId && p.type === "rack-elevation") as RackElevationPage | undefined;
    const targetRack = targetPage?.racks.find((r) => r.id === rackId);
    const prevLinkedRoomId = targetRack?.linkedRoomId;

    const updatedPages = state.pages.map((p): SchematicPage => {
      if (p.type !== "rack-elevation") return p;
      if (p.id === pageId) {
        return { ...p, racks: p.racks.map((r) => r.id === rackId ? { ...r, linkedRoomId: roomId } : r) };
      }
      if (p.id === prevRackPageId) {
        return { ...p, racks: p.racks.map((r) => r.id === prevRackId ? { ...r, linkedRoomId: undefined } : r) };
      }
      return p;
    });

    const updatedNodes = state.nodes.map((n): SchematicNode => {
      // Set link on the target room
      if (n.id === roomId) return { ...n, data: { ...n.data, linkedRackPageId: pageId, linkedRackId: rackId } } as SchematicNode;
      // Clear link on the room that was previously linked to the target rack
      if (prevLinkedRoomId && n.id === prevLinkedRoomId) {
        return { ...n, data: { ...n.data, linkedRackPageId: undefined, linkedRackId: undefined } } as SchematicNode;
      }
      return n;
    });

    set({ pages: updatedPages, nodes: updatedNodes, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
  },

  unlinkRoom: (roomId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const roomNode = state.nodes.find((n) => n.id === roomId && n.type === "room");
    const prevRackPageId = (roomNode?.data as { linkedRackPageId?: string }).linkedRackPageId;
    const prevRackId = (roomNode?.data as { linkedRackId?: string }).linkedRackId;

    const updatedPages = prevRackPageId
      ? mapElevationPage(state.pages, prevRackPageId, (p) => ({
          ...p,
          racks: p.racks.map((r) => r.id === prevRackId ? { ...r, linkedRoomId: undefined } : r),
        }))
      : state.pages;

    const updatedNodes = state.nodes.map((n): SchematicNode =>
      n.id === roomId ? { ...n, data: { ...n.data, linkedRackPageId: undefined, linkedRackId: undefined } } as SchematicNode : n
    );

    set({ pages: updatedPages, nodes: updatedNodes, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
  },

  addPrintSheetPage: (label) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const id = nextPrintSheetId();
    const pageLabel = label ?? `Sheet ${state.pages.filter((p) => p.type === "print-sheet").length + 1}`;
    const page: PrintSheetPage = {
      id,
      label: pageLabel,
      type: "print-sheet",
      paperId: state.printPaperId ?? "letter",
      orientation: state.printOrientation ?? "landscape",
      viewports: [],
      showTitleBlock: true,
    };

    // H9: auto-fill with first rack if any exist
    const firstElevPage = state.pages.find((p): p is RackElevationPage => p.type === "rack-elevation" && p.racks.length > 0);
    if (firstElevPage) {
      const firstRack = firstElevPage.racks[0];
      const proposals = autoFillSheetForRack(page, firstRack, firstElevPage);
      for (const vp of proposals) {
        page.viewports.push({ ...vp, id: nextViewportId() });
      }
    }

    set({ pages: [...state.pages, page], activePage: id, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
    return id;
  },

  removePrintSheetPage: (pageId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const pages = state.pages.filter((p) => p.id !== pageId);
    const activePage = state.activePage === pageId ? "schematic" : state.activePage;
    set({ pages, activePage, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
  },

  renamePrintSheetPage: (pageId, label) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({ pages: state.pages.map((p) => p.id === pageId ? { ...p, label } : p), undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
  },

  duplicateRackPage: (pageId) => {
    const state = get();
    const src = state.pages.find((p) => p.id === pageId && p.type === "rack-elevation") as RackElevationPage | undefined;
    if (!src) return "";
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const newPageId = nextRackPageId();
    // Remap rack IDs so placements + accessories reference the new copies
    const rackIdMap = new Map<string, string>();
    const newRacks: RackData[] = src.racks.map((r) => {
      const nid = nextRackId();
      rackIdMap.set(r.id, nid);
      // Don't copy room link — it's 1:1 and the original still owns it
      const { linkedRoomId: _dropped, ...rest } = r;
      return { ...rest, id: nid };
    });
    // Remap accessory IDs first so shelf-mounted placements can re-point at the copied shelf.
    const accessoryIdMap = new Map<string, string>();
    const newAccessories = src.accessories.map((a) => {
      const nid = nextAccessoryId();
      accessoryIdMap.set(a.id, nid);
      return {
        ...a,
        id: nid,
        rackId: rackIdMap.get(a.rackId) ?? a.rackId,
        // The provenance binding points at the source page's placement id, which doesn't exist
        // on the copy — drop it so a duplicated shelf is a plain (non-bridge) shelf.
        bridgeCreatedForPlacementId: undefined,
      };
    });
    const newPlacements = src.placements.map((pl) => ({
      ...pl,
      id: nextPlacementId(),
      rackId: rackIdMap.get(pl.rackId) ?? pl.rackId,
      // Re-point shelf-mounted devices at the COPIED shelf; otherwise they'd reference the
      // source page's shelf id and the renderers would drop them from the duplicated rack.
      mountedOnShelfId: pl.mountedOnShelfId ? accessoryIdMap.get(pl.mountedOnShelfId) ?? pl.mountedOnShelfId : pl.mountedOnShelfId,
    }));
    const newPage: RackElevationPage = {
      id: newPageId,
      label: `${src.label} (copy)`,
      type: "rack-elevation",
      racks: newRacks,
      placements: newPlacements,
      accessories: newAccessories,
    };
    // Insert immediately after the source
    const idx = state.pages.findIndex((p) => p.id === pageId);
    const pages = [...state.pages.slice(0, idx + 1), newPage, ...state.pages.slice(idx + 1)];
    set({ pages, activePage: newPageId, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
    return newPageId;
  },

  duplicatePrintSheetPage: (pageId) => {
    const state = get();
    const src = state.pages.find((p) => p.id === pageId && p.type === "print-sheet") as PrintSheetPage | undefined;
    if (!src) return "";
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const newPageId = nextPrintSheetId();
    const newPage: PrintSheetPage = {
      ...src,
      id: newPageId,
      label: `${src.label} (copy)`,
      viewports: src.viewports.map((vp) => ({ ...vp, id: nextViewportId() })),
    };
    const idx = state.pages.findIndex((p) => p.id === pageId);
    const pages = [...state.pages.slice(0, idx + 1), newPage, ...state.pages.slice(idx + 1)];
    set({ pages, activePage: newPageId, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
    return newPageId;
  },

  addViewport: (pageId, viewportData) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const id = nextViewportId();
    const viewport: PrintViewport = { showStats: true, ...viewportData, id };
    const updatedPages = state.pages.map((p): SchematicPage => {
      if (p.id !== pageId || p.type !== "print-sheet") return p;
      return { ...p, viewports: [...p.viewports, viewport] };
    });
    set({ pages: updatedPages, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
    return id;
  },

  updateViewport: (pageId, viewportId, patch) => {
    const state = get();
    const updatedPages = state.pages.map((p): SchematicPage => {
      if (p.id !== pageId || p.type !== "print-sheet") return p;
      return { ...p, viewports: p.viewports.map((v) => v.id === viewportId ? { ...v, ...patch } : v) };
    });
    set({ pages: updatedPages });
    // Driven per pointer-move while dragging/resizing a print-sheet viewport —
    // same every-frame serialization cost as node drags (#384).
    scheduleAutosave();
  },

  removeViewport: (pageId, viewportId) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const updatedPages = state.pages.map((p): SchematicPage => {
      if (p.id !== pageId || p.type !== "print-sheet") return p;
      return { ...p, viewports: p.viewports.filter((v) => v.id !== viewportId) };
    });
    set({ pages: updatedPages, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
  },

  setPrintSheetPaper: (pageId, paperId, orientation, customWidthIn, customHeightIn) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const updatedPages = state.pages.map((p): SchematicPage => {
      if (p.id !== pageId || p.type !== "print-sheet") return p;
      return { ...p, paperId, orientation, customWidthIn, customHeightIn };
    });
    set({ pages: updatedPages, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
  },

  moveRackToPage: (srcPageId, rackId, dstPageId) => {
    const state = get();
    const srcPage = state.pages.find((p) => p.id === srcPageId && p.type === "rack-elevation") as RackElevationPage | undefined;
    const dstPage = state.pages.find((p) => p.id === dstPageId && p.type === "rack-elevation") as RackElevationPage | undefined;
    if (!srcPage || !dstPage) return;
    const rack = srcPage.racks.find((r) => r.id === rackId);
    if (!rack) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });

    const rackPlacements = srcPage.placements.filter((p) => p.rackId === rackId);
    const rackAccessories = srcPage.accessories.filter((a) => a.rackId === rackId);

    const updatedPages = state.pages.map((p): SchematicPage => {
      if (p.type === "print-sheet") {
        // Rewrite viewport refs that point to the moved rack
        return {
          ...p,
          viewports: p.viewports.map((v) =>
            v.rackRefPageId === srcPageId && v.rackRefId === rackId
              ? { ...v, rackRefPageId: dstPageId }
              : v
          ),
        };
      }
      if (p.type !== "rack-elevation") return p;
      if (p.id === srcPageId) {
        return {
          ...p,
          racks: p.racks.filter((r) => r.id !== rackId),
          placements: p.placements.filter((pl) => pl.rackId !== rackId),
          accessories: p.accessories.filter((a) => a.rackId !== rackId),
        };
      }
      if (p.id === dstPageId) {
        return {
          ...p,
          racks: [...p.racks, rack],
          placements: [...p.placements, ...rackPlacements],
          accessories: [...p.accessories, ...rackAccessories],
        };
      }
      return p;
    });

    // Update the linked room's linkedRackPageId to point to the new page
    const updatedNodes = rack.linkedRoomId
      ? state.nodes.map((n): SchematicNode =>
          n.id === rack.linkedRoomId
            ? { ...n, data: { ...n.data, linkedRackPageId: dstPageId } } as SchematicNode
            : n
        )
      : state.nodes;

    set({ pages: updatedPages, nodes: updatedNodes, undoSize: undoStack.length, redoSize: 0 });
    get().saveToLocalStorage();
  },

  /** Re-arm autosave after a CONFIRMED successful write to durable storage.
   *  A failed initial hydrate leaves `hydrated` false so autosave can't clobber
   *  the still-recoverable saved copy (#240). Once the user's work is safely on
   *  disk or in the cloud that protection has done its job, so persistence
   *  resumes and the unreadable blob is replaced with current state.
   *
   *  Call this ONLY after the write resolves — never optimistically alongside
   *  `adoptLocalFile`, which MenuBar invokes BEFORE `writeToFileHandle` settles
   *  and even when `importFromJSON` just threw. Arming there would overwrite the
   *  recoverable copy on a failed write, which is the exact loss this prevents. */
  resumeAutosave: () => {
    if (hydrated) return;      // normal case — keep the hot save path cheap
    hydrated = true;
    get().saveToLocalStorage();
  },

  saveToLocalStorage: () => {
    // A save of current state supersedes any pending debounced autosave — clear it so a
    // discrete action right after a gesture doesn't re-serialize the document 250ms later.
    if (autosaveTimer !== null) {
      clearTimeout(autosaveTimer);
      autosaveTimer = null;
    }
    if (deferredSave) {
      deferredSave.pending = true;
      return;
    }
    if (!hydrated) return;
    const state = get();
    const data: SchematicFile = {
      version: CURRENT_SCHEMA_VERSION,
      name: state.schematicName,
      // `selected` is transient UI state on both nodes and edges: persisting it
      // resurrects a stale selection on reload, which the next Delete keypress
      // would then operate on.
      nodes: state.nodes.map(({ selected: _s, ...rest }) => rest) as SchematicNode[],
      edges: state.edges.map(({ zIndex: _, selected: _s, ...rest }) => rest) as ConnectionEdge[],
      ownedGear: state.ownedGear.length > 0 ? state.ownedGear : undefined,
      customTypes: embeddedTypesFor(state.nodes, state.edges, state.pages),
      signalColors: state.signalColors,
      signalLineStyles: state.signalLineStyles,
      printPaperId: state.printPaperId,
      printOrientation: state.printOrientation,
      printScale: state.printScale,
      printCustomWidthIn: state.printPaperId === "custom" ? state.printCustomWidthIn : undefined,
      printCustomHeightIn: state.printPaperId === "custom" ? state.printCustomHeightIn : undefined,
      printOriginOffsetX: state.printOriginOffsetX || undefined,
      printOriginOffsetY: state.printOriginOffsetY || undefined,
      titleBlock: state.titleBlock,
      titleBlockLayout: state.titleBlockLayout,
      hiddenSignalTypes: state.hiddenSignalTypes ? state.hiddenSignalTypes.split(",") as SignalType[] : undefined,
      hiddenPinSignalTypes: state.hiddenPinSignalTypes ? state.hiddenPinSignalTypes.split(",") as SignalType[] : undefined,
      hideUnconnectedPorts: state.hideUnconnectedPorts || undefined,
      showPortCounts: state.showPortCounts || undefined,
      templateHiddenSignals: Object.keys(state.templateHiddenSignals).length > 0 ? state.templateHiddenSignals : undefined,
      templatePresets: Object.keys(state.templatePresets).length > 0 ? state.templatePresets : undefined,
      favoriteTemplates: state.favoriteTemplates.length > 0 ? state.favoriteTemplates : undefined,
      reportLayouts: Object.keys(state.reportLayouts).length > 0 ? state.reportLayouts : undefined,
      reportHiddenColumns: Object.keys(state.reportHiddenColumns).length > 0 ? state.reportHiddenColumns : undefined,
      globalReportHeaderLayout: state.globalReportHeaderLayout ?? undefined,
      globalReportFooterLayout: state.globalReportFooterLayout ?? undefined,
      scrollConfig: isDefaultScrollConfig(state.scrollConfig) ? undefined : state.scrollConfig,
      cableNamingScheme: state.cableNamingScheme !== "type-prefix" ? state.cableNamingScheme : undefined,
      cableIdDigits: state.cableIdDigits !== CABLE_ID_DIGITS_DEFAULT ? state.cableIdDigits : undefined,
      cableIdPrefixes: Object.keys(state.cableIdPrefixes ?? {}).length ? state.cableIdPrefixes : undefined,
      cableIdSequentialPrefix: state.cableIdSequentialPrefix !== CABLE_ID_SEQUENTIAL_PREFIX_DEFAULT ? state.cableIdSequentialPrefix : undefined,
      labelCase: state.labelCase !== "as-typed" ? state.labelCase : undefined,
      currency: state.currency !== "USD" ? state.currency : undefined,
      status: state.status,
      panMode: state.panMode !== "select-first" ? state.panMode : undefined,
      showLineJumps: !state.showLineJumps ? false : undefined,
      showFacePlateDetail: state.showFacePlateDetail ? true : undefined,
      showCableIdLabels: !state.showCableIdLabels ? false : undefined,
      showCustomLabels: !state.showCustomLabels ? false : undefined,
      showCableLengthLabels: state.showCableLengthLabels ? true : undefined,
      showPortAddresses: state.showPortAddresses ? true : undefined,
      cableIdGap: state.cableIdGap !== 4 ? state.cableIdGap : undefined,
      cableIdMidOffset: state.cableIdMidOffset !== 0 ? state.cableIdMidOffset : undefined,
      cableIdLabelMode: state.cableIdLabelMode !== "endpoint" ? state.cableIdLabelMode : undefined,
      stubLabelShowArrow: state.stubLabelShowArrow !== DEFAULT_STUB_LABEL_SHOW_ARROW ? state.stubLabelShowArrow : undefined,
      stubLabelShowPort: state.stubLabelShowPort !== DEFAULT_STUB_LABEL_SHOW_PORT ? state.stubLabelShowPort : undefined,
      stubLabelShowRoom: state.stubLabelShowRoom !== DEFAULT_STUB_LABEL_SHOW_ROOM ? state.stubLabelShowRoom : undefined,
      stubLabelPageMode: state.stubLabelPageMode !== DEFAULT_STUB_LABEL_PAGE_MODE ? state.stubLabelPageMode : undefined,
      defaultConnectionType: state.defaultConnectionType !== DEFAULT_CONNECTION_TYPE ? state.defaultConnectionType : undefined,
      useShortNames: state.useShortNames || undefined,
      wrapDeviceLabels: state.wrapDeviceLabels || undefined,
      defaultDeviceHeaderColor: state.defaultDeviceHeaderColor,
      defaultStubLabelMode: state.defaultStubLabelMode,
      hideAdapters: state.hideAdapters || undefined,
      autoRoute: state.autoRoute === false ? false : undefined,
      edgeHitboxSize: state.edgeHitboxSize !== 10 ? state.edgeHitboxSize : undefined,
      categoryOrder: state.categoryOrder ?? undefined,
      showOwnedGearPane: state.showOwnedGearPane || undefined,
      libraryActiveTab: state.libraryActiveTab !== "devices" ? state.libraryActiveTab : undefined,
      printTitleBlockEnabled: state.printTitleBlockEnabled ? undefined : false,
      printContinuationName: state.printContinuationName !== "device" ? state.printContinuationName : undefined,
      colorKeyEnabled: state.colorKeyEnabled || undefined,
      colorKeyCorner: state.colorKeyCorner !== "bottom-left" ? state.colorKeyCorner : undefined,
      colorKeyColumns: state.colorKeyColumns !== 1 ? state.colorKeyColumns : undefined,
      colorKeyPage: state.colorKeyPage !== "all" ? state.colorKeyPage : undefined,
      colorKeyOverrides: state.colorKeyOverrides && Object.keys(state.colorKeyOverrides).length > 0 ? state.colorKeyOverrides : undefined,
      pages: state.pages.length > 0 ? state.pages : undefined,
      cableCosts: state.cableCosts && Object.keys(state.cableCosts).length > 0 ? state.cableCosts : undefined,
      bundles: Object.keys(state.bundles).length > 0 ? state.bundles : undefined,
      roomDistances: state.roomDistances && Object.keys(state.roomDistances).length > 0 ? state.roomDistances : undefined,
      distanceSettings: state.distanceSettings,
    };
    // Persist cloud identity alongside autosave (not part of SchematicFile export)
    const blob: Record<string, unknown> = { ...data };
    if (state.cloudSchematicId) {
      blob.cloudSchematicId = state.cloudSchematicId;
      blob.cloudSavedAt = state.cloudSavedAt ?? undefined;
    }
    if (autosaveDoc?.seq !== state.docSeq) autosaveDoc = { seq: state.docSeq, id: uniqueId("doc") };
    blob.autosave = { doc: autosaveDoc.id, at: Date.now() } satisfies AutosaveStamp;
    const raw = JSON.stringify(blob);
    writeTabAutosave(raw);
    try {
      localStorage.setItem(STORAGE_KEY, raw);
      autosaveWriteFailed = false;
      markAutosaveAsOurs(raw);
    } catch {
      // Storage full or unavailable. Said once, not on every change.
      if (!autosaveWriteFailed) {
        get().addToast("Autosave isn't working: the browser's storage is full or blocked. Save your schematic to a file or the cloud to keep your changes.", "error", 12000);
      }
      autosaveWriteFailed = true;
    }
  },

  loadFromLocalStorage: () => {
    // Coming back to the canvas from another page: the open schematic is the one in memory.
    // If the autosave is another tab's or out of date, loading it would put that content
    // under this tab's file, so keep what we have. Don't write ours over it either: nothing
    // changed here, and theirs may be the only copy.
    if (hydrated) {
      flushAutosave(); // unless a change was still waiting to be saved
      if (!autosaveIsOurs()) {
        set({ loadSeq: get().loadSeq + 1 }); // still refit the view
        return true;
      }
    }
    const own = readTabAutosave();
    let shared: string | null = null;
    let raw: string | null = null;
    try {
      shared = localStorage.getItem(STORAGE_KEY);
      raw = pickAutosave(own, shared);
      if (!raw) {
        // Load default demo schematic for first-time visitors
        // Dynamically import to avoid bundling in the critical path
        const { docSeq } = get();
        import("./defaultSchematic.json").then((mod) => {
          // Not over anything the user did meanwhile: added devices, or started a blank schematic
          if (get().nodes.length > 0 || get().docSeq !== docSeq) return;
          const data = migrateSchematic(mod.default) as SchematicFile;
          breakParentCycles(data.nodes);
          snapNodesToGrid(data.nodes);
          applyRoomLockState(data.nodes);
          syncCounters(data.nodes, data.edges);
          data.edges = ensureUniqueEdgeIds(removeOrphanedEdges(data.nodes, data.edges));
          // Heal-on-load: spawn break-in/out anchors for any pre-existing bundle (idempotent).
          data.nodes = reconcileBundleNodes(data.nodes, data.edges, data.bundles ?? {});
          const colors = data.signalColors ?? {};
          applySignalColors(colors);
          saveSignalColors({ ...loadSignalColors(), ...colors });
          set({
            nodes: data.nodes,
            edges: data.edges,
            isDemo: true,
            schematicName: data.name ?? "Demo Schematic",
            ownedGear: data.ownedGear ?? [],
            documentTypes: normalizeTypeDefs(data.customTypes),
            signalColors: data.signalColors,
            signalLineStyles: data.signalLineStyles,
            printPaperId: data.printPaperId ?? "arch-d",
            printOrientation: data.printOrientation ?? "landscape",
            printScale: data.printScale ?? 1.0,
            printCustomWidthIn: data.printCustomWidthIn ?? 24,
            printCustomHeightIn: data.printCustomHeightIn ?? 36,
            printOriginOffsetX: data.printOriginOffsetX ?? 0,
            printOriginOffsetY: data.printOriginOffsetY ?? 0,
            titleBlock: data.titleBlock ?? { showName: "", venue: "", designer: "", engineer: "", date: "", drawingTitle: "", company: "", revision: "", logo: "", customFields: [] },
            titleBlockLayout: data.titleBlockLayout ?? createDefaultLayout(),
            hiddenSignalTypes: data.hiddenSignalTypes?.length ? [...data.hiddenSignalTypes].sort().join(",") : "",
            hiddenPinSignalTypes: data.hiddenPinSignalTypes?.length ? [...data.hiddenPinSignalTypes].sort().join(",") : "",
            hideUnconnectedPorts: data.hideUnconnectedPorts ?? false,
            showPortCounts: data.showPortCounts ?? false,
            templateHiddenSignals: data.templateHiddenSignals ?? {},
            templatePresets: data.templatePresets ?? {},
            favoriteTemplates: data.favoriteTemplates ?? [],
            reportLayouts: data.reportLayouts ?? {},
            reportHiddenColumns: data.reportHiddenColumns ?? {},
            globalReportHeaderLayout: data.globalReportHeaderLayout ?? null,
            globalReportFooterLayout: data.globalReportFooterLayout ?? null,
            scrollConfig: resolveScrollConfig(data),
            cableNamingScheme: data.cableNamingScheme ?? "type-prefix",
            ...resolveCableIdFormat(data),
            labelCase: resolveLabelCase(data.labelCase),
            currency: data.currency ?? "USD",
            status: data.status,
            panMode: (data.panMode === "pan-first" ? "pan-first" : "select-first") as PanMode,
            showLineJumps: data.showLineJumps ?? true,
            showFacePlateDetail: data.showFacePlateDetail ?? false,
            autoRoute: data.autoRoute ?? true,
            edgeHitboxSize: data.edgeHitboxSize ?? 10,
            showCableIdLabels: data.showCableIdLabels ?? data.showConnectionLabels ?? true,
            showConnectionLabels: data.showCableIdLabels ?? data.showConnectionLabels ?? true,
            showCustomLabels: data.showCustomLabels ?? true,
            showCableLengthLabels: data.showCableLengthLabels ?? false,
            showPortAddresses: data.showPortAddresses ?? false,
            cableIdGap: data.cableIdGap ?? 4,
            cableIdMidOffset: data.cableIdMidOffset ?? 0,
            cableIdLabelMode: data.cableIdLabelMode ?? "endpoint",
            stubLabelShowArrow: data.stubLabelShowArrow ?? DEFAULT_STUB_LABEL_SHOW_ARROW,
            stubLabelShowPort: data.stubLabelShowPort ?? DEFAULT_STUB_LABEL_SHOW_PORT,
            stubLabelShowRoom: data.stubLabelShowRoom ?? DEFAULT_STUB_LABEL_SHOW_ROOM,
            stubLabelPageMode: data.stubLabelPageMode ?? DEFAULT_STUB_LABEL_PAGE_MODE,
            defaultConnectionType: data.defaultConnectionType ?? DEFAULT_CONNECTION_TYPE,
            useShortNames: data.useShortNames ?? false,
            wrapDeviceLabels: data.wrapDeviceLabels ?? false,
            defaultDeviceHeaderColor: normalizeHeaderColor(data.defaultDeviceHeaderColor),
            defaultStubLabelMode: normalizeStubLabelMode(data.defaultStubLabelMode),
            hideAdapters: data.hideAdapters ?? false,
            categoryOrder: data.categoryOrder ?? null,
            showOwnedGearPane: data.showOwnedGearPane ?? false,
            libraryActiveTab: data.showOwnedGearPane ? (data.libraryActiveTab ?? "devices") : "devices",
            printTitleBlockEnabled: data.printTitleBlockEnabled ?? true,
            printContinuationName: data.printContinuationName ?? "device",
            colorKeyEnabled: data.colorKeyEnabled ?? false,
            colorKeyCorner: data.colorKeyCorner ?? "bottom-left",
            colorKeyColumns: data.colorKeyColumns ?? 1,
            colorKeyPage: data.colorKeyPage ?? "all",
            colorKeyOverrides: data.colorKeyOverrides ?? undefined,
            pages: data.pages ?? [],
            cableCosts: data.cableCosts ?? undefined,
            bundles: data.bundles ?? {},
            roomDistances: data.roomDistances ?? undefined,
            distanceSettings: data.distanceSettings ?? undefined,
            ...differentDocument(),
          });
          // Same ordering as the main load path: arm autosave before the
          // post-load side-effect so a throw can't disable autosave or escape as
          // an unhandled rejection.
          hydrated = true;
          try {
            if (data.pages?.length) syncRackCounters(data.pages);
          } catch (err) {
            console.error("Post-load side-effect failed (demo still loaded):", err);
          }
          get().saveToLocalStorage();
        }).catch((err) => {
          // First-run only: localStorage was empty, so there is no saved copy to
          // protect. Arm autosave anyway so the visitor's own edits on the blank
          // canvas still persist, and log the demo-load failure so it isn't silent.
          hydrated = true;
          console.error("Failed to load the demo schematic:", err);
        });
        return false;
      }
      const parsed = JSON.parse(raw);
      const data = migrateSchematic(parsed) as SchematicFile;
      data.nodes = takeImagesOut(data.nodes ?? []);
      void removeUnusedImages();
      breakParentCycles(data.nodes);
      snapNodesToGrid(data.nodes);
      applyRoomLockState(data.nodes);
      syncCounters(data.nodes, data.edges);
      data.edges = ensureUniqueEdgeIds(removeOrphanedEdges(data.nodes, data.edges));
      // Heal-on-load: spawn break-in/out anchors for any pre-existing bundle (idempotent).
      data.nodes = reconcileBundleNodes(data.nodes, data.edges, data.bundles ?? {});
      // Always apply colors — if file has none, reset to defaults
      const colors = data.signalColors ?? {};
      applySignalColors(colors);
      saveSignalColors({ ...loadSignalColors(), ...colors });
      set({
        nodes: data.nodes,
        edges: data.edges,
        schematicName: data.name ?? "Untitled Schematic",
        ownedGear: data.ownedGear ?? [],
        documentTypes: normalizeTypeDefs(data.customTypes),
        signalColors: data.signalColors,
        signalLineStyles: data.signalLineStyles,
        printPaperId: data.printPaperId ?? "arch-d",
        printOrientation: data.printOrientation ?? "landscape",
        printScale: data.printScale ?? 1.0,
        printCustomWidthIn: data.printCustomWidthIn ?? 24,
        printCustomHeightIn: data.printCustomHeightIn ?? 36,
        printOriginOffsetX: data.printOriginOffsetX ?? 0,
        printOriginOffsetY: data.printOriginOffsetY ?? 0,
        titleBlock: data.titleBlock ?? { showName: "", venue: "", designer: "", engineer: "", date: "", drawingTitle: "", company: "", revision: "", logo: "", customFields: [] },
        titleBlockLayout: data.titleBlockLayout ?? createDefaultLayout(),
        hiddenSignalTypes: data.hiddenSignalTypes?.length ? [...data.hiddenSignalTypes].sort().join(",") : "",
        hiddenPinSignalTypes: data.hiddenPinSignalTypes?.length ? [...data.hiddenPinSignalTypes].sort().join(",") : "",
        hideUnconnectedPorts: data.hideUnconnectedPorts ?? false,
        showPortCounts: data.showPortCounts ?? false,
        templateHiddenSignals: data.templateHiddenSignals ?? {},
        templatePresets: data.templatePresets ?? {},
        favoriteTemplates: data.favoriteTemplates ?? [],
        reportLayouts: data.reportLayouts ?? {},
        reportHiddenColumns: data.reportHiddenColumns ?? {},
        globalReportHeaderLayout: data.globalReportHeaderLayout ?? null,
        globalReportFooterLayout: data.globalReportFooterLayout ?? null,
        scrollConfig: resolveScrollConfig(data),
        cableNamingScheme: data.cableNamingScheme ?? "type-prefix",
        ...resolveCableIdFormat(data),
        labelCase: resolveLabelCase(data.labelCase),
        currency: data.currency ?? "USD",
        status: data.status,
        panMode: (data.panMode === "pan-first" ? "pan-first" : "select-first") as PanMode,
        showLineJumps: data.showLineJumps ?? true,
        showFacePlateDetail: data.showFacePlateDetail ?? false,
        showCableIdLabels: data.showCableIdLabels ?? data.showConnectionLabels ?? true,
        showConnectionLabels: data.showCableIdLabels ?? data.showConnectionLabels ?? true,
        showCustomLabels: data.showCustomLabels ?? true,
        showCableLengthLabels: data.showCableLengthLabels ?? false,
        showPortAddresses: data.showPortAddresses ?? false,
        cableIdGap: data.cableIdGap ?? 4,
        cableIdMidOffset: data.cableIdMidOffset ?? 0,
        cableIdLabelMode: data.cableIdLabelMode ?? "endpoint",
        stubLabelShowArrow: data.stubLabelShowArrow ?? DEFAULT_STUB_LABEL_SHOW_ARROW,
        stubLabelShowPort: data.stubLabelShowPort ?? DEFAULT_STUB_LABEL_SHOW_PORT,
        stubLabelShowRoom: data.stubLabelShowRoom ?? DEFAULT_STUB_LABEL_SHOW_ROOM,
        stubLabelPageMode: data.stubLabelPageMode ?? DEFAULT_STUB_LABEL_PAGE_MODE,
        defaultConnectionType: data.defaultConnectionType ?? DEFAULT_CONNECTION_TYPE,
        useShortNames: data.useShortNames ?? false,
        wrapDeviceLabels: data.wrapDeviceLabels ?? false,
        defaultDeviceHeaderColor: normalizeHeaderColor(data.defaultDeviceHeaderColor),
        defaultStubLabelMode: normalizeStubLabelMode(data.defaultStubLabelMode),
        hideAdapters: data.hideAdapters ?? false,
        autoRoute: data.autoRoute ?? true,
        edgeHitboxSize: data.edgeHitboxSize ?? 10,
        categoryOrder: data.categoryOrder ?? null,
        showOwnedGearPane: data.showOwnedGearPane ?? false,
        libraryActiveTab: data.showOwnedGearPane ? (data.libraryActiveTab ?? "devices") : "devices",
        printTitleBlockEnabled: data.printTitleBlockEnabled ?? true,
        printContinuationName: data.printContinuationName ?? "device",
        colorKeyEnabled: data.colorKeyEnabled ?? false,
        colorKeyCorner: data.colorKeyCorner ?? "bottom-left",
        colorKeyColumns: data.colorKeyColumns ?? 1,
        colorKeyPage: data.colorKeyPage ?? "all",
        colorKeyOverrides: data.colorKeyOverrides ?? undefined,
        pages: data.pages ?? [],
        cableCosts: data.cableCosts ?? undefined,
        bundles: data.bundles ?? {},
        roomDistances: data.roomDistances ?? undefined,
        distanceSettings: data.distanceSettings ?? undefined,
        // Restore cloud identity from autosave (not part of SchematicFile)
        cloudSchematicId: parsed.cloudSchematicId ?? null,
        cloudSavedAt: parsed.cloudSavedAt ?? null,
        loadSeq: get().loadSeq + 1,
      });
      // The schematic is committed to state above; arm autosave here, BEFORE the
      // post-load side-effect, so a throw below can neither strand a loaded
      // schematic with autosave off nor mislabel it as a failed load (#176).
      hydrated = true;
      autosaveDoc = { seq: get().docSeq, id: stampOf(parsed, raw).doc };
      autosaveWriteFailed = false;
      if (raw === shared) markAutosaveAsOurs(raw); // otherwise it's still another tab's
      writeTabAutosave(raw);
      try {
        if (data.pages?.length) syncRackCounters(data.pages);
      } catch (err) {
        console.error("Post-load side-effect failed (schematic still loaded):", err);
      }
      return true;
    } catch (err) {
      // Reaching here means the load failed BEFORE the schematic was committed to
      // state (bad JSON / migration / heal), so the canvas is still blank. Leave
      // `hydrated` false so autosave stays a no-op and can't overwrite the saved
      // copy still on disk with this empty state. Surface the failure instead of
      // blanking silently; New / Open / Import re-arm autosave for a fresh document.
      console.error("Failed to load saved schematic from localStorage:", err);
      if (own && raw === own && shared && shared !== own) {
        // Only this tab's copy is bad: set it aside and open the shared one.
        try {
          sessionStorage.removeItem(TAB_AUTOSAVE_KEY);
          sessionStorage.setItem(TAB_AUTOSAVE_UNREADABLE_KEY, own);
        } catch { /* no room to keep it */ }
        if (readTabAutosave() === null) return get().loadFromLocalStorage();
      }
      get().addToast(
        "Couldn't open your last saved schematic. Autosave is paused so your saved copy isn't overwritten — starting a new schematic, opening a file, or importing one resumes it.",
        "error",
      );
      return false;
    }
  },

  exportToJSON: () => {
    const state = get();
    return {
      version: CURRENT_SCHEMA_VERSION,
      name: state.schematicName,
      nodes: putImagesIn(state.nodes.map(({ selected: _s, ...rest }) => rest) as SchematicNode[]),
      edges: state.edges.map(({ zIndex: _, selected: _s, ...rest }) => rest) as ConnectionEdge[],
      customTemplates: state.customTemplates.length > 0 ? state.customTemplates : undefined,
      // The embedded library templates' ports count too, so they open with their types.
      customTypes: embeddedTypesFor(state.nodes, state.edges, state.customTemplates, state.pages),
      ownedGear: state.ownedGear.length > 0 ? state.ownedGear : undefined,
      signalColors: state.signalColors,
      signalLineStyles: state.signalLineStyles,
      printPaperId: state.printPaperId,
      printOrientation: state.printOrientation,
      printScale: state.printScale,
      printCustomWidthIn: state.printPaperId === "custom" ? state.printCustomWidthIn : undefined,
      printCustomHeightIn: state.printPaperId === "custom" ? state.printCustomHeightIn : undefined,
      printOriginOffsetX: state.printOriginOffsetX || undefined,
      printOriginOffsetY: state.printOriginOffsetY || undefined,
      titleBlock: state.titleBlock,
      titleBlockLayout: state.titleBlockLayout,
      hiddenSignalTypes: state.hiddenSignalTypes ? state.hiddenSignalTypes.split(",") as SignalType[] : undefined,
      hiddenPinSignalTypes: state.hiddenPinSignalTypes ? state.hiddenPinSignalTypes.split(",") as SignalType[] : undefined,
      hideUnconnectedPorts: state.hideUnconnectedPorts || undefined,
      showPortCounts: state.showPortCounts || undefined,
      templateHiddenSignals: Object.keys(state.templateHiddenSignals).length > 0 ? state.templateHiddenSignals : undefined,
      templatePresets: Object.keys(state.templatePresets).length > 0 ? state.templatePresets : undefined,
      favoriteTemplates: state.favoriteTemplates.length > 0 ? state.favoriteTemplates : undefined,
      reportLayouts: Object.keys(state.reportLayouts).length > 0 ? state.reportLayouts : undefined,
      reportHiddenColumns: Object.keys(state.reportHiddenColumns).length > 0 ? state.reportHiddenColumns : undefined,
      globalReportHeaderLayout: state.globalReportHeaderLayout ?? undefined,
      globalReportFooterLayout: state.globalReportFooterLayout ?? undefined,
      scrollConfig: isDefaultScrollConfig(state.scrollConfig) ? undefined : state.scrollConfig,
      cableNamingScheme: state.cableNamingScheme !== "type-prefix" ? state.cableNamingScheme : undefined,
      cableIdDigits: state.cableIdDigits !== CABLE_ID_DIGITS_DEFAULT ? state.cableIdDigits : undefined,
      cableIdPrefixes: Object.keys(state.cableIdPrefixes ?? {}).length ? state.cableIdPrefixes : undefined,
      cableIdSequentialPrefix: state.cableIdSequentialPrefix !== CABLE_ID_SEQUENTIAL_PREFIX_DEFAULT ? state.cableIdSequentialPrefix : undefined,
      labelCase: state.labelCase !== "as-typed" ? state.labelCase : undefined,
      currency: state.currency !== "USD" ? state.currency : undefined,
      status: state.status,
      panMode: state.panMode !== "select-first" ? state.panMode : undefined,
      showLineJumps: !state.showLineJumps ? false : undefined,
      showFacePlateDetail: state.showFacePlateDetail ? true : undefined,
      showCableIdLabels: !state.showCableIdLabels ? false : undefined,
      showCustomLabels: !state.showCustomLabels ? false : undefined,
      showCableLengthLabels: state.showCableLengthLabels ? true : undefined,
      showPortAddresses: state.showPortAddresses ? true : undefined,
      cableIdGap: state.cableIdGap !== 4 ? state.cableIdGap : undefined,
      cableIdMidOffset: state.cableIdMidOffset !== 0 ? state.cableIdMidOffset : undefined,
      cableIdLabelMode: state.cableIdLabelMode !== "endpoint" ? state.cableIdLabelMode : undefined,
      stubLabelShowArrow: state.stubLabelShowArrow !== DEFAULT_STUB_LABEL_SHOW_ARROW ? state.stubLabelShowArrow : undefined,
      stubLabelShowPort: state.stubLabelShowPort !== DEFAULT_STUB_LABEL_SHOW_PORT ? state.stubLabelShowPort : undefined,
      stubLabelShowRoom: state.stubLabelShowRoom !== DEFAULT_STUB_LABEL_SHOW_ROOM ? state.stubLabelShowRoom : undefined,
      stubLabelPageMode: state.stubLabelPageMode !== DEFAULT_STUB_LABEL_PAGE_MODE ? state.stubLabelPageMode : undefined,
      defaultConnectionType: state.defaultConnectionType !== DEFAULT_CONNECTION_TYPE ? state.defaultConnectionType : undefined,
      useShortNames: state.useShortNames || undefined,
      wrapDeviceLabels: state.wrapDeviceLabels || undefined,
      defaultDeviceHeaderColor: state.defaultDeviceHeaderColor,
      defaultStubLabelMode: state.defaultStubLabelMode,
      hideAdapters: state.hideAdapters || undefined,
      autoRoute: state.autoRoute === false ? false : undefined,
      edgeHitboxSize: state.edgeHitboxSize !== 10 ? state.edgeHitboxSize : undefined,
      categoryOrder: state.categoryOrder ?? undefined,
      showOwnedGearPane: state.showOwnedGearPane || undefined,
      libraryActiveTab: state.libraryActiveTab !== "devices" ? state.libraryActiveTab : undefined,
      printTitleBlockEnabled: state.printTitleBlockEnabled ? undefined : false,
      printContinuationName: state.printContinuationName !== "device" ? state.printContinuationName : undefined,
      colorKeyEnabled: state.colorKeyEnabled || undefined,
      colorKeyCorner: state.colorKeyCorner !== "bottom-left" ? state.colorKeyCorner : undefined,
      colorKeyColumns: state.colorKeyColumns !== 1 ? state.colorKeyColumns : undefined,
      colorKeyPage: state.colorKeyPage !== "all" ? state.colorKeyPage : undefined,
      colorKeyOverrides: state.colorKeyOverrides && Object.keys(state.colorKeyOverrides).length > 0 ? state.colorKeyOverrides : undefined,
      pages: state.pages.length > 0 ? state.pages : undefined,
      cableCosts: state.cableCosts && Object.keys(state.cableCosts).length > 0 ? state.cableCosts : undefined,
      bundles: Object.keys(state.bundles).length > 0 ? state.bundles : undefined,
      roomDistances: state.roomDistances && Object.keys(state.roomDistances).length > 0 ? state.roomDistances : undefined,
      distanceSettings: state.distanceSettings,
    };
  },

  importFromJSON: (rawData) => {
    rawData = repairMojibake(rawData) as SchematicFile;
    const data = migrateSchematic(rawData) as SchematicFile;
    let nodes = takeImagesOut(data.nodes ?? []);
    let edges = data.edges ?? [];
    // Sanitize note HTML to prevent XSS from malicious schematic files
    for (const node of nodes) {
      if (node.type === "note" && node.data && "html" in node.data) {
        (node.data as { html: string }).html = sanitizeNoteHtml((node.data as { html: string }).html);
      }
    }
    breakParentCycles(nodes);
    snapNodesToGrid(nodes);
    applyRoomLockState(nodes);
    syncCounters(nodes, edges);
    edges = ensureUniqueEdgeIds(removeOrphanedEdges(nodes, edges));
    // Heal-on-load: spawn break-in/out anchors for any imported bundle (idempotent).
    nodes = reconcileBundleNodes(nodes, edges, data.bundles ?? {});
    // Merge imported custom templates with existing ones (avoid duplicates by template key)
    if (data.customTemplates?.length) {
      const existing = withStoredCustomTemplates(get().customTemplates);
      const existingKeys = new Set(existing.map((t) => templateKey(t)));
      const newTemplates = data.customTemplates.filter((t) => !existingKeys.has(templateKey(t)));
      if (newTemplates.length > 0) {
        const merged = [...existing, ...newTemplates];
        set({ customTemplates: merged });
        saveCustomTemplates(merged);
        // Templates joining the library bring the user types their ports use with them.
        importUserTypes(libraryTypesFor(normalizeTypeDefs(data.customTypes), newTemplates));
      }
    }
    // Always apply colors — if file has none, reset to defaults
    const colors = data.signalColors ?? {};
    applySignalColors(colors);
    saveSignalColors({ ...loadSignalColors(), ...colors });
    set({
      nodes,
      edges,
      schematicName: data.name ?? "Imported Schematic",
      isDemo: false,
      ownedGear: data.ownedGear ?? [],
      documentTypes: normalizeTypeDefs(data.customTypes),
      signalColors: data.signalColors,
      signalLineStyles: data.signalLineStyles,
      printPaperId: data.printPaperId ?? "arch-d",
      printOrientation: data.printOrientation ?? "landscape",
      printScale: data.printScale ?? 1.0,
      printCustomWidthIn: data.printCustomWidthIn ?? 24,
      printCustomHeightIn: data.printCustomHeightIn ?? 36,
      printOriginOffsetX: data.printOriginOffsetX ?? 0,
      printOriginOffsetY: data.printOriginOffsetY ?? 0,
      titleBlock: data.titleBlock ?? { showName: "", venue: "", designer: "", engineer: "", date: "", drawingTitle: "", company: "", revision: "", logo: "", customFields: [] },
      titleBlockLayout: data.titleBlockLayout ?? createDefaultLayout(),
      hiddenSignalTypes: data.hiddenSignalTypes?.length ? [...data.hiddenSignalTypes].sort().join(",") : "",
      hiddenPinSignalTypes: data.hiddenPinSignalTypes?.length ? [...data.hiddenPinSignalTypes].sort().join(",") : "",
      hideUnconnectedPorts: data.hideUnconnectedPorts ?? false,
      showPortCounts: data.showPortCounts ?? false,
      templateHiddenSignals: data.templateHiddenSignals ?? {},
      templatePresets: data.templatePresets ?? {},
      favoriteTemplates: data.favoriteTemplates ?? [],
      reportLayouts: data.reportLayouts ?? {},
      reportHiddenColumns: data.reportHiddenColumns ?? {},
      globalReportHeaderLayout: data.globalReportHeaderLayout ?? null,
      globalReportFooterLayout: data.globalReportFooterLayout ?? null,
      scrollConfig: resolveScrollConfig(data),
      cableNamingScheme: data.cableNamingScheme ?? "type-prefix",
      ...resolveCableIdFormat(data),
      labelCase: resolveLabelCase(data.labelCase),
      currency: data.currency ?? "USD",
      status: data.status,
      panMode: (data.panMode === "pan-first" ? "pan-first" : "select-first") as PanMode,
      showLineJumps: data.showLineJumps ?? true,
      showFacePlateDetail: data.showFacePlateDetail ?? false,
      showCableIdLabels: data.showCableIdLabels ?? data.showConnectionLabels ?? true,
      showConnectionLabels: data.showCableIdLabels ?? data.showConnectionLabels ?? true,
      showCustomLabels: data.showCustomLabels ?? true,
      showCableLengthLabels: data.showCableLengthLabels ?? false,
      showPortAddresses: data.showPortAddresses ?? false,
      cableIdGap: data.cableIdGap ?? 4,
      cableIdMidOffset: data.cableIdMidOffset ?? 0,
      cableIdLabelMode: data.cableIdLabelMode ?? "endpoint",
      stubLabelShowArrow: data.stubLabelShowArrow ?? DEFAULT_STUB_LABEL_SHOW_ARROW,
      stubLabelShowPort: data.stubLabelShowPort ?? DEFAULT_STUB_LABEL_SHOW_PORT,
      stubLabelShowRoom: data.stubLabelShowRoom ?? DEFAULT_STUB_LABEL_SHOW_ROOM,
      stubLabelPageMode: data.stubLabelPageMode ?? DEFAULT_STUB_LABEL_PAGE_MODE,
      defaultConnectionType: data.defaultConnectionType ?? DEFAULT_CONNECTION_TYPE,
      useShortNames: data.useShortNames ?? false,
      wrapDeviceLabels: data.wrapDeviceLabels ?? false,
      defaultDeviceHeaderColor: normalizeHeaderColor(data.defaultDeviceHeaderColor),
      defaultStubLabelMode: normalizeStubLabelMode(data.defaultStubLabelMode),
      hideAdapters: data.hideAdapters ?? false,
      autoRoute: data.autoRoute ?? true,
      edgeHitboxSize: data.edgeHitboxSize ?? 10,
      categoryOrder: data.categoryOrder ?? null,
      showOwnedGearPane: data.showOwnedGearPane ?? false,
      libraryActiveTab: data.showOwnedGearPane ? (data.libraryActiveTab ?? "devices") : "devices",
      printTitleBlockEnabled: data.printTitleBlockEnabled ?? true,
      printContinuationName: data.printContinuationName ?? "device",
      colorKeyEnabled: data.colorKeyEnabled ?? false,
      colorKeyCorner: data.colorKeyCorner ?? "bottom-left",
      colorKeyColumns: data.colorKeyColumns ?? 1,
      colorKeyPage: data.colorKeyPage ?? "all",
      colorKeyOverrides: data.colorKeyOverrides ?? undefined,
      pages: data.pages ?? [],
      activePage: "schematic",
      cableCosts: data.cableCosts ?? undefined,
      bundles: data.bundles ?? {},
      roomDistances: data.roomDistances ?? undefined,
      distanceSettings: data.distanceSettings ?? undefined,
      // File imports and shared schematics always start as local-only
      cloudSchematicId: null,
      cloudSavedAt: null,
      fileHandle: null,
      ...differentDocument(),
    });
    // Re-arm autosave for this just-loaded document. If the initial localStorage
    // hydrate failed, `hydrated` is still false; without this an opened / imported
    // schematic (file, share link, or cloud) would silently never autosave.
    hydrated = true;
    // Post-load side-effects (ID counters + persistence). The schematic is
    // already committed to state above; a failure here must NOT propagate, or a
    // caller's try/catch mislabels a successfully-loaded file as invalid (#176).
    // They are guarded SEPARATELY so they can't take each other down: sharing one
    // try meant a bad `pages` shape threw past the persist, leaving the imported
    // schematic unsaved until the next edit — and on the recovery path (import
    // after a failed hydrate) a reload before that edit would drop the user back
    // onto the old unreadable blob.
    try {
      if (data.pages?.length) syncRackCounters(data.pages);
    } catch (err) {
      console.error("Post-import counter sync failed (schematic still loaded):", err);
    }
    try {
      saveCategoryOrder(data.categoryOrder ?? null);
      get().saveToLocalStorage();
    } catch (err) {
      console.error("Post-import persist failed (schematic still loaded):", err);
    }
  },

  importCsvData: (newNodes, newEdges) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });

    // Importing alongside existing content (#338): the block goes in clear space, arrives
    // as the selection so one drag moves it, and the canvas is asked to show it.
    const alongside = state.nodes.length > 0;
    snapNodesToGrid(newNodes);
    const imported = alongside
      ? placeClearOfContent(newNodes, state.nodes, state.edges, state.routedEdges)
          .map((n) => ({ ...n, selected: true }) as SchematicNode)
      : newNodes;
    const deselect = <T extends { selected?: boolean }>(x: T): T => (x.selected ? { ...x, selected: false } : x);

    const mergedNodes = [...state.nodes.map(deselect), ...imported];
    const mergedEdges = ensureUniqueEdgeIds([...state.edges.map(deselect), ...newEdges]);

    syncCounters(mergedNodes, mergedEdges);

    set({
      nodes: renumberNodes(mergedNodes),
      edges: mergedEdges,
      ...(alongside ? { activePage: "schematic", focusNodeIds: imported.map((n) => n.id) } : {}),
    });
    // A CSV import establishes real content the same way New / Open / Import do,
    // so it re-arms autosave too. Without this, importing after a failed initial
    // hydrate would leave `hydrated` false and every save below a silent no-op.
    hydrated = true;
    get().saveToLocalStorage();
  },

  newSchematic: (templateData?: SchematicFile) => {
    if (templateData) {
      // Load template as a new unsaved file
      get().importFromJSON(templateData);
      set({
        schematicName: "Untitled Schematic",
        isDemo: false,
        cloudSchematicId: null,
        cloudSavedAt: null,
        fileHandle: null,
      });
    } else {
      set({
        nodes: [],
        edges: [],
        bundles: {},
        schematicName: "Untitled Schematic",
        isDemo: false,
        ownedGear: [],
        cloudSchematicId: null,
        cloudSavedAt: null,
        fileHandle: null,
        titleBlock: { showName: "", venue: "", designer: "", engineer: "", date: "", drawingTitle: "", company: "", revision: "", logo: "", customFields: [] },
        titleBlockLayout: createDefaultLayout(),
        printTitleBlockEnabled: true,
        printContinuationName: "device",
        hiddenSignalTypes: "",
        hiddenPinSignalTypes: "",
        hideUnconnectedPorts: false,
        showPortCounts: false,
        templateHiddenSignals: {},
        templatePresets: {},
        favoriteTemplates: [],
        documentTypes: {},
        reportLayouts: {},
        reportHiddenColumns: {},
        globalReportHeaderLayout: null,
        globalReportFooterLayout: null,
        scrollConfig: { ...DEFAULT_SCROLL_CONFIG },
        cableNamingScheme: "type-prefix",
        cableIdDigits: CABLE_ID_DIGITS_DEFAULT,
        cableIdPrefixes: {},
        cableIdSequentialPrefix: CABLE_ID_SEQUENTIAL_PREFIX_DEFAULT,
        showLineJumps: true,
        showConnectionLabels: true,
        showCableIdLabels: true,
        showCustomLabels: true,
        showCableLengthLabels: false,
        showPortAddresses: false,
        cableIdGap: 4,
        cableIdMidOffset: 0,
        cableIdLabelMode: "endpoint" as "endpoint" | "midpoint",
        stubLabelShowArrow: DEFAULT_STUB_LABEL_SHOW_ARROW,
        stubLabelShowPort: DEFAULT_STUB_LABEL_SHOW_PORT,
        stubLabelShowRoom: DEFAULT_STUB_LABEL_SHOW_ROOM,
        stubLabelPageMode: DEFAULT_STUB_LABEL_PAGE_MODE,
        defaultConnectionType: DEFAULT_CONNECTION_TYPE,
        useShortNames: false,
        wrapDeviceLabels: false,
        // The project overrides reset with the document; the app preferences persist.
        defaultDeviceHeaderColor: undefined,
        defaultStubLabelMode: undefined,
        autoRoute: true,
        edgeHitboxSize: 10,
        panMode: DEFAULT_PAN_MODE,
        showOwnedGearPane: false,
        libraryActiveTab: "devices" as "devices" | "owned",
        pages: [],
        activePage: "schematic",
        ...differentDocument(),
      });
    }
    // Establishing a blank / template document also re-arms autosave in case the
    // initial localStorage hydrate had failed (which leaves `hydrated` false).
    hydrated = true;
    get().saveToLocalStorage();
  },

  setSchematicName: (name) => {
    set({ schematicName: name });
    get().saveToLocalStorage();
  },

  patchEdgeData: (edgeId, patch) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      edges: state.edges.map((e) => {
        if (e.id !== edgeId) return e;
        const merged = { ...e.data!, ...patch };
        // Remove keys explicitly set to undefined so they don't persist in JSON
        for (const k of Object.keys(patch) as (keyof typeof patch)[]) {
          if (patch[k] === undefined) delete (merged as Record<string, unknown>)[k];
        }
        const strokeAffectingKeys = ["color", "directAttach", "signalType"] as const;
        const strokeAffected = strokeAffectingKeys.some((k) => k in patch);
        if (strokeAffected) {
          const strokeWidth = merged.directAttach ? 1 : 2;
          return {
            ...e,
            data: merged,
            style: { ...e.style, stroke: resolveEdgeStroke(merged), strokeWidth },
          };
        }
        return { ...e, data: merged };
      }),
    });
    get().saveToLocalStorage();
  },

  patchStubLabelData: (nodeId, patch) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      nodes: state.nodes.map((n) => {
        if (n.id !== nodeId || n.type !== "stub-label") return n;
        const merged = { ...(n.data as Record<string, unknown>), ...patch } as typeof n.data;
        for (const k of Object.keys(patch) as (keyof typeof patch)[]) {
          if (patch[k] === undefined) delete (merged as Record<string, unknown>)[k];
        }
        return { ...n, data: merged };
      }),
    });
    get().saveToLocalStorage();
  },

  setStubLabelMode: (nodeId, mode) => {
    const state = get();
    const tag = state.nodes.find((n) => n.id === nodeId && n.type === "stub-label");
    if (!tag) return;
    const linkedId = (tag.data as import("./types").StubLabelData).linkedConnectionId;
    // The tag and its partner — same linkedConnectionId, other end. Matching on the link
    // rather than on `side` also picks up a partner a #270-era file left in the other mode.
    const pairIds = new Set(
      state.nodes
        .filter((n) => n.type === "stub-label" && linkedId && (n.data as import("./types").StubLabelData).linkedConnectionId === linkedId)
        .map((n) => n.id),
    );
    pairIds.add(nodeId);
    // "full" is stored as unset, the way every tag saved before #270 reads.
    const stored = mode === DEFAULT_STUB_LABEL_MODE ? undefined : mode;
    const changed = state.nodes.some(
      (n) => pairIds.has(n.id) && (n.data as import("./types").StubLabelData).labelMode !== stored,
    );
    if (!changed) return;
    // One snapshot for the pair: undo puts both tags back together (#376).
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({
      nodes: state.nodes.map((n) => {
        if (!pairIds.has(n.id)) return n;
        const data = { ...(n.data as import("./types").StubLabelData) };
        if (stored) data.labelMode = stored;
        else delete data.labelMode;
        return { ...n, data } as typeof n;
      }),
    });
    get().saveToLocalStorage();
  },

  toggleStubLabelMode: (nodeId) => {
    const tag = get().nodes.find((n) => n.id === nodeId && n.type === "stub-label");
    if (!tag) return;
    const current = (tag.data as import("./types").StubLabelData).labelMode;
    get().setStubLabelMode(nodeId, current === "cableId" ? "full" : "cableId");
  },

  addTextStub: (nodeId, portId) => {
    const state = get();
    const device = state.nodes.find((n) => n.id === nodeId);
    if (!device || device.type !== "device") return;
    const port = (device.data as DeviceData).ports.find((p) => p.id === portId);
    if (!port) return;

    const nodeMap = new Map(state.nodes.map((n) => [n.id, n] as const));
    const positions = getPortAbsolutePositions(device, nodeMap, {
      useShortNames: state.useShortNames,
      wrapDeviceLabels: state.wrapDeviceLabels,
    });
    const wanted = portSide(port);
    // A port can expose two handles (bidirectional in/out, passthrough rear/front) on
    // opposite sides; anchor to the one on the port's natural outward side.
    const candidates = positions.filter((p) => p.portId === portId);
    const portPos =
      candidates.find((p) => p.side === wanted) ?? candidates[0];
    if (!portPos) return;

    const side = textStubSideForPort(portPos.side);
    const absPos = (n: SchematicNode): { x: number; y: number } => {
      let x = n.position.x;
      let y = n.position.y;
      let pid = n.parentId;
      while (pid) {
        const p = state.nodes.find((nn) => nn.id === pid);
        if (!p) break;
        x += p.position.x;
        y += p.position.y;
        pid = p.parentId;
      }
      return { x, y };
    };
    const boxAbs = textStubBoxPosition({ x: portPos.absX, y: portPos.absY }, side, STUB_W_EST);
    const parentId = device.parentId;
    const parentAbs = parentId
      ? absPos(state.nodes.find((n) => n.id === parentId)!)
      : { x: 0, y: 0 };

    const id = `text-stub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newNode: SchematicNode = {
      id,
      type: "text-stub",
      position: {
        x: Math.round(boxAbs.x - parentAbs.x),
        y: Math.round(boxAbs.y - parentAbs.y),
      },
      ...(parentId ? { parentId } : {}),
      zIndex: STUB_LABEL_Z_INDEX,
      selected: false,
      data: {
        text: "",
        signalType: port.signalType,
        anchorNodeId: nodeId,
        anchorPortId: portId,
        side,
        // Leave `placed` unset so the component re-anchors once React Flow has measured
        // the real box width (a wide text can shift a left-facing box's X).
      },
    } as SchematicNode;

    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({ nodes: renumberNodes([...state.nodes, newNode]), portContextMenu: null });
    get().saveToLocalStorage();
    // Drop straight into edit mode so the user can type the note text.
    get().setEditingNodeId(id);
  },

  updateTextStubText: (nodeId, text) => {
    const state = get();
    let changed = false;
    const nodes = state.nodes.map((n) => {
      if (n.id !== nodeId || n.type !== "text-stub") return n;
      if ((n.data as import("./types").TextStubData).text === text) return n;
      changed = true;
      return { ...n, data: { ...n.data, text } };
    });
    if (!changed) return;
    set({ nodes });
    get().saveToLocalStorage();
  },

  setDefaultConnectionType: (type) => {
    set({ defaultConnectionType: type });
    get().saveToLocalStorage();
  },

  convertEdgeToStubs: (edgeId, opts) => {
    const state = get();
    const edge = state.edges.find((e) => e.id === edgeId);
    if (!edge) return;
    if (edge.data?.linkedConnectionId) return; // already a stub leg

    const srcDevice = state.nodes.find((n) => n.id === edge.source);
    const tgtDevice = state.nodes.find((n) => n.id === edge.target);
    if (!srcDevice || !tgtDevice) return;

    const absPos = (n: typeof state.nodes[number]): { x: number; y: number } => {
      let x = n.position.x;
      let y = n.position.y;
      let pid = n.parentId;
      while (pid) {
        const p = state.nodes.find((nn) => nn.id === pid);
        if (!p) break;
        x += p.position.x;
        y += p.position.y;
        pid = p.parentId;
      }
      return { x, y };
    };

    // Resolve the real handle position using the same render-mirroring math the
    // stub-snap logic uses. Falls back to a device-edge approximation only when
    // the handle can't be resolved (unknown port id), which shouldn't happen in
    // practice since the edge already references the handle.
    const nodeMap = new Map(state.nodes.map((n) => [n.id, n] as const));
    const displayDefaults = {
      useShortNames: state.useShortNames,
      wrapDeviceLabels: state.wrapDeviceLabels,
    };
    const handlePosFor = (
      deviceNode: typeof state.nodes[number],
      handleId: string | null | undefined,
    ): { x: number; y: number; side: "left" | "right" } => {
      const positions = getPortAbsolutePositions(deviceNode, nodeMap, displayDefaults);
      const match = positions.find((p) => p.handleId === handleId);
      if (match) return { x: match.absX, y: match.absY, side: match.side };
      // Fallback: device vertical center on the appropriate edge.
      const dPos = absPos(deviceNode);
      const w = (deviceNode.measured?.width as number | undefined) ?? 144;
      const h = (deviceNode.measured?.height as number | undefined) ?? 48;
      const ports = (deviceNode.data as { ports?: Port[] }).ports ?? [];
      const baseId = (handleId ?? "").replace(/-(in|out|rear|front)$/, "");
      const port = ports.find((pp) => pp.id === baseId);
      let side: "left" | "right" = "right";
      if (port) {
        if (port.direction === "input") side = port.flipped ? "right" : "left";
        else if (port.direction === "output") side = port.flipped ? "left" : "right";
        else side = port.flipped ? "right" : "left";
      }
      return { x: side === "right" ? dPos.x + w : dPos.x, y: dPos.y + h / 2, side };
    };

    const srcHandle = handlePosFor(srcDevice, edge.sourceHandle);
    const tgtHandle = handlePosFor(tgtDevice, edge.targetHandle);

    const srcPlace = defaultStubPlacement({ x: srcHandle.x, y: srcHandle.y }, srcHandle.side);
    const tgtPlace = defaultStubPlacement({ x: tgtHandle.x, y: tgtHandle.y }, tgtHandle.side);
    // Round to integer pixels — any sub-pixel from the parent-chain walk would
    // make the edge router round port and stub handles to adjacent integers and
    // produce a 1-px jog at the endpoint. The 14-px box height divided by 2 is
    // an integer already, so this is just defending against deviceAbs drift.
    const srcStubAbs = { x: Math.round(srcPlace.pos.x), y: Math.round(srcPlace.pos.y) };
    const tgtStubAbs = { x: Math.round(tgtPlace.pos.x), y: Math.round(tgtPlace.pos.y) };
    const srcSide = srcPlace.handle;
    const tgtSide = tgtPlace.handle;

    const srcParentId = srcDevice.parentId;
    const tgtParentId = tgtDevice.parentId;
    const rawSrcParentAbs = srcParentId
      ? absPos(state.nodes.find((n) => n.id === srcParentId)!)
      : { x: 0, y: 0 };
    const rawTgtParentAbs = tgtParentId
      ? absPos(state.nodes.find((n) => n.id === tgtParentId)!)
      : { x: 0, y: 0 };
    const srcParentAbs = { x: Math.round(rawSrcParentAbs.x), y: Math.round(rawSrcParentAbs.y) };
    const tgtParentAbs = { x: Math.round(rawTgtParentAbs.x), y: Math.round(rawTgtParentAbs.y) };

    const linkedConnectionId = newLinkedConnectionId();
    const stubNodeIdSrc = `stub-${edge.id}-src`;
    const stubNodeIdTgt = `stub-${edge.id}-tgt`;
    const sigType = edge.data!.signalType;
    // Both tags start in the default stub tag mode — project override, then app
    // preference, then "full" (#377). Stamped here so a later change to either setting
    // leaves these tags alone; "full" stamps nothing, since unset already reads as "full".
    const labelMode = resolveDefaultStubLabelMode(state.defaultStubLabelMode, state.appDefaultStubLabelMode);
    const modeStamp = labelMode !== DEFAULT_STUB_LABEL_MODE ? { labelMode } : {};

    // Don't stamp data.placed yet — the X above assumes STUB_W_EST (80px), but
    // a wide cable label can produce a 200+ px box. tryPlace's overlap-correction
    // pass needs to run once after React Flow measures the real width, especially
    // for left-side stubs whose box extends back toward the device. Y is already
    // correct (computed from the real port handle row), so tryPlace will only
    // ever shift X here, not jump the stub.
    const srcStubNode: SchematicNode = {
      id: stubNodeIdSrc,
      type: "stub-label",
      position: { x: srcStubAbs.x - srcParentAbs.x, y: srcStubAbs.y - srcParentAbs.y },
      ...(srcParentId ? { parentId: srcParentId } : {}),
      zIndex: STUB_LABEL_Z_INDEX, // paint above connection lines (#178)
      data: { signalType: sigType, linkedConnectionId, side: "source", ...modeStamp },
    } as SchematicNode;
    const tgtStubNode: SchematicNode = {
      id: stubNodeIdTgt,
      type: "stub-label",
      position: { x: tgtStubAbs.x - tgtParentAbs.x, y: tgtStubAbs.y - tgtParentAbs.y },
      ...(tgtParentId ? { parentId: tgtParentId } : {}),
      zIndex: STUB_LABEL_Z_INDEX, // paint above connection lines (#178)
      data: { signalType: sigType, linkedConnectionId, side: "target", ...modeStamp },
    } as SchematicNode;

    const baseData = { ...edge.data! };
    delete (baseData as Record<string, unknown>).manualWaypoints;
    delete (baseData as Record<string, unknown>).autoRouteWaypoints;
    // Stubbing a bundled member removes it from the bundle (a stub has no trunk to share).
    const wasBundled = !!(baseData as Record<string, unknown>).bundleId;
    delete (baseData as Record<string, unknown>).bundleId;
    delete (baseData as Record<string, unknown>).unbundledHandles;

    const srcLeg: ConnectionEdge = {
      ...edge,
      id: `${edge.id}-src`,
      source: edge.source,
      sourceHandle: edge.sourceHandle,
      target: stubNodeIdSrc,
      targetHandle: srcSide,
      data: { ...baseData, linkedConnectionId },
    };
    const tgtLegData = { ...baseData, linkedConnectionId } as ConnectionEdge["data"];
    delete (tgtLegData as Record<string, unknown>).cableId;
    delete (tgtLegData as Record<string, unknown>).cableLength;
    delete (tgtLegData as Record<string, unknown>).multicableLabel;
    // Patch hops live on the source-side leg ONLY — duplicating them here would
    // double-book the panel ports and orphan them when the source leg unpatches.
    delete (tgtLegData as Record<string, unknown>).patchHops;
    delete (tgtLegData as Record<string, unknown>).patchSegments;
    // The custom middle label (data.label) is intentionally KEPT on the target
    // leg (#201): each leg carries the same logical connection's custom label so
    // it shows on both halves, between the cable ID and the stub-label box. Cable
    // ID stays source-leg-only (mirrored to the target leg via cableIdMap).
    const tgtLeg: ConnectionEdge = {
      ...edge,
      id: `${edge.id}-tgt`,
      source: stubNodeIdTgt,
      sourceHandle: tgtSide,
      target: edge.target,
      targetHandle: edge.targetHandle,
      data: tgtLegData,
    };

    pushUndo({ nodes: state.nodes, edges: state.edges });
    const newEdges = [...state.edges.filter((e) => e.id !== edgeId), srcLeg, tgtLeg];
    // Removing this member may drop its bundle below 2 — GC dangling membership + bundles.
    const gc = gcBundles(newEdges, state.bundles, bundleLeaver(state.nodes, state.autoRoute));
    set({
      // Stubbing a member can dissolve its bundle — drop the now-orphan junction anchors.
      nodes: reconcileBundleNodes(
        reconcileWaypointNodes([...state.nodes, srcStubNode, tgtStubNode], gc.edges),
        gc.edges,
        gc.bundles,
      ),
      edges: gc.edges,
      bundles: gc.bundles,
    });
    // A bulk stub summarises the unbundling itself rather than stacking one toast per member.
    if (wasBundled && !opts?.silentBundleToast) get().addToast("Removed from bundle (stubbed)", "info");
    get().saveToLocalStorage();
  },

  convertEdgesToStubs: (edgeIds) => {
    const state = get();
    const targets = edgeIds.filter((id) => {
      const edge = state.edges.find((e) => e.id === id);
      return !!edge && !edge.data?.linkedConnectionId;
    });
    // Counted before the loop, i.e. connections that were in a bundle when the batch
    // started: stubbing one member can dissolve a 2-member bundle, so by the time the
    // second member is stubbed it no longer reports itself as bundled.
    const unbundled = targets.filter(
      (id) => !!state.edges.find((e) => e.id === id)?.data?.bundleId,
    ).length;
    runAsSingleUndoStep(targets, (id) => get().convertEdgeToStubs(id, { silentBundleToast: true }));
    if (unbundled > 0) {
      get().addToast(
        unbundled === 1
          ? "Removed from bundle (stubbed)"
          : `Removed ${unbundled} connections from their bundle (stubbed)`,
        "info",
      );
    }
  },

  collapseStubsForEdges: (edgeIds) => {
    const state = get();
    // Both legs of one stubbed connection can be selected — collapse each pair once.
    const seen = new Set<string>();
    const targets: string[] = [];
    for (const id of edgeIds) {
      const linkedId = state.edges.find((e) => e.id === id)?.data?.linkedConnectionId;
      if (!linkedId || seen.has(linkedId)) continue;
      seen.add(linkedId);
      targets.push(id);
    }
    runAsSingleUndoStep(targets, (id) => get().collapseStubsForEdge(id));
  },

  collapseStubsForEdge: (edgeId) => {
    const state = get();
    const edge = state.edges.find((e) => e.id === edgeId);
    if (!edge) return;
    const linkedId = edge.data?.linkedConnectionId;
    if (!linkedId) return;

    const linkedEdges = state.edges.filter((e) => e.data?.linkedConnectionId === linkedId);
    if (linkedEdges.length < 2) return;
    const srcLeg = linkedEdges.find((e) => {
      const src = state.nodes.find((n) => n.id === e.source);
      return src?.type !== "stub-label";
    });
    const tgtLeg = linkedEdges.find((e) => {
      const tgt = state.nodes.find((n) => n.id === e.target);
      return tgt?.type !== "stub-label";
    });
    if (!srcLeg || !tgtLeg) return;

    const stubIds = new Set<string>();
    for (const e of linkedEdges) {
      const src = state.nodes.find((n) => n.id === e.source);
      const tgt = state.nodes.find((n) => n.id === e.target);
      if (src?.type === "stub-label") stubIds.add(src.id);
      if (tgt?.type === "stub-label") stubIds.add(tgt.id);
    }

    // Reconstruct a single direct edge. Use srcLeg as the metadata canonical
    // (it's where cableId/label live after migration/conversion).
    const mergedData = { ...srcLeg.data! };
    delete (mergedData as Record<string, unknown>).linkedConnectionId;

    const directId = srcLeg.id.endsWith("-src") ? srcLeg.id.slice(0, -4) : `merged-${srcLeg.id}`;
    const directEdge: ConnectionEdge = {
      ...srcLeg,
      id: directId,
      source: srcLeg.source,
      sourceHandle: srcLeg.sourceHandle,
      target: tgtLeg.target,
      targetHandle: tgtLeg.targetHandle,
      data: mergedData,
    };

    pushUndo({ nodes: state.nodes, edges: state.edges });
    const newEdges = [...state.edges.filter((e) => e.data?.linkedConnectionId !== linkedId), directEdge];
    set({
      nodes: reconcileWaypointNodes(state.nodes.filter((n) => !stubIds.has(n.id)), newEdges),
      edges: newEdges,
    });
    get().saveToLocalStorage();
  },

  batchPatchEdgeData: (changes) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const changeMap = new Map(changes.map((c) => [c.edgeId, c.patch]));
    set({
      edges: state.edges.map((e) => {
        const patch = changeMap.get(e.id);
        if (!patch) return e;
        const merged = { ...e.data!, ...patch };
        for (const k of Object.keys(patch) as (keyof typeof patch)[]) {
          if (patch[k] === undefined) delete (merged as Record<string, unknown>)[k];
        }
        // If the patch can affect the rendered stroke, recompute it.
        const strokeAffectingKeys = ["color", "directAttach", "signalType"] as const;
        const strokeAffected = strokeAffectingKeys.some((k) => k in patch);
        if (strokeAffected) {
          const strokeWidth = merged.directAttach ? 1 : 2;
          return {
            ...e,
            data: merged,
            style: { ...e.style, stroke: resolveEdgeStroke(merged), strokeWidth },
          };
        }
        return { ...e, data: merged };
      }),
    });
    get().saveToLocalStorage();
  },

  setManualWaypoints: (edgeId, waypoints) => {
    const state = get();
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const newEdges = state.edges.map((e) =>
      e.id === edgeId
        ? { ...e, data: { ...e.data!, manualWaypoints: waypoints, autoRouteWaypoints: undefined } }
        : e,
    );
    set({
      edges: newEdges,
      nodes: reconcileWaypointNodes(state.nodes, newEdges),
    });
    get().saveToLocalStorage();
  },

  clearManualWaypoints: (edgeId) => {
    const state = get();
    const edge = state.edges.find((e) => e.id === edgeId);
    if (!edge) return;

    const hasManual = !!edge.data?.manualWaypoints;

    // If this is a leg of a stubbed connection, "Reset Route" should also re-place its
    // stub labels: clear `placed`/`userMoved` so StubLabelNode.tryPlace re-anchors them
    // to their ports. This is the escape hatch for #182 — a stub frozen out of alignment
    // (e.g. left behind after a device move) previously couldn't be corrected because
    // Reset Route only touched edge waypoints (and bailed entirely when there were none).
    const linkedId = edge.data?.linkedConnectionId;
    const stubIdsToReset = new Set<string>();
    if (linkedId) {
      for (const n of state.nodes) {
        if (n.type !== "stub-label") continue;
        const d = n.data as import("./types").StubLabelData;
        if (d.linkedConnectionId !== linkedId) continue;
        if (d.placed === true || d.userMoved === true) stubIdsToReset.add(n.id);
      }
    }

    if (!hasManual && stubIdsToReset.size === 0) return;

    pushUndo({ nodes: state.nodes, edges: state.edges });

    const newEdges = hasManual
      ? state.edges.map((e) => {
          if (e.id !== edgeId) return e;
          const { manualWaypoints: _mw, ...restData } = e.data!;
          return { ...e, data: restData as ConnectionEdge["data"] };
        })
      : state.edges;

    let newNodes = hasManual ? reconcileWaypointNodes(state.nodes, newEdges) : state.nodes;
    if (stubIdsToReset.size > 0) {
      newNodes = newNodes.map((n) => {
        if (!stubIdsToReset.has(n.id) || n.type !== "stub-label") return n;
        const d = n.data as import("./types").StubLabelData;
        return { ...n, data: { ...d, placed: false, userMoved: false } };
      });
    }

    set({ edges: newEdges, nodes: newNodes });
    get().saveToLocalStorage();
  },

  clearAllManualWaypoints: () => {
    const state = get();
    const hasTrunkRoute = Object.values(state.bundles).some((b) => b.trunkWaypoints);
    if (!hasTrunkRoute && !state.edges.some((e) => e.data?.manualWaypoints?.length || e.data?.unbundledHandles)) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const newEdges = state.edges.map((e) => {
      if (!e.data?.manualWaypoints?.length && !e.data?.unbundledHandles) return e;
      // Strip the manual route, the auto-route-frozen flag and any handles set aside by a bundle,
      // so the edge re-routes fresh.
      const { manualWaypoints: _mw, autoRouteWaypoints: _ar, unbundledHandles: _uh, ...restData } = e.data;
      return { ...e, data: restData as ConnectionEdge["data"] };
    });
    const bundles = hasTrunkRoute
      ? Object.fromEntries(Object.entries(state.bundles).map(([id, b]) => [id, withTrunk(b, undefined)]))
      : state.bundles;
    set({
      edges: newEdges,
      bundles,
      nodes: reconcileBundleNodes(reconcileWaypointNodes(state.nodes, newEdges), newEdges, bundles),
    });
    get().saveToLocalStorage();
  },

  // ── Connection bundling ───────────────────────────────────────────────
  createBundle: (edgeIds) => {
    const state = get();
    const ids = edgeIds.filter((id) => state.edges.some((e) => e.id === id && e.data?.signalType));
    if (ids.length < 2) {
      get().addToast("Select at least 2 connections to bundle", "info");
      return;
    }
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const id = newBundleId();
    // The trunk takes over the path the members were on, and their own handles step aside: left
    // in place they would send every cable out along its old path and back to the trunk.
    const way = trunkAlongMembers(state.edges.filter((e) => ids.includes(e.id)), state.nodes, state.routedEdges, state.bundles);
    const join = bundleJoiner(id, state.nodes);
    const joined = state.edges.map((e) =>
      ids.includes(e.id) ? join(e) : e,
    );
    const meta: BundleMeta = {
      id,
      ...(way?.trunk ? { trunkWaypoints: way.trunk } : {}),
      ...(way?.unfrozen ? { unfrozenTrunkWaypoints: way.unfrozen } : {}),
    };
    // Taking members out of another bundle can leave that one with a single cable.
    const { edges, bundles } = gcBundles(joined, { ...state.bundles, [id]: meta }, bundleLeaver(state.nodes, state.autoRoute));
    // Spawn the bundle's break-in/break-out anchors. The members are already routed, so their
    // waypoint endpoints give the exact pin Ys — the anchors land on the cables, not at the
    // (possibly very tall) device's vertical center.
    let nodes = reconcileBundleNodes(
      reconcileWaypointNodes(state.nodes, edges), edges, bundles, routedEndpointY(state.routedEdges),
    );
    if (way && !way.trunk) {
      const { in: jin, out: jout } = bundleJunctionsFor(nodes, id);
      nodes = nodes.map((n) => n === jin ? { ...n, position: way.in } : n === jout ? { ...n, position: way.out } : n);
    }
    set({ edges, bundles, nodes });
    get().saveToLocalStorage();
  },
  dissolveBundle: (bundleId) => {
    const state = get();
    if (!state.bundles[bundleId]) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const leave = bundleLeaver(state.nodes, state.autoRoute);
    const edges = state.edges.map((e) => (e.data?.bundleId === bundleId ? leave(e) : e));
    const { [bundleId]: _gone, ...bundles } = state.bundles;
    // Drop the dissolved bundle's now-orphan junction anchors.
    const nodes = reconcileBundleNodes(reconcileWaypointNodes(state.nodes, edges), edges, bundles);
    set({ edges, bundles, nodes });
    get().saveToLocalStorage();
  },
  addToBundle: (bundleId, edgeIds) => {
    const state = get();
    if (!state.bundles[bundleId]) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const join = bundleJoiner(bundleId, state.nodes);
    const joined = state.edges.map((e) =>
      edgeIds.includes(e.id) && e.data?.signalType && e.data.bundleId !== bundleId ? join(e) : e,
    );
    const { edges, bundles } = gcBundles(joined, state.bundles, bundleLeaver(state.nodes, state.autoRoute));
    // Anchors already exist for a live bundle (no-op); reconcile only spawns if somehow missing.
    const nodes = reconcileBundleNodes(
      reconcileWaypointNodes(state.nodes, edges), edges, bundles, routedEndpointY(state.routedEdges),
    );
    set({ edges, bundles, nodes });
    get().saveToLocalStorage();
  },
  removeFromBundle: (edgeIds) => {
    const state = get();
    if (!state.edges.some((e) => edgeIds.includes(e.id) && e.data?.bundleId)) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const leave = bundleLeaver(state.nodes, state.autoRoute);
    const edges = state.edges.map((e) => (edgeIds.includes(e.id) && e.data?.bundleId ? leave(e) : e));
    // Auto-dissolve any bundle that dropped below 2 members, then drop its orphan anchors.
    const gc = gcBundles(edges, state.bundles, bundleLeaver(state.nodes, state.autoRoute));
    const nodes = reconcileBundleNodes(reconcileWaypointNodes(state.nodes, gc.edges), gc.edges, gc.bundles);
    set({ edges: gc.edges, bundles: gc.bundles, nodes });
    get().saveToLocalStorage();
  },
  setBundleMeta: (bundleId, patch) => {
    const state = get();
    if (!state.bundles[bundleId]) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });
    set({ bundles: { ...state.bundles, [bundleId]: { ...state.bundles[bundleId], ...patch } } });
    get().saveToLocalStorage();
  },
  setBundleTrunkWaypoints: (bundleId, trunkWaypoints) => {
    const state = get();
    const meta = state.bundles[bundleId];
    if (!meta) return;
    pushUndo({ nodes: state.nodes, edges: state.edges });
    const bundles = { ...state.bundles, [bundleId]: withTrunk(meta, trunkWaypoints) };
    set({ bundles, nodes: reconcileBundleNodes(state.nodes, state.edges, bundles) });
    get().saveToLocalStorage();
  },

  computeSimpleRoutes: (rfInstance) => {
    // Simple orthogonal L-shapes — no A*, no penalties, instant.
    // Used when autoRoute is off for lag-free editing.
    const state = get();
    const results: Record<string, RoutedEdge> = {};

    // Hidden adapters splice into one connection drawn straight through, exactly as on
    // the A* path — and the hidden set is published from here too, or nothing hides
    // while auto-route is off (#425).
    // Connections of a hidden signal type get no route here either, or drawn ones hop over them.
    const hiddenSignals = new Set(state.hiddenSignalTypes ? state.hiddenSignalTypes.split(",") : []);
    const shownEdges = hiddenSignals.size > 0
      ? state.edges.filter((e) => !hiddenSignals.has(e.data?.signalType ?? ""))
      : state.edges;
    const splice = spliceHiddenAdapters(state.nodes, state.edges, shownEdges, state.hideAdapters, true);

    // Bundle members route along one shared trunk (straight L-gather + trunk + L-fan, no
    // A*). Tally present members per bundle; a bundle is live only with ≥2 members.
    // Tallied over the edges this pass actually draws (hidden adapter runs spliced), the
    // same "present in this pass" rule edgeRouter uses — tallying the raw edge list let a
    // spliced run's bundle-mate wait for a partner that never arrives, and go unrouted.
    const bundleCounts = new Map<string, number>();
    for (const e of splice.edges) {
      const bid = e.data?.bundleId;
      if (bid) bundleCounts.set(bid, (bundleCounts.get(bid) ?? 0) + 1);
    }
    const bundleGroups = new Map<string, BundleEndpoint[]>();

    // Handle resolution has to match the A* router's (edgeRouter.getHandlePositions +
    // resolveHandle + nearestStubHandle) or the same schematic terminates its wires
    // somewhere else the moment auto-route is switched off.
    type Bound = { id?: string | null; x: number; y: number; width: number; height: number };
    /** Heal a stale bare↔directional handle ref. A port that became bidirectional renders
     *  `-in`/`-out`; an edge authored against the bare id would otherwise miss entirely and
     *  the connection would render as nothing at all. */
    const resolveBound = (
      bounds: { source?: Bound[] | null; target?: Bound[] | null } | null | undefined,
      handleId: string | null | undefined,
      role: "source" | "target",
    ): Bound | undefined => {
      if (handleId == null) return undefined;
      const all = [...(bounds?.source ?? []), ...(bounds?.target ?? [])];
      const preferred = role === "source" ? "-out" : "-in";
      const other = role === "source" ? "-in" : "-out";
      return (
        all.find((h) => h.id === handleId) ??
        all.find((h) => h.id === `${handleId}${preferred}`) ??
        all.find((h) => h.id === `${handleId}${other}`) ??
        (/-(in|out)$/.test(handleId)
          ? all.find((h) => h.id === handleId.replace(/-(in|out)$/, ""))
          : undefined)
      );
    };

    for (const edge of splice.edges) {
      const srcInternal = rfInstance.getInternalNode(edge.source);
      const tgtInternal = rfInstance.getInternalNode(edge.target);
      if (!srcInternal || !tgtInternal) continue;

      const srcBounds = srcInternal.internals.handleBounds;
      const tgtBounds = tgtInternal.internals.handleBounds;
      const srcAbs = srcInternal.internals.positionAbsolute;
      const tgtAbs = tgtInternal.internals.positionAbsolute;

      // Find the handle positions
      let srcHandle = resolveBound(srcBounds, edge.sourceHandle, "source");
      let tgtHandle = resolveBound(tgtBounds, edge.targetHandle, "target");
      if (!srcHandle || !tgtHandle) continue;

      // Stub labels: the stored l/r handle is only the creation-time guess, so re-pick the
      // side facing the adjacent route point — otherwise the wire crosses over the label
      // box to reach the stale side. The label's connecting handle is vertically centred
      // by construction (top: 50% of the box), which is exact where the DOM's sub-pixel
      // bounds are not. Toward-X must be the same point edgeRouter's nearestStubHandle
      // uses (first/last path handle when the connection is hand-routed, far handle
      // otherwise) or the two builders pick opposite sides on the same schematic.
      const srcIsStub = srcInternal.type === "stub-label";
      const tgtIsStub = tgtInternal.type === "stub-label";
      const centerXOf = (b: Bound, abs: { x: number }) => abs.x + b.x + b.width / 2;
      const mw = edge.data?.manualWaypoints;
      if (srcIsStub) {
        const side = nearestStubHandleSide(
          srcAbs.x,
          srcInternal.measured?.width ?? STUB_W_EST,
          mw?.length ? mw[0].x : centerXOf(tgtHandle, tgtAbs),
        );
        srcHandle = resolveBound(srcBounds, side, "source") ?? srcHandle;
      }
      if (tgtIsStub) {
        const side = nearestStubHandleSide(
          tgtAbs.x,
          tgtInternal.measured?.width ?? STUB_W_EST,
          mw?.length ? mw[mw.length - 1].x : centerXOf(srcHandle, srcAbs),
        );
        tgtHandle = resolveBound(tgtBounds, side, "target") ?? tgtHandle;
      }
      const handleCenterY = (
        b: Bound, abs: { y: number }, isStub: boolean, measuredH: number | undefined,
      ) => (isStub && (b.id === "l" || b.id === "r")
        ? abs.y + (measuredH ?? STUB_H_EST) / 2
        : abs.y + b.y + b.height / 2);

      const sx = Math.round(srcAbs.x + srcHandle.x + srcHandle.width / 2);
      const sy = Math.round(handleCenterY(srcHandle, srcAbs, srcIsStub, srcInternal.measured?.height));
      const tx = Math.round(tgtAbs.x + tgtHandle.x + tgtHandle.width / 2);
      const ty = Math.round(handleCenterY(tgtHandle, tgtAbs, tgtIsStub, tgtInternal.measured?.height));

      // Bundle members defer to the shared-trunk pass below.
      const bid = edge.data?.bundleId;
      if (bid && (bundleCounts.get(bid) ?? 0) >= 2) {
        let group = bundleGroups.get(bid);
        if (!group) { group = []; bundleGroups.set(bid, group); }
        group.push({
          edgeId: edge.id, srcX: sx, srcY: sy, tgtX: tx, tgtY: ty,
          manualWaypoints: edge.data?.manualWaypoints,
        });
        continue;
      }

      // Use manual waypoints if present (frozen from A* or user-placed), otherwise L-shape
      let simplified: { x: number; y: number }[];
      const manualWp = edge.data?.manualWaypoints;
      if (manualWp && manualWp.length > 0) {
        const raw = [{ x: sx, y: sy }, ...manualWp, { x: tx, y: ty }];
        simplified = simplifyWaypoints(orthogonalize(raw));
      } else if (Math.abs(sy - ty) < 2) {
        simplified = [{ x: sx, y: sy }, { x: tx, y: ty }];
      } else {
        const midX = Math.round((sx + tx) / 2);
        simplified = [
          { x: sx, y: sy },
          { x: midX, y: sy },
          { x: midX, y: ty },
          { x: tx, y: ty },
        ];
      }

      const svgPath = waypointsToSvgPath(simplified);

      const midPt = simplified[Math.floor(simplified.length / 2)];
      results[edge.id] = {
        edgeId: edge.id,
        svgPath,
        waypoints: simplified,
        segments: extractSegments(simplified),
        labelX: midPt.x,
        labelY: midPt.y,
        turns: "simple",
        crossingPoints: [],
      };
    }

    // Shared-trunk pass for bundles: straight L-gather → trunk → L-fan per member, plus
    // one synthetic `bundle:<id>` trunk route for the overlay layer.
    for (const [bid, members] of bundleGroups) {
      if (members.length < 2) continue;
      const meta = state.bundles[bid];
      // Break-in / break-out points: a user trunk override wins; otherwise the bundle's junction
      // nodes are authoritative (matches the A* path in edgeRouter); fall back to computeBundleTrunk.
      const { in: jin, out: jout } = bundleJunctionsFor(state.nodes, bid);
      let entry: { x: number; y: number }, exit: { x: number; y: number }, trunk: { x: number; y: number }[];
      if (meta?.trunkWaypoints && meta.trunkWaypoints.length >= 2) {
        entry = meta.trunkWaypoints[0];
        exit = meta.trunkWaypoints[meta.trunkWaypoints.length - 1];
        trunk = meta.trunkWaypoints;
      } else {
        const bt = computeBundleTrunk(members);
        entry = jin ? jin.position : bt.entry;
        exit = jout ? jout.position : bt.exit;
        trunk = [entry, exit];
      }
      for (const m of members) {
        // Comb shape, matching the A* router: gather horizontal at the port row with the
        // vertical AT the break-in column, and — critically — fan vertical AT the break-out
        // column before the horizontal into the target. (Plain orthogonalize bends
        // horizontal-first, which ran every member along the trunk row and dropped a shared
        // vertical pressed against the target device — members flattened into one
        // unselectable stack.) User waypoints on a member shape its gather/fan legs.
        const { gather, fan } = splitMemberWaypoints(m.manualWaypoints, entry, exit);
        const pre = gather.length
          ? [{ x: m.srcX, y: m.srcY }, ...gather, entry]
          : [{ x: m.srcX, y: m.srcY }, { x: entry.x, y: m.srcY }, entry];
        const post = fan.length
          ? [exit, ...fan, { x: m.tgtX, y: m.tgtY }]
          : [exit, { x: exit.x, y: m.tgtY }, { x: m.tgtX, y: m.tgtY }];
        const wp = simplifyWaypoints(orthogonalize([
          ...pre,
          ...trunk.slice(1, -1), // user-shaped trunk interior (empty for the default straight trunk)
          ...post,
        ]));
        const midPt = wp[Math.floor(wp.length / 2)];
        results[m.edgeId] = {
          edgeId: m.edgeId, svgPath: waypointsToSvgPath(wp), waypoints: wp,
          segments: extractSegments(wp), labelX: midPt.x, labelY: midPt.y,
          turns: "bundle", crossingPoints: [],
        };
      }
      const trunkWp = simplifyWaypoints(orthogonalize(trunk.map((p) => ({ x: p.x, y: p.y }))));
      const tMid = trunkWp[Math.floor(trunkWp.length / 2)] ?? entry;
      results[`bundle:${bid}`] = {
        edgeId: `bundle:${bid}`, svgPath: waypointsToSvgPath(trunkWp), waypoints: trunkWp,
        segments: extractSegments(trunkWp), labelX: tMid.x, labelY: tMid.y,
        turns: "trunk", crossingPoints: [],
      };
    }

    // Map virtual edge routes (hidden adapters) back to their primary real edge IDs —
    // the same remap applyRoutingResult does for the A* result.
    for (const [virtualId, mapping] of splice.virtualEdgeSources) {
      const route = results[virtualId];
      if (route) {
        results[mapping.primaryEdgeId] = { ...route, edgeId: mapping.primaryEdgeId };
        delete results[virtualId];
      }
    }

    // Detect crossings so line hops render in manual mode too.
    const stubbedIds = new Set(state.edges.filter((e) => e.data?.stubbed).map((e) => e.id));
    const entries = Object.values(results).filter((r) => !stubbedIds.has(r.edgeId) && !r.edgeId.startsWith("bundle:"));
    const segCount = entries.reduce((n, r) => n + r.segments.length, 0);
    const overBudget = entries.length > 400 || segCount * segCount > 250_000;
    if (!overBudget) {
      const arcMap = new Map<string, CrossingPoint[]>();
      const gapMap = new Map<string, CrossingPoint[]>();
      for (const r of entries) {
        arcMap.set(r.edgeId, []);
        gapMap.set(r.edgeId, []);
      }
      for (let i = 0; i < entries.length; i++) {
        for (let j = i + 1; j < entries.length; j++) {
          const a = entries[i];
          const b = entries[j];
          for (const sa of a.segments) {
            for (const sb of b.segments) {
              if (segmentsCross(sa, sb)) {
                const h = sa.axis === "h" ? sa : sb;
                const v = sa.axis === "v" ? sa : sb;
                const pt: CrossingPoint = { x: v.x1, y: h.y1 };
                if (sa.axis === "h") {
                  arcMap.get(a.edgeId)!.push(pt);
                  gapMap.get(b.edgeId)!.push(pt);
                } else {
                  arcMap.get(b.edgeId)!.push(pt);
                  gapMap.get(a.edgeId)!.push(pt);
                }
              }
            }
          }
        }
      }
      for (const r of entries) {
        const arcs = arcMap.get(r.edgeId)!;
        const gaps = gapMap.get(r.edgeId)!;
        if (arcs.length || gaps.length) {
          r.crossingPoints = [...arcs, ...gaps];
          r.svgPathWithHops = waypointsToSvgPathWithHops(r.waypoints, arcs, gaps);
        }
      }
    }

    const syncedNodes = syncHiddenAdapterStyles(state.nodes, splice.hiddenAdapterNodeIds);
    set({
      routedEdges: results,
      ...(syncedNodes !== state.nodes ? { nodes: syncedNodes } : {}),
      hiddenAdapterNodeIds: splice.hiddenAdapterNodeIds,
      hiddenVirtualEdgeIds: splice.hiddenVirtualEdgeIds,
      virtualEdgeGradients: splice.virtualEdgeGradients,
    });
  },

  recomputeRoutes: (rfInstance) => {
    const state = get();
    const hiddenSet = state.hiddenSignalTypes ? new Set(state.hiddenSignalTypes.split(",")) : null;
    let visibleEdges = hiddenSet
      ? state.edges.filter((e) => !hiddenSet.has(e.data?.signalType ?? ""))
      : state.edges;

    // --- Adapter visibility: compute hidden adapters and virtual edges ---
    const splice = spliceHiddenAdapters(state.nodes, state.edges, visibleEdges, state.hideAdapters);
    const { hiddenAdapterNodeIds, hiddenVirtualEdgeIds, virtualEdgeGradients, virtualEdgeSources } = splice;
    visibleEdges = splice.edges;

    // Exclude hidden adapters AND off-canvas devices (virtual patch panels) from
    // obstacle computation — neither is rendered, so neither should block routes.
    const offCanvasIds = new Set(
      state.nodes
        .filter((n) => n.type === "device" && (n.data as DeviceData).offCanvas)
        .map((n) => n.id),
    );
    const routingNodes = (hiddenAdapterNodeIds.size > 0 || offCanvasIds.size > 0)
      ? state.nodes.filter((n) => !hiddenAdapterNodeIds.has(n.id) && !offCanvasIds.has(n.id))
      : state.nodes;

    // Hand the heavy A* off to the routing worker. Build the DOM-derived handle snapshot here
    // (needs rfInstance), tag the request with a monotonic seq, stash the main-thread-only context
    // (virtual-edge remap + adapter visibility) for the matching apply step, and post. The result
    // is applied asynchronously by applyRoutingResult; stale/superseded seqs are discarded there.
    if (!routingHandlerRegistered) {
      setRoutingResultHandler(applyRoutingResult);
      routingHandlerRegistered = true;
    }
    const handles = buildHandleSnapshot(routingNodes, rfInstance);

    // Stub↔port colinearity heal: a stub handle a few px off its partner port's TRUE
    // (DOM-measured) row kinks the wire at the label. This is the only place port truth
    // exists. Corrections change nodeDigest, which re-fires routing with aligned stubs;
    // idempotent (healed stubs fall inside the dead-band next pass).
    const healedStubNodes = healStubPortAlignment(state.nodes, state.edges, handles);
    if (healedStubNodes) {
      set({ nodes: healedStubNodes });
      return;
    }

    routeSeq += 1;
    pendingRouteCtx = {
      seq: routeSeq,
      virtualEdgeSources,
      hiddenAdapterNodeIds,
      hiddenVirtualEdgeIds,
      virtualEdgeGradients,
    };
    requestRoutes({
      seq: routeSeq,
      nodes: routingNodes,
      edges: visibleEdges,
      handles,
      bundles: state.bundles,
      debug: state.debugEdges,
      routingParams: (globalThis as Record<string, unknown>).__routingParams as Record<string, number> | undefined,
    });
  },

  cancelRouting: () => {
    // Stop the running portfolio in the worker pool (#207). Drop the pending apply context so any
    // straggler result is discarded, then clear the indicator. Auto-route stays ON: we abort only
    // THIS pass; the last committed routedEdges (a complete, consistent map) is kept as-is, and a
    // later edit re-fires routing normally.
    if (!get().isRouting) return;
    cancelRoutingClient();
    pendingRouteCtx = null;
    set({ isRouting: false });
  },

  toggleAutoRoute: () => {
    const state = get();
    if (state.autoRouteConfirmPending) return; // Dialog already open

    if (state.autoRoute) {
      // Toggling OFF — check if we need to show the confirmation dialog
      const stash = state._edgeWaypointStash;
      if (!stash) {
        // No stash (file opened with auto-route ON) — just freeze routes, no dialog
        pushUndo({ nodes: state.nodes, edges: state.edges, autoRoute: state.autoRoute });
        get().confirmAutoRouteOff(true);
        return;
      }
      const pref = localStorage.getItem("easyschematic-autoroute-pref");
      if (pref === "keep") {
        pushUndo({ nodes: state.nodes, edges: state.edges, autoRoute: state.autoRoute });
        get().confirmAutoRouteOff(true);
      } else if (pref === "revert") {
        pushUndo({ nodes: state.nodes, edges: state.edges, autoRoute: state.autoRoute });
        get().confirmAutoRouteOff(false);
      } else {
        // "ask" (default) — show dialog, don't push undo yet
        set({ autoRouteConfirmPending: true });
      }
    } else {
      // Toggling ON — stash current waypoint state, then clear auto-generated waypoints
      pushUndo({ nodes: state.nodes, edges: state.edges, autoRoute: state.autoRoute });
      const stash: Record<string, { manualWaypoints: { x: number; y: number }[]; autoRouteWaypoints?: boolean } | null> = {};
      for (const e of state.edges) {
        stash[e.id] = e.data?.manualWaypoints?.length
          ? { manualWaypoints: e.data.manualWaypoints, autoRouteWaypoints: e.data.autoRouteWaypoints }
          : null;
      }
      const updatedEdges = state.edges.map((e) => {
        if (!e.data?.autoRouteWaypoints) return e;
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { manualWaypoints, autoRouteWaypoints, ...restData } = e.data;
        return { ...e, data: restData };
      }) as typeof state.edges;
      const bundles = Object.fromEntries(
        Object.entries(state.bundles).map(([id, meta]) => [id, unfreezeBundle(meta)]),
      );
      set({
        autoRoute: true,
        edges: updatedEdges,
        bundles,
        nodes: reconcileBundleNodes(reconcileWaypointNodes(state.nodes, updatedEdges), updatedEdges, bundles),
        _edgeWaypointStash: stash,
        _bundleStash: state.bundles,
        _stashMembership: Object.fromEntries(state.edges.flatMap((e) => e.data?.bundleId ? [[e.id, e.data.bundleId]] : [])),
      });
    }
  },

  confirmAutoRouteOff: (preserve) => {
    const state = get();
    // Push undo if called from dialog (pending = true means undo wasn't pushed yet)
    if (state.autoRouteConfirmPending) {
      pushUndo({ nodes: state.nodes, edges: state.edges, autoRoute: true });
    }

    if (preserve) {
      // Keep A* routes — freeze as manual waypoints
      const updatedEdges = state.edges.map((e) => {
        const route = state.routedEdges[e.id];
        if (!route || route.waypoints.length <= 2) return e;
        if (e.data?.manualWaypoints?.length && !e.data.autoRouteWaypoints) return e;
        const interior = frozenHandles(state, e, route);
        if (interior.length === 0) return e;
        return {
          ...e,
          data: { ...e.data!, manualWaypoints: interior, autoRouteWaypoints: true },
        };
      }) as typeof state.edges;
      const bundles = Object.fromEntries(Object.entries(state.bundles).map(([id, meta]) =>
        [id, freezeBundle(meta, state.routedEdges[trunkRouteId(id)]?.waypoints)]));
      set({
        autoRoute: false,
        edges: updatedEdges,
        bundles,
        nodes: reconcileBundleNodes(reconcileWaypointNodes(state.nodes, updatedEdges), updatedEdges, bundles),
        _edgeWaypointStash: null,
        _bundleStash: null,
        _stashMembership: null,
        autoRouteConfirmPending: false,
      });
    } else {
      // Restore previous — use stash
      const stash = state._edgeWaypointStash;
      const updatedEdges = state.edges.map((e) => {
        const sameBundle = !state._stashMembership || state._stashMembership[e.id] === e.data?.bundleId;
        if (stash && e.id in stash && sameBundle) {
          const saved = stash[e.id];
          if (saved === null) {
            if (!e.data) return e;
            const { manualWaypoints: _, autoRouteWaypoints: _a, ...restData } = e.data;
            return { ...e, data: restData as typeof e.data };
          }
          return { ...e, data: { ...e.data!, manualWaypoints: saved.manualWaypoints, autoRouteWaypoints: saved.autoRouteWaypoints } };
        }
        // Edge not in stash — freeze A* route
        const route = state.routedEdges[e.id];
        if (!route || route.waypoints.length <= 2) return e;
        if (e.data?.manualWaypoints?.length && !e.data.autoRouteWaypoints) return e;
        const interior = frozenHandles(state, e, route);
        if (interior.length === 0) return e;
        return {
          ...e,
          data: { ...e.data!, manualWaypoints: interior, autoRouteWaypoints: true },
        };
      }) as typeof state.edges;
      const bundles = Object.fromEntries(Object.entries(state.bundles).map(([id, meta]) => {
        const saved = state._bundleStash?.[id];
        if (!saved) return [id, freezeBundle(meta, state.routedEdges[trunkRouteId(id)]?.waypoints)];
        const back = withTrunk(meta, saved.trunkWaypoints);
        return [id, saved.unfrozenTrunkWaypoints
          ? { ...back, unfrozenTrunkWaypoints: saved.unfrozenTrunkWaypoints } : back];
      }));
      set({
        autoRoute: false,
        edges: updatedEdges,
        bundles,
        nodes: reconcileBundleNodes(reconcileWaypointNodes(state.nodes, updatedEdges), updatedEdges, bundles),
        _edgeWaypointStash: null,
        _bundleStash: null,
        _stashMembership: null,
        autoRouteConfirmPending: false,
        routedEdges: {},
      });
    }
  },

  cancelAutoRouteOff: () => {
    set({ autoRouteConfirmPending: false });
  },

  toggleDebugEdges: () => {
    set((s) => ({ debugEdges: !s.debugEdges }));
  },
  bumpRoutingParams: () => {
    set((s) => ({ routingParamVersion: s.routingParamVersion + 1 }));
  },

  setResizeGuides: (guides) => {
    set({ resizeGuides: guides });
  },
}));

/** Re-read the custom device library (templates + groups/order) from localStorage. */
export function reloadCustomTemplatesFromStorage(): void {
  const customTemplates = loadCustomTemplates();
  const meta = loadCustomTemplateMeta(customTemplates);
  useSchematicStore.setState({
    customTemplates,
    customTemplateGroups: meta.groups,
    customTemplateOrder: meta.order,
    customTemplateGroupAssignments: meta.groupAssignments,
  });
}

// The open file's own types are the type registry's `document` layer: every load path sets
// `documentTypes`, and this keeps the registry in step (synchronously, before the render).
useSchematicStore.subscribe((s, prev) => {
  if (s.documentTypes !== prev.documentTypes) registerTypes("document", s.documentTypes);
});

// Keep every open tab's device library in step with the shared localStorage (#251). The
// "storage" event fires in the OTHER tabs of this origin whenever one tab writes a key. A
// page restored from the back/forward cache missed any events while frozen, so it re-reads.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === TEMPLATES_KEY || e.key === TEMPLATE_META_KEY) reloadCustomTemplatesFromStorage();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) reloadCustomTemplatesFromStorage();
  });
}

whenImageNotKept(() => useSchematicStore.getState().addToast(
  "This browser couldn't store the picture, so autosave can't bring it back. Save your schematic to a file or the cloud to keep it.",
  "error", 12000,
));
