import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Panel,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  SelectionMode,
  useNodesInitialized,
  useReactFlow,
  useStore,
  useStoreApi,
  useUpdateNodeInternals,
  useViewport,
  ReactFlowProvider,
  type ReactFlowInstance,
  type Node,
  type Edge,
  type Connection,
  type HandleType,
} from "@xyflow/react";
import { getAbsolutePosition, useSchematicStore, GRID_SIZE, STUB_TAG_END_MSG, setReconnectingEdgeId } from "./store";
import { useShallow } from "zustand/react/shallow";
import { normalizeShortcutKey } from "./keyUtils";
import { warmupRoutingWorker } from "./routing/routingClient";
import { useMcpBridge } from "./mcpBridge";
import { nodeTypes, edgeTypes } from "./nodeTypes";
import SnapGuides from "./components/SnapGuides";
import PortAddressLayer from "./components/PortAddressLayer";
import PageBoundaryOverlay from "./components/PageBoundaryOverlay";
import PrintViewBar from "./components/PrintViewBar";
import DeviceLibrary from "./components/DeviceLibrary";
import DeviceEditor from "./components/DeviceEditor";
import { isDeviceEditorOpen } from "./deviceEditorHistory";
import SignalColorPanel from "./components/SignalColorPanel";
import ShowInfoPanel from "./components/ShowInfoPanel";
import ViewOptionsPanel from "./components/ViewOptionsPanel";
import MenuBar from "./components/MenuBar";
import EdgeContextMenu from "./components/EdgeContextMenu";
import IncompatibleConnectionDialog from "./components/IncompatibleConnectionDialog";
import SelfConnectionDialog from "./components/SelfConnectionDialog";
import UpdatePlacedDialog from "./components/UpdatePlacedDialog";
import PortEditConflictDialog from "./components/PortEditConflictDialog";
import DeviceSwapDialog from "./components/DeviceSwapDialog";
import MobileGate from "./components/MobileGate";
import { SignalFlowDriver } from "./components/SignalFlowOverlay";
import ToastContainer from "./components/ToastContainer";
import CustomTypeDialogHost from "./components/CustomTypeDialog";
import PendingSubmissionBanner from "./components/PendingSubmissionBanner";
import BetaBanner from "./components/BetaBanner";
import UpdatePill from "./components/UpdatePill";
import PortContextMenu from "./components/PortContextMenu";
import RoutingDebugOverlay from "./components/RoutingDebugOverlay";
import RoutingTuningPanel from "./components/RoutingTuningPanel";
import SelectionFilterBar from "./components/SelectionFilterBar";
import RoomContextMenu from "./components/RoomContextMenu";
import DeviceContextMenu from "./components/DeviceContextMenu";
import StubLabelContextMenu from "./components/StubLabelContextMenu";
import TextStubContextMenu from "./components/TextStubContextMenu";
import NoteContextMenu from "./components/NoteContextMenu";
import PdfPageDialog from "./components/PdfPageDialog";
import ImageContextMenu from "./components/ImageContextMenu";
import RoomEditor from "./components/RoomEditor";
import AnnotationEditor from "./components/AnnotationEditor";
import QuickAddDevice from "./components/QuickAddDevice";
import DeviceCreatorPicker from "./components/DeviceCreatorPicker";
import PageTabs from "./components/PageTabs";
import PaneDivider from "./components/PaneDivider";
import RoomPath from "./components/RoomPath";
import PagesPanel from "./components/PagesPanel";
import LeavingCableTags from "./components/LeavingCableTags";
import RackPage from "./components/RackPage";
import PatchPanelPage from "./components/PatchPanelPage";
import CableIdSync from "./components/CableIdSync";
import PrintSheetPage from "./components/PrintSheetPage";
import { computeSnap, enforceMinSpacing, detectOverlap, speculativeReparent, parentOffsetFromMap, snapParentedRestPosition, snapGroupRestPositions, settleTagsAfterMove, type GuideLine } from "./snapUtils";
import type { ConnectionEdge, DeviceData, DeviceTemplate, SchematicFile, SchematicNode, StubLabelData, TextStubData } from "./types";
import { findAdaptersForSignalBridge, findAdaptersForConnectorBridge, areConnectorsCompatible } from "./connectorTypes";
import { minZoomToFit } from "./fitZoom";
import {
  addToActiveView,
  canvasAt,
  dropPage,
  focusPane,
  followPages,
  PAGE_DRAG_TYPE,
  registerCanvas,
  registerFlow,
  usePanes,
  usePaneState,
} from "./paneStore";
import { edgesForRoomView, existingPage, isCanvasPage, nodesForRoomView, roomOfPage, roomView, SCHEMATIC_PAGE } from "./roomViews";
import { insertImageFiles, isPictureFile } from "./insertImage";
import { withNoteLayers } from "./noteLayers";
import { findPortByHandle } from "./portHandles";
import {
  CONNECT_SNAP_RADIUS,
  isConnectableDevice,
  resolveClickRelease,
  resolveConnectTarget,
  isPointerOnPort,
  resolveRelease,
  type SnapHandle,
} from "./connectSnap";
import { DEVICE_TEMPLATES } from "./deviceLibrary";
import { loadSharedSchematic, checkSession, initCommunityTypes } from "./templateApi";
import { initUserTypes } from "./userTypes";
import { loadTestSchematicFromUrl } from "./testSchematic/load";
import { refreshCloudCache } from "./cloudSync";
import { useTheme } from "./hooks/useTheme";

// Community signals / connectors / device types the open schematic may use: register the
// last-good copy (or the bundled one) before the first render; DeviceLibrary's
// fetchTemplates() then refreshes them from GET /types. The user's own types (localStorage)
// register alongside; the open file's types follow when the store loads it.
initCommunityTypes();
initUserTypes();

/** Darkens the canvas area left of x=0 and above y=0, marking the printable origin. */
function CanvasOriginOverlay() {
  const { x: vx, y: vy, zoom } = useViewport();
  const FAR = 1e6;
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        zIndex: 0,
        overflow: "hidden",
      }}
    >
      <svg
        style={{
          position: "absolute",
          overflow: "visible",
          width: 1,
          height: 1,
          transform: `translate(${vx}px, ${vy}px) scale(${zoom})`,
          transformOrigin: "0 0",
        }}
      >
        {/* Everything left of x=0 */}
        <rect x={-FAR} y={-FAR} width={FAR} height={2 * FAR} fill="var(--color-canvas-origin)" />
        {/* Everything above y=0 (only the positive-x portion, avoid double-fill) */}
        <rect x={0} y={-FAR} width={FAR} height={FAR} fill="var(--color-canvas-origin)" />
      </svg>
    </div>
  );
}

/** Returns true if a polyline segment (a→b) intersects an axis-aligned rect. */
function segmentIntersectsRect(
  a: { x: number; y: number },
  b: { x: number; y: number },
  minX: number, minY: number, maxX: number, maxY: number,
): boolean {
  const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x);
  const y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
  if (Math.abs(y1 - y2) < 1) return a.y >= minY && a.y <= maxY && x2 >= minX && x1 <= maxX;
  if (Math.abs(x1 - x2) < 1) return a.x >= minX && a.x <= maxX && y2 >= minY && y1 <= maxY;
  return x2 >= minX && x1 <= maxX && y2 >= minY && y1 <= maxY;
}

/** Combines drag snap guides (local state) with resize snap guides (store state). */
function ResizeSnapGuides({ dragGuides }: { dragGuides: GuideLine[] }) {
  const resizeGuides = useSchematicStore((s) => s.resizeGuides);
  const combined = dragGuides.length > 0 || resizeGuides.length > 0
    ? [...dragGuides, ...resizeGuides]
    : [];
  return <SnapGuides guides={combined} />;
}

function AutoRouteChip() {
  const autoRoute = useSchematicStore((s) => s.autoRoute);
  const isRouting = useSchematicStore((s) => s.isRouting);
  const toggleAutoRoute = useSchematicStore((s) => s.toggleAutoRoute);
  const cancelRouting = useSchematicStore((s) => s.cancelRouting);

  if (isRouting) {
    return (
      <div className="absolute top-3 right-3 z-50 flex items-center gap-1.5">
        <div className="bg-black/70 text-white text-xs px-3 py-1.5 rounded-full animate-pulse pointer-events-none">
          ⚡ Routing…
        </div>
        <button
          type="button"
          className="bg-black/70 text-white/90 hover:bg-red-600/80 text-xs px-3 py-1.5 rounded-full cursor-pointer select-none transition-colors"
          onClick={cancelRouting}
          title={"Stop the current auto-routing pass.\nRoutes computed so far are kept; a later edit routes again."}
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div
      className={`absolute top-3 right-3 z-50 text-xs px-3 py-1.5 rounded-full cursor-pointer select-none transition-colors ${
        autoRoute
          ? "bg-black/50 text-white/90 hover:bg-black/70"
          : "bg-black/20 text-white/50 hover:bg-black/40"
      }`}
      onClick={toggleAutoRoute}
      title={autoRoute
        ? "Auto-route is on \u2014 connections route around devices automatically.\nClick to disable for faster editing on large schematics."
        : "Auto-route is off \u2014 connections use simple L-shapes.\nClick to enable automatic routing."}
    >
      {autoRoute ? "\u26a1 Auto-Route" : "Auto-Route Off"}
    </div>
  );
}

function AutoRouteConfirmDialog() {
  const pending = useSchematicStore((s) => s.autoRouteConfirmPending);
  const confirm = useSchematicStore((s) => s.confirmAutoRouteOff);
  const cancel = useSchematicStore((s) => s.cancelAutoRouteOff);
  const [remember, setRemember] = useState(false);

  if (!pending) return null;

  const handleChoice = (preserve: boolean) => {
    if (remember) {
      localStorage.setItem("easyschematic-autoroute-pref", preserve ? "keep" : "revert");
    }
    confirm(preserve);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30"
      onClick={() => cancel()}
    >
      <div
        className="bg-white border border-[var(--color-border)] rounded-lg shadow-2xl w-[340px] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-[var(--color-border)]">
          <span className="text-sm font-semibold text-[var(--color-text-heading)]">
            Keep current routing?
          </span>
          <button
            onClick={() => cancel()}
            className="text-[var(--color-text-muted)] hover:text-[var(--color-text)] text-lg leading-none cursor-pointer"
          >
            &times;
          </button>
        </div>
        <div className="px-5 py-4 text-xs text-[var(--color-text)] space-y-3">
          <p>Auto-routing is being turned off. What should happen to the current routes?</p>
          <div className="flex gap-2">
            <button
              className="flex-1 px-3 py-1.5 bg-blue-600 text-white rounded hover:bg-blue-700 transition-colors cursor-pointer text-xs"
              onClick={() => handleChoice(true)}
            >
              Keep Routes
            </button>
            <button
              className="flex-1 px-3 py-1.5 bg-[var(--color-surface)] text-[var(--color-text)] rounded hover:bg-[var(--color-surface-hover)] border border-[var(--color-border)] transition-colors cursor-pointer text-xs"
              onClick={() => handleChoice(false)}
            >
              Restore Previous
            </button>
          </div>
          <label className="flex items-center gap-1.5 text-[11px] text-[var(--color-text-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="accent-blue-600 cursor-pointer"
            />
            Remember my choice
          </label>
        </div>
      </div>
    </div>
  );
}

interface ConnectPreview {
  fromX: number; fromY: number; toX: number; toY: number; fromSource: boolean;
  snapped: boolean; valid: boolean; adaptable: boolean;
  /** Why the snapped port refuses the connection — shown beside a red ghost (#439). */
  reason?: string;
  /** The pointer is over another pane's canvas, where this one would clip the line. */
  outside?: boolean;
}

/** The ghost line of a connection being drawn. Reads the viewport itself: subscribing in
 *  SchematicCanvas re-rendered the whole canvas on every pan and zoom step (#437). */
function ConnectPreviewLine({ preview }: { preview: ConnectPreview }) {
  const { x: vx, y: vy, zoom } = useViewport();
  const canvas = useStore((s) => s.domNode);
  const { fromX, fromY, toX, toY, fromSource, snapped, valid, adaptable, reason, outside } = preview;
  const dx = Math.abs(toX - fromX);
  const ctrl = Math.max(dx * 0.5, 50);
  const c1x = fromSource ? fromX + ctrl : fromX - ctrl;
  const c2x = fromSource ? toX - ctrl : toX + ctrl;
  const d = `M ${fromX} ${fromY} C ${c1x} ${fromY}, ${c2x} ${toY}, ${toX} ${toY}`;
  const color = snapped ? (valid ? "#22c55e" : adaptable ? "#eab308" : "#ef4444") : "#b1b1b7";
  const line = (
    <div data-connect-preview="" style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 1000 }}>
      <svg style={{
        position: "absolute", overflow: "visible", width: 1, height: 1,
        transform: `translate(${vx}px, ${vy}px) scale(${zoom})`,
        transformOrigin: "0 0",
      }}>
        <path d={d} stroke={color} strokeWidth={2 / zoom} fill="none" />
        {snapped && (
          <circle cx={toX} cy={toY} r={4 / zoom} fill={color} opacity={0.6} />
        )}
      </svg>
      {snapped && !valid && reason && (
        <div
          role="status"
          style={{
            position: "absolute",
            left: toX * zoom + vx + 12,
            top: toY * zoom + vy + 12,
            maxWidth: 280,
            padding: "4px 8px",
            borderRadius: 6,
            fontSize: 12,
            lineHeight: 1.35,
            color: "var(--color-text)",
            background: "var(--color-surface)",
            border: "1px solid rgba(220, 38, 38, 0.5)",
            boxShadow: "0 2px 8px rgba(0,0,0,0.15)",
          }}
        >
          {reason}
        </div>
      )}
    </div>
  );
  if (!outside || !canvas) return line;
  // Same line, same coordinates, laid over the whole window instead of inside this canvas.
  const { left, top, width, height } = canvas.getBoundingClientRect();
  return createPortal(
    <div style={{ position: "fixed", left, top, width, height, pointerEvents: "none", zIndex: 40 }}>{line}</div>,
    document.body,
  );
}

// Constant <ReactFlow> props, out here so they keep one identity between renders (#437).
const SNAP_GRID: [number, number] = [GRID_SIZE, GRID_SIZE];
const PRO_OPTIONS = { hideAttribution: true };
const CONNECTION_LINE_STYLE = { opacity: 0 };

/** A stub tag isn't a connection end — both re-route paths refuse a drag holding one. */

interface SchematicCanvasProps {
  paneId: string;
  /** The room this canvas is limited to; null for the whole schematic. */
  roomId: string | null;
  /** The one canvas that routes the cables: the result is shared by all of them. */
  lead: boolean;
  /** The user is in this pane: it takes the keyboard and carries the floating controls. */
  focused: boolean;
}

function SchematicCanvas({ paneId, roomId, lead, focused }: SchematicCanvasProps) {
  // Select only the fields this component uses (shallow-compared) so it re-renders on changes to
  // these — not on every unrelated store set(). The actions are stable references; in practice this
  // narrows re-renders to nodes/edges changes, which the canvas needs anyway.
  const {
    nodes,
    edges,
    onNodesChange,
    onEdgesChange,
    connectOrExplain,
    isValidConnection,
    addDevice,
    addRoom,
    addNote,
    removeSelected,
    copySelected,
    pasteClipboard,
    setPendingUndoSnapshot,
    flushPendingSnapshot,
    reparentNode,
    reparentAllDevices,
  } = useSchematicStore(
    useShallow((s) => ({
      nodes: s.nodes,
      edges: s.edges,
      onNodesChange: s.onNodesChange,
      onEdgesChange: s.onEdgesChange,
      connectOrExplain: s.connectOrExplain,
      isValidConnection: s.isValidConnection,
      addDevice: s.addDevice,
      addRoom: s.addRoom,
      addNote: s.addNote,
      removeSelected: s.removeSelected,
      copySelected: s.copySelected,
      pasteClipboard: s.pasteClipboard,
      setPendingUndoSnapshot: s.setPendingUndoSnapshot,
      flushPendingSnapshot: s.flushPendingSnapshot,
      reparentNode: s.reparentNode,
      reparentAllDevices: s.reparentAllDevices,
    })),
  );

  const rfInstance = useReactFlow();
  const rfStore = useStoreApi();
  const updateNodeInternals = useUpdateNodeInternals();
  const { screenToFlowPosition } = rfInstance;
  const rfContainerRef = useRef<HTMLDivElement>(null);
  const paneCount = usePanes((s) => s.panes.length);
  const split = paneCount > 1;

  // What this canvas draws: everything, or one room and what is in it.
  const hiddenAdapterNodeIds = useSchematicStore((s) => s.hiddenAdapterNodeIds);
  const view = useMemo(
    () => (roomId ? roomView(roomId, nodes, edges, hiddenAdapterNodeIds) : null),
    [roomId, nodes, edges, hiddenAdapterNodeIds],
  );
  // The gesture handlers read these at the moment they fire, so they can keep one identity.
  const viewRef = useRef(view);
  const roomIdRef = useRef(roomId);
  const focusedRef = useRef(focused);
  useLayoutEffect(() => {
    viewRef.current = view;
    roomIdRef.current = roomId;
    focusedRef.current = focused;
  });
  /** `fitView` options for what this canvas draws. */
  const fitTargets = useCallback(
    () => (viewRef.current ? { nodes: [...viewRef.current.nodeIds].map((id) => ({ id })) } : {}),
    [],
  );
  const { isDark } = useTheme();

  // Refit viewport whenever a new schematic is wholesale-loaded (import, share link, "New", autosave hydrate).
  // The <ReactFlow fitView> boolean prop only fires on first mount; without this, opening a file whose content
  // sits far from the origin leaves the viewport at its previous transform and the canvas appears blank.
  const loadSeq = useSchematicStore((s) => s.loadSeq);
  const nodesInitialized = useNodesInitialized();
  const lastFittedSeq = useRef<number | null>(null);
  useEffect(() => {
    if (lastFittedSeq.current === null) {
      // First render: defer to <ReactFlow fitView> so we don't double-fit.
      lastFittedSeq.current = loadSeq;
      return;
    }
    if (lastFittedSeq.current === loadSeq) return;
    if (!nodesInitialized) return;
    lastFittedSeq.current = loadSeq;
    rfInstance.fitView({ ...fitTargets(), duration: 200, padding: 0.1 });
  }, [loadSeq, nodesInitialized, rfInstance, fitTargets]);

  // One canvas serves the schematic and every room tab, so each tab gets its own place back.
  const shownRoomRef = useRef(roomId);
  const viewportsRef = useRef(new Map<string | null, { x: number; y: number; zoom: number }>());
  useEffect(() => {
    if (shownRoomRef.current === roomId) return;
    viewportsRef.current.set(shownRoomRef.current, rfInstance.getViewport());
    shownRoomRef.current = roomId;
    const known = viewportsRef.current.get(roomId);
    if (known) void rfInstance.setViewport(known);
    else void rfInstance.fitView({ ...fitTargets(), padding: 0.1 });
  }, [roomId, rfInstance, fitTargets]);

  // Opening, closing or resizing panes changes this canvas's width. Keep the middle in the
  // middle, and a room whole: the device about to be cabled must not end up off the edge.
  const width = useStore((s) => s.width);
  const laidOutRef = useRef({ width, paneCount });
  useEffect(() => {
    const was = laidOutRef.current;
    if (was.width === width) return;
    laidOutRef.current = { width, paneCount };
    if (!was.width || !width || (was.paneCount === 1 && paneCount === 1)) return;
    if (roomId && was.paneCount !== paneCount) {
      void rfInstance.fitView({ ...fitTargets(), padding: 0.1 });
      return;
    }
    const { x, y, zoom } = rfInstance.getViewport();
    void rfInstance.setViewport({ x: x + (width - was.width) / 2, y, zoom });
  }, [width, paneCount, roomId, rfInstance, fitTargets]);

  // Something outside asked to see these devices here (see revealNodes).
  const reveal = usePanes((s) => (s.reveal?.paneId === paneId ? s.reveal.nodeIds : null));
  useEffect(() => {
    if (!reveal || !nodesInitialized) return;
    if (view && !reveal.every((id) => view.nodeIds.has(id))) return; // the page is still changing
    usePanes.setState({ reveal: null });
    void rfInstance.fitView({ nodes: reveal.map((id) => ({ id })), maxZoom: Math.max(1, rfInstance.getZoom()), duration: 300 });
  }, [reveal, nodesInitialized, view, rfInstance]);

  // Bring freshly imported content into view when it lands beside an existing schematic (#338).
  const focusNodeIds = useSchematicStore((s) => s.focusNodeIds);
  useEffect(() => {
    if (!focused || !focusNodeIds || !nodesInitialized) return;
    // Coming from another page may have dropped the selection, so select the imported
    // block again.
    const imported = new Set(focusNodeIds);
    useSchematicStore.setState((s) => ({
      focusNodeIds: null,
      nodes: s.nodes.map((n) => (imported.has(n.id) && !n.selected ? { ...n, selected: true } : n)),
    }));
    rfInstance.fitView({ nodes: focusNodeIds.map((id) => ({ id })), duration: 200, padding: 0.1 });
  }, [focused, focusNodeIds, nodesInitialized, rfInstance]);

  // Locked rooms and pictures have pointer-events: none (CSS) so right-clicks fall through.
  // React Flow's pane handler uses wrapHandler() which only fires when
  // event.target === paneDiv, so onPaneContextMenu never triggers for these.
  // React Flow also calls stopPropagation() in the pane handler, blocking bubbling.
  // Solution: native capture-phase listener fires BEFORE React Flow's handlers.
  useEffect(() => {
    const el = rfContainerRef.current;
    if (!el) return;
    const handler = (e: MouseEvent) => {
      // Skip if another handler already claimed this event
      if (e.defaultPrevented) return;
      // Skip if target is an interactive element (device, edge, port, button, etc.)
      const target = e.target as HTMLElement;
      if (target.closest('.react-flow__node:not(.locked), .react-flow__edge, .react-flow__handle, button, input, a')) {
        return;
      }
      const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const state = useSchematicStore.getState();
      const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
      const locked = state.nodes.filter(
        (n) => {
          if ((n.type !== "room" && n.type !== "image") || !n.data.locked) return false;
          const at = getAbsolutePosition(n.id, nodeMap);
          const w = n.measured?.width ?? (n.style?.width as number) ?? (n.width as number) ?? 0;
          const h = n.measured?.height ?? (n.style?.height as number) ?? (n.height as number) ?? 0;
          return pos.x >= at.x && pos.x <= at.x + w &&
                 pos.y >= at.y && pos.y <= at.y + h;
        },
      );
      // The one on top: a picture inside a room, else the room, else the picture behind it.
      const hit = locked.find((n) => n.type === "image" && n.parentId) ?? locked.find((n) => n.type === "room") ?? locked.at(-1);
      if (hit) {
        e.preventDefault();
        e.stopPropagation();
        const menu = { nodeId: hit.id, screenX: e.clientX, screenY: e.clientY };
        useSchematicStore.setState(hit.type === "room" ? { roomContextMenu: menu } : { imageContextMenu: menu });
      }
    };
    el.addEventListener("contextmenu", handler, true); // capture phase
    return () => el.removeEventListener("contextmenu", handler, true);
  }, [screenToFlowPosition]);

  // Space-held state for pan-on-drag (Vectorworks-style)
  const [spaceHeld, setSpaceHeld] = useState(false);
  // Shift-held state used in pan-first mode to temporarily enable box selection
  const [shiftHeld, setShiftHeld] = useState(false);

  // AutoCAD-style directional selection: drag direction determines selection mode
  const [selectionDirection, setSelectionDirection] = useState<'window' | 'crossing' | null>(null);
  const selectionMode = selectionDirection === 'crossing'
    ? SelectionMode.Partial
    : SelectionMode.Full;

  useEffect(() => {
    let currentDir: 'window' | 'crossing' | null = null;
    let lastRect: { x: number; y: number; width: number; height: number } | null = null;
    let lastTransform: [number, number, number] | null = null;

    const unsubscribe = rfStore.subscribe((state) => {
      const rect = state.userSelectionRect;
      if (!rect) {
        // Rect just cleared — if it was a crossing drag, also select edges whose
        // routed paths cross the selection box (not just those with enclosed endpoints).
        if (currentDir === 'crossing' && lastRect && lastTransform) {
          const capturedRect = lastRect;
          const capturedTransform = lastTransform;
          setTimeout(() => {
            const [tx, ty, zoom] = capturedTransform;
            const minX = (capturedRect.x - tx) / zoom;
            const minY = (capturedRect.y - ty) / zoom;
            const maxX = (capturedRect.x + capturedRect.width - tx) / zoom;
            const maxY = (capturedRect.y + capturedRect.height - ty) / zoom;
            const schStore = useSchematicStore.getState();
            const toSelect = new Set<string>();
            for (const [edgeId, route] of Object.entries(schStore.routedEdges)) {
              const wps = route.waypoints;
              for (let i = 0; i < wps.length - 1; i++) {
                if (segmentIntersectsRect(wps[i], wps[i + 1], minX, minY, maxX, maxY)) {
                  toSelect.add(edgeId);
                  break;
                }
              }
            }
            if (toSelect.size > 0) {
              useSchematicStore.setState({
                edges: schStore.edges.map((e) =>
                  toSelect.has(e.id) ? { ...e, selected: true } : e,
                ),
              });
            }
          }, 0);
        }
        if (currentDir !== null) {
          currentDir = null;
          setSelectionDirection(null);
        }
        lastRect = null;
        lastTransform = null;
        return;
      }
      if (rect.width === 0 && rect.height === 0) return;
      lastRect = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      lastTransform = [...state.transform] as [number, number, number];
      const nextDir = rect.x < rect.startX ? 'crossing' : 'window';
      if (nextDir !== currentDir) {
        currentDir = nextDir;
        setSelectionDirection(nextDir);
      }
    });
    return unsubscribe;
  }, [rfStore]);

  // Mobile detection for touch-friendly interaction
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Track physical Ctrl key to distinguish real Ctrl+scroll from trackpad pinch
  const ctrlHeldRef = useRef(false);

  // Shift-selection: bypass RF's selection system via XOR on pointerup.
  // RF doesn't emit NodeSelectionChange for already-selected nodes, so
  // onNodesChange interception can't toggle them. Instead we snapshot
  // selection on shift+mousedown, let RF do its thing, then XOR the
  // result on pointerup. Works identically for both click and drag.
  useEffect(() => {
    const el = rfContainerRef.current;
    if (!el) return;

    let shiftSnapshot: Map<string, boolean> | null = null;
    let shiftClickNodeId: string | null = null;

    const onMouseDown = (e: MouseEvent) => {
      if (!e.shiftKey || e.button !== 0) {
        shiftSnapshot = null;
        shiftClickNodeId = null;
        return;
      }
      if (!el.contains(e.target as globalThis.Node)) return;
      if (isClickConnectMode.current) return;

      const s = useSchematicStore.getState();
      shiftSnapshot = new Map<string, boolean>([
        ...s.nodes.map(n => [n.id, !!n.selected] as const),
        ...s.edges.map(e => [e.id, !!e.selected] as const),
      ]);

      // Track which node was clicked (null for empty space / drag)
      const nodeEl = (e.target as HTMLElement).closest('.react-flow__node');
      shiftClickNodeId = nodeEl?.getAttribute('data-id') ?? null;
    };

    const onPointerUp = () => {
      if (!shiftSnapshot) return;
      const snapshot = shiftSnapshot;
      const clickedNodeId = shiftClickNodeId;
      shiftSnapshot = null;
      shiftClickNodeId = null;

      // Defer so RF's final selection processing completes first
      requestAnimationFrame(() => {
        const state = useSchematicStore.getState();

        // Did RF actually change selection? (It won't when clicking an
        // already-selected node with multiSelectionActive=false.)
        const rfChanged = state.nodes.some(n =>
          (!!n.selected) !== (snapshot.get(n.id) ?? false)
        ) || state.edges.some(e =>
          (!!e.selected) !== (snapshot.get(e.id) ?? false)
        );

        if (rfChanged) {
          // RF changed selection → XOR to toggle items in the box/clicked
          useSchematicStore.setState({
            nodes: state.nodes.map(n => ({
              ...n,
              selected: (!!n.selected) !== (snapshot.get(n.id) ?? false),
            })) as SchematicNode[],
            edges: state.edges.map(e => ({
              ...e,
              selected: (!!e.selected) !== (snapshot.get(e.id) ?? false),
            })) as ConnectionEdge[],
          });
        } else if (clickedNodeId) {
          // RF did nothing (clicked already-selected node) → toggle just that node
          useSchematicStore.setState({
            nodes: state.nodes.map(n => ({
              ...n,
              selected: n.id === clickedNodeId ? !n.selected : n.selected,
            })) as SchematicNode[],
          });
        }

        useSchematicStore.getState().saveToLocalStorage();
      });
    };

    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  // Sticky trackpad detection: once a trackpad gesture is detected, treat all
  // subsequent wheel events as trackpad until 400ms of silence (gesture end).
  const trackpadActiveRef = useRef(false);
  const trackpadTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Edge reconnection state (React Flow's reconnection path)
  const reconnectingRef = useRef(false);
  // True for the whole span of a re-route drag, start to end. reconnectingRef can't
  // stand in for this: onReconnect clears it as soon as the re-wire lands, which is
  // before React Flow calls onConnectEnd, and the release backstop needs to know it is
  // looking at a re-route even then (#366).
  const reconnectDragRef = useRef(false);
  const reconnectEdgeRef = useRef<Edge | null>(null);

  // Click-to-connect preview line state
  const clickConnectFromRef = useRef<{
    x: number; y: number; fromSource: boolean;
    nodeId: string; handleId: string | null;
  } | null>(null);
  const clickConnectCleanupRef = useRef<(() => void) | null>(null);
  const isClickConnectMode = useRef(false);
  // The rendered twin of isClickConnectMode: it puts `click-connecting` on the flow
  // wrapper for the whole gesture, which is what stops the cable layer from swallowing
  // the second click (see the rule in index.css). A ref can't do it — the class has to
  // survive re-renders, so it has to be state (#366).
  const [clickConnecting, setClickConnecting] = useState(false);
  // Set when React Flow accepted the connection itself, so the drag/click end
  // handlers don't hand the same connection to onConnect a second time.
  const connectHandledRef = useRef(false);
  const [connectPreview, setConnectPreview] = useState<ConnectPreview | null>(null);

  // Quick-add device dialog state
  const [quickAddPos, setQuickAddPos] = useState<{ x: number; y: number } | null>(null);
  const [showDeviceCreator, setShowDeviceCreator] = useState(false);
  const deviceCreatorPosRef = useRef<{ x: number; y: number } | undefined>(undefined);
  const lastPaneClickRef = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });

  // Snap guide lines shown during drag
  const [snapGuides, setSnapGuides] = useState<GuideLine[]>([]);

  // Recompute edge routes when nodes/edges change (but not during drag)
  const isDragging = useSchematicStore((s) => s.isDragging);
  const debugEdges = useSchematicStore((s) => s.debugEdges);
  const printView = useSchematicStore((s) => s.printView);
  const showMinimap = useSchematicStore((s) => s.showMinimap);
  const setShowMinimap = useSchematicStore((s) => s.setShowMinimap);
  const hiddenSignalTypesStr = useSchematicStore((s) => s.hiddenSignalTypes);
  const hideAdapters = useSchematicStore((s) => s.hideAdapters);
  const showPortAddresses = useSchematicStore((s) => s.showPortAddresses);
  const adapterVisibilityDigest = useSchematicStore((s) =>
    s.nodes.filter((n) => n.type === "device" && (n.data as DeviceData).deviceType === "adapter")
      .map((n) => `${n.id}:${(n.data as DeviceData).adapterVisibility ?? "default"}`).join("|"),
  );
  const nodeCount = useSchematicStore((s) => s.nodes.length);
  const edgeCount = useSchematicStore((s) => s.edges.length);
  // Digest of node positions + sizes to detect moves
  const nodeDigest = useSchematicStore((s) =>
    s.nodes.map((n) => {
      const base = `${n.id}:${Math.round(n.position.x)},${Math.round(n.position.y)},${n.measured?.width ?? 0},${n.measured?.height ?? 0}`;
      if (n.type !== "device") return base;
      const ports = (n.data as DeviceData).ports;
      const portIds = ports.map((p) => p.id).join(",");
      const flipped = ports.filter((p) => p.flipped).map((p) => p.id).join(",");
      return flipped ? `${base}:P${portIds}:F${flipped}` : `${base}:P${portIds}`;
    }).join("|"),
  );
  // Digest of edge connectivity
  const edgeDigest = useSchematicStore((s) =>
    s.edges.map((e) => `${e.id}:${e.source}:${e.sourceHandle}:${e.target}:${e.targetHandle}:${e.data?.manualWaypoints?.length ?? 0}:${e.data?.stubbed ? "s" : ""}:${e.data?.bundleId ?? ""}`).join("|"),
  );

  // Filter out edges whose signal type is hidden (presentation-only — store edges stay complete)
  const visibleEdges = useMemo(() => {
    if (!hiddenSignalTypesStr) return edges;
    const hidden = new Set(hiddenSignalTypesStr.split(","));
    return edges.filter((e) => !hidden.has(e.data?.signalType ?? ""));
  }, [edges, hiddenSignalTypesStr]);

  const autoRoute = useSchematicStore((s) => s.autoRoute);
  const edgeHitboxSize = useSchematicStore((s) => s.edgeHitboxSize);
  const panMode = useSchematicStore((s) => s.panMode);
  const routingParamVersion = useSchematicStore((s) => s.routingParamVersion);

  // When a device's port list changes (add/remove/reorder), React Flow won't
  // re-measure handle bounds on its own — the internal cache stays pinned to
  // the old port layout until updateNodeInternals() forces a re-measure.
  // Without this, edges connected to shifted ports render at stale positions
  // until the next page refresh.
  const portSignatures = useSchematicStore((s) =>
    s.nodes
      .filter((n) => n.type === "device")
      .map((n) => `${n.id}:${(n.data as DeviceData).ports.map((p) => p.id).join(",")}`)
      .join("|"),
  );
  const prevPortSignaturesRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    const current = new Map<string, string>();
    for (const entry of portSignatures.split("|")) {
      if (!entry) continue;
      const idx = entry.indexOf(":");
      if (idx < 0) continue;
      current.set(entry.slice(0, idx), entry.slice(idx + 1));
    }
    const changed: string[] = [];
    for (const [nodeId, sig] of current) {
      if (prevPortSignaturesRef.current.get(nodeId) !== sig) changed.push(nodeId);
    }
    prevPortSignaturesRef.current = current;
    if (changed.length > 0) updateNodeInternals(changed);
  }, [portSignatures, updateNodeInternals]);

  // Spawn the routing worker eagerly on editor mount so the first route doesn't pay
  // worker construction latency mid-interaction.
  useEffect(() => { warmupRoutingWorker(); }, []);

  useEffect(() => {
    if (!lead || isDragging) return;
    if (nodeCount === 0 && edgeCount === 0) return;
    // Small delay lets React Flow re-measure handle bounds after
    // updateNodeInternals() fires (e.g. on port add/remove) so routing reads
    // fresh positions. Applies to both simple and A* paths.
    if (!autoRoute) {
      const timer = setTimeout(() => {
        useSchematicStore.getState().computeSimpleRoutes(rfInstance);
      }, 50);
      return () => clearTimeout(timer);
    }
    useSchematicStore.setState({ isRouting: true });
    const timer = setTimeout(() => {
      // Posts to the routing worker; isRouting is cleared asynchronously when the result is
      // applied (or a superseding edit posts a fresh request).
      useSchematicStore.getState().recomputeRoutes(rfInstance);
    }, 50);
    return () => clearTimeout(timer);
  }, [lead, isDragging, nodeDigest, edgeDigest, nodeCount, edgeCount, rfInstance, hiddenSignalTypesStr, hideAdapters, adapterVisibilityDigest, autoRoute, routingParamVersion]);

  // Retry routing if initial computation raced ahead of React Flow internals
  const routedEdgeCount = useSchematicStore((s) => Object.keys(s.routedEdges).length);
  useEffect(() => {
    if (!lead || routedEdgeCount > 0 || edgeCount === 0) return;
    const timer = setTimeout(() => {
      const state = useSchematicStore.getState();
      if (state.autoRoute) {
        state.recomputeRoutes(rfInstance);
      } else {
        state.computeSimpleRoutes(rfInstance);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [lead, routedEdgeCount, edgeCount, rfInstance]);

  // Custom wheel handler for configurable scroll/zoom/pan (#19)
  useEffect(() => {
    // Find the React Flow viewport element
    const el = rfContainerRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => {
      // Don't interfere with scrolling inside overlays (dialogs, panels, etc.)
      const target = e.target as HTMLElement;
      if (target.closest("[data-allow-scroll]")) return;

      e.preventDefault();
      e.stopPropagation();

      const cfg = useSchematicStore.getState().scrollConfig;

      // Detect trackpad from gesture evidence: any deltaX or synthetic ctrlKey (pinch)
      if (cfg.trackpadEnabled) {
        if (e.deltaX !== 0 || (e.ctrlKey && !ctrlHeldRef.current)) {
          trackpadActiveRef.current = true;
        }
        // Reset trackpad mode after gesture ends (no wheel events for 400ms)
        clearTimeout(trackpadTimerRef.current);
        trackpadTimerRef.current = setTimeout(() => { trackpadActiveRef.current = false; }, 400);
      }

      let vp: { x: number; y: number; zoom: number };
      try { vp = rfInstance.getViewport(); } catch { return; }

      // Trackpad pinch-to-zoom: browser synthesizes ctrlKey on pinch gestures.
      // If ctrlKey is set but the physical key isn't held, it's a pinch — always zoom.
      if (cfg.trackpadEnabled && e.ctrlKey && !ctrlHeldRef.current) {
        const factor = 1 - e.deltaY * 0.01 * cfg.zoomSpeed;
        const newZoom = Math.min(8, Math.max(Math.min(0.05, vp.zoom), vp.zoom * factor));
        const rect = el.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const ratio = newZoom / vp.zoom;
        rfInstance.setViewport({
          x: sx - (sx - vp.x) * ratio,
          y: sy - (sy - vp.y) * ratio,
          zoom: newZoom,
        });
        return;
      }

      // Trackpad scroll: once trackpad mode is detected, pan both axes for all
      // unmodified events (including pure-vertical scrolls that lack deltaX).
      if (!e.ctrlKey && !e.shiftKey && trackpadActiveRef.current) {
        rfInstance.setViewport({
          x: vp.x - e.deltaX * cfg.panSpeed,
          y: vp.y - e.deltaY * cfg.panSpeed,
          zoom: vp.zoom,
        });
        return;
      }

      // Standard mouse wheel: use ScrollConfig
      const action = e.ctrlKey ? cfg.ctrlScroll : e.shiftKey ? cfg.shiftScroll : cfg.scroll;
      const delta = e.deltaY;

      if (action === "zoom") {
        const factor = 1 - delta * 0.001 * cfg.zoomSpeed;
        const newZoom = Math.min(8, Math.max(Math.min(0.05, vp.zoom), vp.zoom * factor));
        const rect = el.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const ratio = newZoom / vp.zoom;
        rfInstance.setViewport({
          x: sx - (sx - vp.x) * ratio,
          y: sy - (sy - vp.y) * ratio,
          zoom: newZoom,
        });
      } else if (action === "pan-x") {
        rfInstance.setViewport({ x: vp.x - delta * cfg.panSpeed, y: vp.y, zoom: vp.zoom });
      } else {
        rfInstance.setViewport({ x: vp.x, y: vp.y - delta * cfg.panSpeed, zoom: vp.zoom });
      }
    };
    el.addEventListener("wheel", handler, { passive: false, capture: true });
    return () => {
      el.removeEventListener("wheel", handler, { capture: true });
      clearTimeout(trackpadTimerRef.current);
    };
  }, [rfInstance]);

  // Click-to-connect: show preview line between first click and mouse
  const clearClickConnect = useCallback(() => {
    clickConnectFromRef.current = null;
    clickConnectCleanupRef.current?.();
    clickConnectCleanupRef.current = null;
    // eslint-disable-next-line react-hooks/immutability -- intentional mutable ref flag
    isClickConnectMode.current = false;
    setClickConnecting(false);
    setConnectPreview(null);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Control") { ctrlHeldRef.current = true; }

      // Escape while dragging a connection's end puts it back. React Flow has no cancel of
      // its own, so clear what the release acts on and end its drag with a release here.
      if (e.key === "Escape" && reconnectDragRef.current) {
        reconnectingRef.current = false;
        clearClickConnect();
        document.dispatchEvent(new MouseEvent("mouseup"));
        return;
      }

      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement).isContentEditable) return;

      if (e.key === "Escape") {
        clearClickConnect();
        setQuickAddPos(null);
        return;
      }

      if (e.key === " ") {
        e.preventDefault();
        setSpaceHeld(true);
        return;
      }

      if (e.key === "Shift") {
        setShiftHeld(true);
        return;
      }

      // The rest acts on the schematic: once, whatever the number of canvases.
      if (!focusedRef.current) return;

      // Normalize letter keys so shortcuts still fire with Caps Lock on (#179).
      const k = normalizeShortcutKey(e.key);
      if (e.key === "Delete" || e.key === "Backspace") {
        removeSelected();
      } else if ((e.ctrlKey || e.metaKey) && k === "c") {
        copySelected();
      } else if ((e.ctrlKey || e.metaKey) && k === "v") {
        e.preventDefault();
        addToActiveView(pasteClipboard);
      } else if ((e.ctrlKey || e.metaKey) && k === "a") {
        e.preventDefault();
        useSchematicStore.getState().selectAll();
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Control") { ctrlHeldRef.current = false; }
      if (e.key === " ") setSpaceHeld(false);
      if (e.key === "Shift") setShiftHeld(false);
    };
    const handleBlur = () => { ctrlHeldRef.current = false; setShiftHeld(false); };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [removeSelected, copySelected, pasteClipboard, clearClickConnect]);

  const onDragOver = useCallback((event: DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = event.dataTransfer.types.includes("Files") ? "copy" : "move";
  }, []);

  const onDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      focusPane(paneId); // a drag from the library lands without a press on this pane

      // Picture and PDF files from the computer (#186)
      const pictures = [...event.dataTransfer.files].filter(isPictureFile);
      if (pictures.length > 0) {
        void insertImageFiles(pictures, screenToFlowPosition({ x: event.clientX, y: event.clientY }));
        return;
      }

      // Handle note drops
      const noteData = event.dataTransfer.getData("application/easyschematic-note");
      if (noteData) {
        const position = screenToFlowPosition({
          x: event.clientX,
          y: event.clientY,
        });
        addToActiveView(() => addNote(position));
        return;
      }

      // Handle room drops
      const roomData = event.dataTransfer.getData("application/easyschematic-room");
      if (roomData) {
        const { label } = JSON.parse(roomData) as { label: string };
        const position = screenToFlowPosition({
          x: event.clientX,
          y: event.clientY,
        });
        addToActiveView(() => addRoom(label, position));
        return;
      }

      // Handle device drops
      const raw = event.dataTransfer.getData("application/easyschematic-device");
      if (!raw) return;

      const template = JSON.parse(raw) as DeviceTemplate;
      const position = screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });

      addDevice(template, position);

      // After adding, check if dropped onto a room + enforce spacing
      // Use setTimeout so the node exists in the store first
      setTimeout(() => {
        const state = useSchematicStore.getState();
        const lastDevice = state.nodes.filter((n) => n.type === "device").at(-1);
        if (lastDevice) {
          reparentNode(lastDevice.id, position, { skipUndo: true });

          // Enforce spacing so new device doesn't land on top of another
          const updated = useSchematicStore.getState();
          const device = updated.nodes.find((n) => n.id === lastDevice.id);
          if (device) {
            const spacing = enforceMinSpacing(
              device as SchematicNode,
              updated.nodes,
              updated.hiddenAdapterNodeIds,
            );
            if (spacing) {
              useSchematicStore.setState({
                nodes: updated.nodes.map((n) =>
                  n.id === device.id ? { ...n, position: { x: spacing.x, y: spacing.y } } : n,
                ) as SchematicNode[],
              });
              // Re-reparent so the device stays in its room after nudge.
              // Walk the full parent chain — device may be inside a rack inside a room.
              let absX = spacing.x;
              let absY = spacing.y;
              let pid: string | undefined = device.parentId as string | undefined;
              while (pid) {
                const parent = updated.nodes.find((n) => n.id === pid);
                if (!parent) break;
                absX += parent.position.x;
                absY += parent.position.y;
                pid = parent.parentId as string | undefined;
              }
              reparentNode(device.id, { x: absX, y: absY }, { skipUndo: true });
            }
          }
          if (roomIdRef.current) state.keepInRoom([lastDevice.id], roomIdRef.current);
        }
      }, 0);
    },
    [paneId, screenToFlowPosition, addDevice, addRoom, addNote, reparentNode],
  );

  // Reconnection via React Flow's reconnection path (connected handle drags)
  // No snapshot here: a re-route can end without changing anything (a stub tag dragged
  // nowhere, or a cancelled drag), and pushUndo doesn't dedupe — an identical snapshot
  // would cost the user an extra Ctrl+Z to reach their previous real edit. The store
  // actions below take the snapshot on the paths that actually write.
  const onReconnectStart = useCallback((_event: React.MouseEvent, edge: Edge) => {
    reconnectingRef.current = true;
    reconnectEdgeRef.current = edge;
    reconnectDragRef.current = true;
    setReconnectingEdgeId(edge.id);
  }, []);

  const onReconnect = useCallback(
    (oldEdge: Edge, newConnection: Connection) => {
      if (!reconnectingRef.current) return; // cancelled with Escape
      reconnectingRef.current = false;
      const state = useSchematicStore.getState();
      // A re-route that would loop the device back to itself asks first (#380).
      if (state.reconnectOrConfirm(oldEdge, newConnection) === "stub-label-end") {
        state.addToast(STUB_TAG_END_MSG, "info");
      }
    },
    [],
  );

  const onReconnectEnd = useCallback(
    (_event: MouseEvent | TouchEvent, edge: Edge, handleType: HandleType) => {
      setReconnectingEdgeId(null);
      // The drag is over — React Flow calls this last, after onConnectEnd.
      reconnectDragRef.current = false;
      // Released over empty space: delete it (disconnect)
      if (reconnectingRef.current) {
        reconnectingRef.current = false;
        // React Flow reports the handle that stayed PUT (the anchor opposite the one
        // being dragged), so the end the user is holding is the other one. A stub leg's
        // device end is a true source/target and disconnects like any other connection —
        // the store cascades the partner leg and both tags with it (#318).
        const draggedEndNodeId = handleType === "source" ? edge.target : edge.source;
        const state = useSchematicStore.getState();
        if (state.disconnectConnectionEnd(edge.id, draggedEndNodeId) === "stub-label-end") {
          state.addToast(STUB_TAG_END_MSG, "info");
        }
      }
    },
    [],
  );

  /** Every device port handle a drag could land on, centred in flow space. The ghost
   *  preview and the release both search this one list so they can't disagree (#366).
   *
   *  Devices that aren't drawn are left out even though React Flow still holds their
   *  handle bounds. A virtual patch panel keeps the position and handles it had when it
   *  was last on canvas, so a search over raw internals would snap to phantom ports in
   *  an empty patch of canvas — and wiring one would break the invariant setPanelOffCanvas
   *  enforces ("a physically wired panel must stay on canvas"), besides being dropped from
   *  the router's node set so the connection would have nowhere to render. An auto-inserted
   *  adapter renders as a 1x1 invisible placeholder mid-connection for the same reason. */
  const connectableHandles = useCallback((): SnapHandle[] => {
    const state = useSchematicStore.getState();
    const out: SnapHandle[] = [];
    const shown = viewRef.current?.nodeIds;
    for (const node of state.nodes) {
      if (!isConnectableDevice(node, state.hiddenAdapterNodeIds)) continue;
      if (shown && !shown.has(node.id)) continue;
      const intNode = rfInstance.getInternalNode(node.id);
      if (!intNode) continue;
      const hBounds = intNode.internals.handleBounds;
      const handles = [...(hBounds?.source ?? []), ...(hBounds?.target ?? [])];
      if (!handles.length) continue;
      const absX = intNode.internals.positionAbsolute.x;
      const absY = intNode.internals.positionAbsolute.y;
      for (const h of handles) {
        if (!h.id) continue;
        out.push({
          nodeId: node.id,
          handleId: h.id,
          x: absX + h.x + h.width / 2,
          y: absY + h.y + h.height / 2,
        });
      }
    }
    return out;
  }, [rfInstance]);

  useEffect(
    () => registerCanvas({ paneId, flow: rfInstance as unknown as ReactFlowInstance, handles: connectableHandles }),
    [paneId, rfInstance, connectableHandles],
  );

  /** The port handle sitting directly under these client coords, if any. */
  const handleElementAt = useCallback((clientX: number, clientY: number) => {
    const el = document.elementFromPoint(clientX, clientY);
    const handleEl = el?.closest(".react-flow__handle") as HTMLElement | null;
    if (!handleEl) return null;
    const nodeId = handleEl.closest(".react-flow__node")?.getAttribute("data-id");
    const handleId = handleEl.getAttribute("data-handleid");
    return nodeId && handleId ? { nodeId, handleId } : null;
  }, []);

  /** Where a pointer is, in the two terms both the ghost and the release need: the flow
   *  position, and the port handle (if any) literally under the cursor.
   *  `snapToGrid: false` matters — the flow's snap grid is on, and letting the pointer
   *  round to the 16-px grid would move it up to 11 units away from where it really is. */
  const pointerConnectContext = useCallback(
    (clientX: number, clientY: number) => {
      // With the pages side by side the pointer may be over another pane: its ports, in its
      // own coordinates, are then the ones on offer. Every canvas shows the same schematic,
      // so whatever port it finds is a port here too.
      const canvas = split ? canvasAt(clientX, clientY) : null;
      const other = canvas && canvas.paneId !== paneId ? canvas : null;
      return {
        flow: (other?.flow.screenToFlowPosition ?? screenToFlowPosition)({ x: clientX, y: clientY }, { snapToGrid: false }),
        handleUnderCursor: handleElementAt(clientX, clientY),
        candidates: other ? other.handles() : connectableHandles(),
        other,
      };
    },
    [split, paneId, handleElementAt, screenToFlowPosition, connectableHandles],
  );

  /** React Flow resolves a drop by itself, against this canvas alone. Over another pane it
   *  would find whatever device happens to lie off screen at that distance, and in a room's
   *  tab a hidden one, so those are refused here and left to the release below. A port
   *  squarely under the cursor is right in any pane. */
  const pointerRef = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const track = (e: PointerEvent) => { pointerRef.current = { x: e.clientX, y: e.clientY }; };
    window.addEventListener("pointermove", track, true);
    return () => window.removeEventListener("pointermove", track, true);
  }, []);
  const isValidHere = useCallback((connection: Connection) => {
    const shown = viewRef.current?.nodeIds;
    const { x, y } = pointerRef.current;
    const canvas = split ? canvasAt(x, y) : null;
    if (canvas && canvas.paneId !== paneId) {
      const under = handleElementAt(x, y);
      const onIt = (nodeId: string, handleId: string | null) => under?.nodeId === nodeId && under.handleId === handleId;
      if (!onIt(connection.source, connection.sourceHandle) && !onIt(connection.target, connection.targetHandle)) return false;
    } else if (shown && !(shown.has(connection.source) && shown.has(connection.target))) {
      return false;
    }
    return isValidConnection(connection);
  }, [split, paneId, handleElementAt, isValidConnection]);

  // Shared helper: start preview line tracking from a handle
  const startPreviewTracking = useCallback(
    (event: MouseEvent | TouchEvent, nodeId: string, handleId: string | null, handleType: string) => {
      const fromSource = handleType === "source";

      // Get exact handle position from React Flow internals (flow space)
      const internal = rfInstance.getInternalNode(nodeId);
      const bounds = internal?.internals.handleBounds;
      const handle = [...(bounds?.source ?? []), ...(bounds?.target ?? [])].find((h) => h.id === handleId);
      let pos: { x: number; y: number };
      if (internal && handle) {
        pos = {
          x: internal.internals.positionAbsolute.x + handle.x + handle.width / 2,
          y: internal.internals.positionAbsolute.y + handle.y + handle.height / 2,
        };
      } else {
        const el = event.target as HTMLElement;
        const rect = el.getBoundingClientRect();
        // snapToGrid: false for the same reason connectTargetAt passes it — the flow's
        // 16-px snap grid is on, and rounding the ghost's own origin to it would start
        // the line up to 11 units off the port it left.
        pos = screenToFlowPosition(
          { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
          { snapToGrid: false },
        );
      }
      clickConnectFromRef.current = { ...pos, fromSource, nodeId, handleId };
      connectHandledRef.current = false;

      // Convert screen mouse coords to flow space using the ReactFlow container's position
      const containerRect = rfContainerRef.current?.getBoundingClientRect();
      const toFlowCoords = (clientX: number, clientY: number) => {
        const rx = clientX - (containerRect?.left ?? 0);
        const ry = clientY - (containerRect?.top ?? 0);
        const { x: vpx, y: vpy, zoom: vpz } = rfInstance.getViewport();
        return { x: (rx - vpx) / vpz, y: (ry - vpy) / vpz };
      };

      // Show preview immediately
      const clientX = "clientX" in event ? event.clientX : event.touches[0].clientX;
      const clientY = "clientY" in event ? event.clientY : event.touches[0].clientY;
      const mouseFlow = toFlowCoords(clientX, clientY);
      setConnectPreview({
        fromX: pos.x, fromY: pos.y,
        toX: mouseFlow.x, toY: mouseFlow.y,
        fromSource, snapped: false, valid: true, adaptable: false,
      });

      // Snap detection
      const from = { ...pos, fromSource };
      const sourceNodeId = nodeId;
      const sourceHandleId = handleId;
      const origin = { nodeId: sourceNodeId, handleId: sourceHandleId };

      const findSnapTarget = (clientX: number, clientY: number) => {
        const { flow, handleUnderCursor, candidates, other } = pointerConnectContext(clientX, clientY);
        const best = resolveConnectTarget(flow.x, flow.y, handleUnderCursor, candidates, origin);
        if (!best) return null;

        const connection = fromSource
          ? { source: sourceNodeId, sourceHandle: sourceHandleId, target: best.nodeId, targetHandle: best.handleId }
          : { source: best.nodeId, sourceHandle: best.handleId, target: sourceNodeId, targetHandle: sourceHandleId };
        const state2 = useSchematicStore.getState();
        const accepted = state2.isValidConnection(connection as Connection);

        // A refused port the cursor isn't actually on, in the two cases where the release
        // won't act on it, so the ghost mustn't colour it (#366) — see resolveRelease:
        //  - a port on the drag's own device. Without this the ghost lit up the port 16
        //    units below the one being dragged.
        //  - any port during a re-route. React Flow re-wires a valid one from anywhere in
        //    the radius, but the release backstop stays out of that gesture.
        const ownDevice = best.nodeId === sourceNodeId;
        if (
          !accepted && (ownDevice || reconnectDragRef.current) &&
          !isPointerOnPort(flow.x, flow.y, handleUnderCursor, best)
        ) return null;

        // A pass-through jack whose face won't mate still reaches the adapter flow on
        // release (#449), so it previews green like a connector mismatch anywhere else.
        // Only for a new connection: a re-route (a cable's end or a stub leg) onto a jack
        // that won't mate is refused on release, so its ghost stays red.
        const valid = accepted || state2.opensJackAdapterFlow(connection as Connection);

        // Check if an adapter exists for this mismatch (yellow indicator)
        let adaptable = false;
        // Not for a re-route that would loop back to its own device: that one is refused.
        const refusal = valid ? null : state2.explainConnectionRefusal(connection as Connection);
        // Nor for a port that's already taken: no adapter makes room there.
        if (!valid && refusal?.code !== "occupied" && !(ownDevice && reconnectDragRef.current)) {
          const srcNodeId = fromSource ? sourceNodeId : best.nodeId;
          const srcHandleId = fromSource ? sourceHandleId : best.handleId;
          const tgtNodeId = fromSource ? best.nodeId : sourceNodeId;
          const tgtHandleId = fromSource ? best.handleId : sourceHandleId;
          const srcNode = state2.nodes.find((n) => n.id === srcNodeId);
          const tgtNode = state2.nodes.find((n) => n.id === tgtNodeId);
          if (srcNode?.type === "device" && tgtNode?.type === "device") {
            const srcPort = srcHandleId ? findPortByHandle(srcNode.data as DeviceData, srcHandleId) : undefined;
            const tgtPort = tgtHandleId ? findPortByHandle(tgtNode.data as DeviceData, tgtHandleId) : undefined;
            // A jack's adapter flow is already covered by `valid`; every other refusal there
            // is final, so it never previews yellow.
            if (srcPort && tgtPort && srcPort.direction !== "passthrough" && tgtPort.direction !== "passthrough") {
              const allTemplates = [...DEVICE_TEMPLATES, ...state2.customTemplates];
              // Same endpoint filter onConnect's auto-insert uses, so the yellow
              // preview and the drop outcome can't disagree (#310): an adapter that
              // exists but can't be wired between these port directions is not offered.
              const endpoints = { sourcePort: srcPort, targetPort: tgtPort };
              if (srcPort.signalType !== tgtPort.signalType) {
                adaptable = findAdaptersForSignalBridge(srcPort.signalType, tgtPort.signalType, allTemplates, endpoints).length > 0;
              } else if (
                srcPort.connectorType && tgtPort.connectorType && srcPort.connectorType !== tgtPort.connectorType
                // Same signal, both outputs or both inputs: the drop is refused on direction
                // whatever adapter exists, so the ghost must not promise one (#439).
                && refusal?.code !== "direction"
              ) {
                adaptable = findAdaptersForConnectorBridge(srcPort.connectorType, tgtPort.connectorType, srcPort.signalType, allTemplates, endpoints).length > 0
                  || !areConnectorsCompatible(srcPort.connectorType, tgtPort.connectorType);
              }
            }
          }
        }

        // A red ghost says why (#439). Yellow means an adapter will bridge it, so
        // there is nothing to explain there.
        const reason = adaptable ? undefined : refusal?.message;
        // The ghost is drawn from this canvas, so a port in another pane is placed by where it
        // is on screen.
        const at = other
          ? screenToFlowPosition(other.flow.flowToScreenPosition(best), { snapToGrid: false })
          : best;
        return { x: at.x, y: at.y, valid, adaptable, reason };
      };

      const onMove = (e: MouseEvent) => {
        const mouse = toFlowCoords(e.clientX, e.clientY);
        const snap = findSnapTarget(e.clientX, e.clientY);
        setConnectPreview({
          fromX: from.x, fromY: from.y,
          toX: snap ? snap.x : mouse.x, toY: snap ? snap.y : mouse.y,
          fromSource: from.fromSource,
          snapped: !!snap,
          valid: snap ? snap.valid : true,
          adaptable: snap ? snap.adaptable : false,
          reason: snap?.reason,
          outside: split && !rfContainerRef.current?.contains(document.elementFromPoint(e.clientX, e.clientY)),
        });
      };
      window.addEventListener("mousemove", onMove);
      clickConnectCleanupRef.current = () => {
        window.removeEventListener("mousemove", onMove);
      };
    },
    [split, pointerConnectContext, rfInstance, screenToFlowPosition],
  );

  // Click-to-connect: first click on a handle
  const onClickConnectStart = useCallback(
    (event: MouseEvent | TouchEvent, params: { nodeId: string | null; handleId: string | null; handleType: string | null }) => {
      if (!params.nodeId || !params.handleType) return;
      // eslint-disable-next-line react-hooks/immutability -- intentional mutable ref flag
      isClickConnectMode.current = true;
      setClickConnecting(true);
      startPreviewTracking(event, params.nodeId, params.handleId, params.handleType);
    },
    [startPreviewTracking],
  );

  /** The connection a gesture that started at `from` makes when it lands on `target`.
   *  The end it started from keeps the role it started with, so a drag out of an output
   *  sources the connection and a drag out of an input receives it. */
  const connectionBetween = useCallback(
    (
      from: { nodeId: string; handleId: string | null; fromSource: boolean },
      target: { nodeId: string; handleId: string | null },
    ): Connection =>
      (from.fromSource
        ? { source: from.nodeId, sourceHandle: from.handleId, target: target.nodeId, targetHandle: target.handleId }
        : { source: target.nodeId, sourceHandle: target.handleId, target: from.nodeId, targetHandle: from.handleId }) as Connection,
    [],
  );

  /**
   * The backstop that makes the ghost preview binding (#366): whatever port the ghost
   * snapped to, the release acts on it. Runs only when React Flow declined the drop
   * itself (connectHandledRef is still clear), which happens in two ways —
   *
   *  - the connection needs an adapter, so it fails isValidConnection and React Flow
   *    never fires onConnect. The store's onConnect raises the signal/connector
   *    mismatch and auto-inserts the adapter. Used by the click path too, which had no
   *    equivalent at all — clicking two ports that need an adapter did nothing.
   *  - the connection is perfectly valid but React Flow resolved the release against a
   *    different handle than the ghost did. It picks the closest handle on the whole
   *    canvas, stub-tag handles included, and refuses when that one isn't connectable.
   *
   * Either way the port comes from the same CONNECT_SNAP_RADIUS search the ghost used,
   * instead of the old "cursor must be literally on the ~10-unit handle" rule, which is
   * what made a coloured ghost fizzle unless the user crept closer.
   *
   * A re-route drag is the exception, and resolveRelease holds the reasoning: React Flow
   * fires the connect callbacks for those too, so the backstop keeps the narrow pre-#366
   * rule there rather than duplicating a re-wire or inventing a connection out of a
   * release meant to disconnect.
   */
  const completeConnectAt = useCallback((clientX: number, clientY: number) => {
    const from = clickConnectFromRef.current;
    if (!from) return;
    const connectionFor = (target: { nodeId: string; handleId: string }): Connection =>
      connectionBetween(from, target);
    const { flow, handleUnderCursor, candidates, other } = pointerConnectContext(clientX, clientY);
    const isValid = (t: SnapHandle) => useSchematicStore.getState().isValidConnection(connectionFor(t));
    if (other && reconnectDragRef.current && reconnectEdgeRef.current && !connectHandledRef.current) {
      // React Flow re-wires onto a valid port anywhere in the radius, but only on its own
      // canvas. Without this the end dropped beside a port of another pane would be taken
      // for a release over empty space, and the cable deleted.
      const near = resolveConnectTarget(flow.x, flow.y, handleUnderCursor, candidates, from);
      if (near && !handleUnderCursor && isValid(near)) {
        onReconnect(reconnectEdgeRef.current, connectionFor(near));
        return;
      }
    }
    const target = resolveRelease(
      {
        origin: from,
        // React Flow already made the connection — don't re-run it against the
        // now-occupied port.
        flowHandledConnect: connectHandledRef.current,
        reconnecting: reconnectDragRef.current,
        pointerX: flow.x,
        pointerY: flow.y,
        handleUnderCursor,
        candidates,
      },
      isValid,
    );
    if (!target) return;
    // A re-route that lands on a port is never a disconnect: refused, it leaves the cable
    // as it was, and an adapter (or Connect Anyway) replaces it. Only a release over empty
    // space disconnects, in onReconnectEnd.
    reconnectingRef.current = false;
    useSchematicStore.getState().connectOrExplain(connectionFor(target), { rerouting: reconnectDragRef.current });
  }, [connectionBetween, onReconnect, pointerConnectContext]);

  /** Click-to-connect landing on a device's body rather than on one of its ports: wire
   *  the first port that takes the connection, and failing that hand the first port that
   *  doesn't to the store, which raises the mismatch and offers the adapter.
   *
   *  Every handle is searched, not just the target- or source-side ones, because
   *  bidirectional ports register both of their faces as type="source" for React Flow. */
  const connectToDeviceBody = useCallback(
    (from: { nodeId: string; handleId: string | null; fromSource: boolean }, nodeId: string) => {
      const hBounds = rfInstance.getInternalNode(nodeId)?.internals.handleBounds;
      const connections = [...(hBounds?.source ?? []), ...(hBounds?.target ?? [])]
        .filter((h) => h.id)
        .map((h) => connectionBetween(from, { nodeId, handleId: h.id! }));
      useSchematicStore.getState().connectToFirstPort(nodeId, connections);
    },
    [connectionBetween, rfInstance],
  );

  /**
   * The second click of click-to-connect, wherever it lands other than squarely on a
   * port — the pane, a device body, a room (#366).
   *
   * A click straight on a port is React Flow's own handle click, and that one already
   * finishes through onClickConnectEnd. Every other click used a rule of its own: the
   * pane cancelled outright, and a device body scanned that whole device for some port
   * that fit. Neither looked at the ghost, so a click a few units short of a port did
   * nothing while the ghost sat snapped and coloured on it — Dylan's "if we see a ghost,
   * a click should create the connection". resolveClickRelease puts the snapped port
   * first, resolved by the same search the drag release uses, with the device-body scan
   * left underneath it for a click on a device with no port inside the radius.
   *
   * A third landing spot has to be taken out of play rather than handled here: an
   * existing cable. Every one carries an invisible 20-px interaction stroke, and a click
   * on it reaches neither the pane nor a device — React Flow just selects the cable. The
   * `click-connecting` class on the flow wrapper makes the cable layer transparent for
   * the length of the gesture, so those clicks arrive here through the pane instead.
   */
  const completeClickConnectAt = useCallback(
    (clientX: number, clientY: number, clickedDeviceId: string | null) => {
      const from = clickConnectFromRef.current;
      if (!from) return;
      const connectionFor = (target: { nodeId: string; handleId: string }): Connection =>
        connectionBetween(from, target);
      const { flow, handleUnderCursor, candidates } = pointerConnectContext(clientX, clientY);
      const decision = resolveClickRelease(
        {
          origin: from,
          flowHandledConnect: connectHandledRef.current,
          pointerX: flow.x,
          pointerY: flow.y,
          handleUnderCursor,
          candidates,
        },
        (t) => useSchematicStore.getState().isValidConnection(connectionFor(t)),
        clickedDeviceId,
      );
      if (decision.kind === "port") {
        useSchematicStore.getState().connectOrExplain(connectionFor(decision.target));
      } else if (decision.kind === "device") {
        connectToDeviceBody(from, decision.nodeId);
      }
    },
    [connectToDeviceBody, connectionBetween, pointerConnectContext],
  );

  // Click-to-connect: second click completes or cancels
  const onClickConnectEnd = useCallback(
    (event?: MouseEvent | TouchEvent) => {
      const clientX = !event ? undefined : "clientX" in event ? event.clientX : event.changedTouches?.[0]?.clientX;
      const clientY = !event ? undefined : "clientY" in event ? event.clientY : event.changedTouches?.[0]?.clientY;
      if (clientX !== undefined && clientY !== undefined) {
        completeConnectAt(clientX, clientY);
      }
      clearClickConnect();
    },
    [clearClickConnect, completeConnectAt],
  );

  // The second click may land in another pane. That canvas knows nothing of the gesture and
  // would start one of its own, so the press is taken here before it gets there.
  useEffect(() => {
    if (!clickConnecting || !split) return;
    const take = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const canvas = canvasAt(e.clientX, e.clientY);
      if (!canvas || canvas.paneId === paneId) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type !== "click") return;
      const device = (e.target as HTMLElement).closest(".react-flow__node-device")?.getAttribute("data-id") ?? null;
      completeClickConnectAt(e.clientX, e.clientY, device);
      clearClickConnect();
      rfStore.setState({ connectionClickStartHandle: null });
    };
    const events = ["pointerdown", "mousedown", "click"] as const;
    for (const name of events) window.addEventListener(name, take, true);
    return () => { for (const name of events) window.removeEventListener(name, take, true); };
  }, [clickConnecting, split, paneId, completeClickConnectAt, clearClickConnect, rfStore]);

  // Drag-to-connect: show preview on drag start
  const onConnectStart = useCallback(
    (event: MouseEvent | TouchEvent, params: { nodeId: string | null; handleId: string | null; handleType: "source" | "target" | null }) => {
      if (!params.nodeId || !params.handleType) return;
      startPreviewTracking(event, params.nodeId, params.handleId, params.handleType);
    },
    [startPreviewTracking],
  );

  // Drag-to-connect: clear preview on drag end (but not if in click-connect mode)
  // Also honours the release on whatever port the ghost had snapped to (#366)
  const onConnectEnd = useCallback((event: MouseEvent | TouchEvent) => {
    if (!isClickConnectMode.current) {
      // Before clearing, act on the port the drop landed on if React Flow didn't
      const clientX = "clientX" in event ? event.clientX : event.changedTouches?.[0]?.clientX;
      const clientY = "clientY" in event ? event.clientY : event.changedTouches?.[0]?.clientY;
      if (clientX !== undefined && clientY !== undefined) {
        completeConnectAt(clientX, clientY);
      }
      clearClickConnect();
    }
  }, [clearClickConnect, completeConnectAt]);

  // Clicking empty space ends click-to-connect — on the port the ghost is snapped to if
  // there is one, otherwise cancelling (#366); double-click opens quick-add
  const onPaneClick = useCallback(
    (event: React.MouseEvent) => {
      if (isClickConnectMode.current) {
        completeClickConnectAt(event.clientX, event.clientY, null);
        clearClickConnect();
        rfStore.setState({ connectionClickStartHandle: null });
        return;
      }

      // Double-click detection
      const now = Date.now();
      const last = lastPaneClickRef.current;
      if (
        now - last.time < 400 &&
        Math.abs(event.clientX - last.x) < 10 &&
        Math.abs(event.clientY - last.y) < 10
      ) {
        const pos = screenToFlowPosition({ x: event.clientX, y: event.clientY });
        setQuickAddPos(pos);
        lastPaneClickRef.current = { time: 0, x: 0, y: 0 };
        return;
      }
      lastPaneClickRef.current = { time: now, x: event.clientX, y: event.clientY };
    },
    [clearClickConnect, completeClickConnectAt, rfStore, screenToFlowPosition],
  );

  const onNodeDragStart = useCallback(() => {
    setPendingUndoSnapshot();
    useSchematicStore.setState({ isDragging: true });
  }, [setPendingUndoSnapshot]);

  const onNodeDrag = useCallback(
    (_event: React.MouseEvent, draggedNode: Node, draggedNodes: Node[]) => {
      const state = useSchematicStore.getState();

      // Waypoint and bundle-junction nodes are simple router anchors: grid-snap, no
      // overlap or reparent logic. (The router grid-snaps the bundle spine column too,
      // so snapping the junction keeps the box aligned with the drawn trunk.)
      if (draggedNode.type === "waypoint" || draggedNode.type === "bundle-junction") {
        const sx = Math.round(draggedNode.position.x / GRID_SIZE) * GRID_SIZE;
        const sy = Math.round(draggedNode.position.y / GRID_SIZE) * GRID_SIZE;
        if (sx !== draggedNode.position.x || sy !== draggedNode.position.y) {
          const updated = state.nodes.map((n) =>
            n.id === draggedNode.id ? { ...n, position: { x: sx, y: sy } } : n,
          );
          useSchematicStore.setState({ nodes: updated as SchematicNode[] });
        }
        return;
      }

      const snap = computeSnap(draggedNode as SchematicNode, state.nodes, {
        useShortNames: state.useShortNames,
        wrapDeviceLabels: state.wrapDeviceLabels,
      }, state.edges);
      setSnapGuides(snap.guides);

      // Group drag (#134): snap the anchor and apply that delta uniformly to
      // every dragged node so relative spacing is preserved. Without this each
      // node snaps independently and the group deforms (some land on ports,
      // others on grid, cascading across draggedNodes).
      const isGroupDrag = draggedNodes && draggedNodes.length > 1;
      if (isGroupDrag) {
        const dx = snap.x - draggedNode.position.x;
        const dy = snap.y - draggedNode.position.y;
        if (dx === 0 && dy === 0) return;
        const draggedIds = new Set(draggedNodes.map((n) => n.id));
        const updated = state.nodes.map((n) => {
          if (!draggedIds.has(n.id)) return n;
          // Skip nodes whose parent is also being dragged — they move via parent
          if (n.parentId && draggedIds.has(n.parentId)) return n;
          return { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } };
        });
        useSchematicStore.setState({ nodes: updated as SchematicNode[] });
        return;
      }

      // Single-node drag: existing snap + overlap-detect path.
      const snappedX = snap.x;
      const snappedY = snap.y;
      if (snappedX !== draggedNode.position.x || snappedY !== draggedNode.position.y) {
        const snappedNode = { ...draggedNode, position: { x: snappedX, y: snappedY } } as SchematicNode;
        const updated = state.nodes.map((n) =>
          n.id === draggedNode.id ? snappedNode : n,
        );
        // Show red overlap indicator when device conflicts with a neighbor
        // Speculatively reparent so overlap works when dragging into a room
        const checkNode = speculativeReparent(snappedNode, updated as SchematicNode[]);
        const overlap = detectOverlap(checkNode, updated as SchematicNode[], state.hiddenAdapterNodeIds);
        useSchematicStore.setState({
          nodes: updated as SchematicNode[],
          overlapNodeId: overlap ? draggedNode.id : null,
        });
      } else {
        const checkNode = speculativeReparent(draggedNode as SchematicNode, state.nodes);
        const overlap = detectOverlap(checkNode, state.nodes, state.hiddenAdapterNodeIds);
        useSchematicStore.setState({ overlapNodeId: overlap ? draggedNode.id : null });
      }
    },
    [],
  );

  const onNodeDragStop = useCallback(
    (_event: React.MouseEvent, draggedNode: Node, draggedNodes: Node[]) => {
      setSnapGuides([]);

      const state = useSchematicStore.getState();

      // Waypoints and bundle junctions are router anchors — no spacing/overlap/reparent.
      // Grid-snap the final position and bail; for waypoints store.onNodesChange syncs
      // manualWaypoints from the resting position, and for junctions the node-digest
      // reroute redraws the comb through the new break-in/out position.
      if (draggedNode.type === "waypoint" || draggedNode.type === "bundle-junction") {
        const sx = Math.round(draggedNode.position.x / GRID_SIZE) * GRID_SIZE;
        const sy = Math.round(draggedNode.position.y / GRID_SIZE) * GRID_SIZE;
        if (sx !== draggedNode.position.x || sy !== draggedNode.position.y) {
          const updated = state.nodes.map((n) =>
            n.id === draggedNode.id ? { ...n, position: { x: sx, y: sy } } : n,
          );
          useSchematicStore.setState({
            nodes: updated as SchematicNode[],
            isDragging: false,
            overlapNodeId: null,
          });
        } else {
          useSchematicStore.setState({ isDragging: false, overlapNodeId: null });
        }
        flushPendingSnapshot();
        return;
      }

      // Group drag (#134): snap the anchor only and apply that delta uniformly
      // to every dragged node so the group lands aligned without losing its
      // relative spacing. enforceMinSpacing is skipped — it's a per-node
      // correction that would re-introduce the cascade we're avoiding here.
      const isGroupDrag = draggedNodes && draggedNodes.length > 1;
      if (isGroupDrag) {
        const snap = computeSnap(draggedNode as SchematicNode, state.nodes, {
          useShortNames: state.useShortNames,
          wrapDeviceLabels: state.wrapDeviceLabels,
        }, state.edges);
        const dx = snap.x - draggedNode.position.x;
        const dy = snap.y - draggedNode.position.y;
        const draggedIds = new Set(draggedNodes.map((n) => n.id));
        // The anchor delta plus the absolute-grid rest correction (#327): React
        // Flow lands a group by rounding one reference node onto the grid and
        // shifting the rest by that offset, which leaves members with a
        // different sub-grid residue — devices inside an off-grid room — off the
        // absolute routing grid. The correction re-hangs the group off the
        // anchor we just snapped, so the reference's residue does not survive.
        // Edges are passed so a co-dragged stub tag rides with the device its leg
        // ends at instead of being left behind by that correction (#334).
        const moves = snapGroupRestPositions(
          state.nodes, draggedIds, { dx, dy }, draggedNode.id, state.edges, state.hiddenAdapterNodeIds,
        );
        // A text stub dragged without its device still mustn't rest on it (#475).
        for (const n of state.nodes) {
          if (n.type !== "text-stub" || !draggedIds.has(n.id) || draggedIds.has(n.data.anchorNodeId)) continue;
          if (n.parentId && draggedIds.has(n.parentId)) continue;
          const at = { ...n, position: moves.get(n.id) ?? n.position };
          const rest = enforceMinSpacing(at, state.nodes, state.hiddenAdapterNodeIds);
          if (rest) moves.set(n.id, rest);
        }
        let updatedNodes: SchematicNode[] = state.nodes;
        if (moves.size > 0) {
          updatedNodes = state.nodes.map((n) => {
            const pos = moves.get(n.id);
            return pos ? { ...n, position: pos } : n;
          }) as SchematicNode[];
          useSchematicStore.setState({ nodes: updatedNodes, isDragging: false, overlapNodeId: null });
          useSchematicStore.getState().saveToLocalStorage();
        } else {
          useSchematicStore.setState({ isDragging: false, overlapNodeId: null });
        }

        // Reparent each dragged node against its new absolute position. Skip
        // nodes whose parent is also being dragged (they move with the parent).
        const nodeById = new Map(updatedNodes.map((n) => [n.id, n]));
        let anyRoomMoved = false;
        for (const dn of draggedNodes) {
          if (dn.parentId && draggedIds.has(dn.parentId as string)) continue;
          const node = nodeById.get(dn.id);
          if (!node) continue;
          const off = parentOffsetFromMap(node, nodeById);
          reparentNode(
            dn.id,
            { x: node.position.x + off.dx, y: node.position.y + off.dy },
            { skipUndo: true },
          );
          if (dn.type === "room") anyRoomMoved = true;
        }
        if (anyRoomMoved) {
          reparentAllDevices({ skipUndo: true });
          // Moving a room shifts its children by the origin delta; if the origin
          // sat off-grid, that delta knocks every child off the absolute grid.
          const snapChildren = useSchematicStore.getState().snapRoomChildrenToGrid;
          for (const dn of draggedNodes) {
            if (dn.type === "room") snapChildren(dn.id);
          }
        }

        // #346: the tag bookkeeping below runs on the single-device path only, and
        // nothing this branch calls stands in for it — reparentNode early-returns
        // on an unchanged parent, so the store's copy never fires either. Without
        // this, a tag whose device was dragged but which was not itself selected
        // stays where it was, with a dogleg the length of the whole drag. Run it
        // once the group has settled so it sees final positions, and save: the
        // `userMoved` it stamps on a tag dragged clear of its device is a user
        // placement that has to survive a reload.
        const st = useSchematicStore.getState();
        const settledNodes = settleTagsAfterMove(
          st.nodes, st.edges, draggedIds, st.hiddenAdapterNodeIds,
        );
        if (settledNodes) {
          useSchematicStore.setState({ nodes: settledNodes });
          useSchematicStore.getState().saveToLocalStorage();
        }
        if (roomIdRef.current) st.keepInRoom([...draggedIds], roomIdRef.current);

        flushPendingSnapshot();
        return;
      }

      // Apply final snap so the node lands on the aligned position. For stubs,
      // computeSnap already handles port-priority + center-grid fallback.
      const snap = computeSnap(draggedNode as SchematicNode, state.nodes, {
        useShortNames: state.useShortNames,
        wrapDeviceLabels: state.wrapDeviceLabels,
      }, state.edges);
      let finalX = snap.x;
      let finalY = snap.y;

      // Enforce minimum spacing so stubs don't land inside neighbor obstacle rects
      // Speculatively reparent so enforcement works when dragging into a room
      const snappedNode = { ...draggedNode, position: { x: finalX, y: finalY } } as SchematicNode;
      const checkNode = speculativeReparent(snappedNode, state.nodes);
      const spacing = enforceMinSpacing(checkNode, state.nodes, state.hiddenAdapterNodeIds, snap);
      if (spacing) {
        // Convert back to absolute coords if speculatively reparented
        if (checkNode.parentId && !draggedNode.parentId) {
          const room = state.nodes.find((n) => n.id === checkNode.parentId);
          if (room) {
            finalX = spacing.x + room.position.x;
            finalY = spacing.y + room.position.y;
          }
        } else {
          finalX = spacing.x;
          finalY = spacing.y;
        }
      }

      // A device that merely rested inside its room got grid-rounded in room-
      // RELATIVE coords by React Flow's snapGrid — off the absolute routing grid
      // when the room origin sits off-grid. Round the untouched axes in absolute
      // space so its ports meet cables from unsectioned devices cleanly (#322).
      const nodeById = new Map<string, SchematicNode>();
      for (const n of state.nodes) nodeById.set(n.id, n);
      ({ x: finalX, y: finalY } = snapParentedRestPosition(
        draggedNode as SchematicNode,
        { x: finalX, y: finalY },
        nodeById,
      ));

      if (finalX !== draggedNode.position.x || finalY !== draggedNode.position.y) {
        const updated = state.nodes.map((n) =>
          n.id === draggedNode.id ? { ...n, position: { x: finalX, y: finalY } } : n,
        );
        useSchematicStore.setState({ nodes: updated as SchematicNode[], isDragging: false, overlapNodeId: null });
        // Persist the snap-corrected position. onNodesChange already saved the
        // grid-aligned drag position via its own saveToLocalStorage; without this
        // explicit save, our correction (e.g. stub label centering on a sub-grid
        // port row Y) lives only in memory and gets lost on next reload because
        // reparentNode below early-returns when there's no parent change.
        useSchematicStore.getState().saveToLocalStorage();
      } else {
        useSchematicStore.setState({ isDragging: false, overlapNodeId: null });
      }

      // Compute absolute position by walking the full parent chain
      const dragOff = parentOffsetFromMap(draggedNode as SchematicNode, nodeById);
      reparentNode(
        draggedNode.id,
        { x: finalX + dragOff.dx, y: finalY + dragOff.dy },
        { skipUndo: true },
      );
      // When a room is moved, re-evaluate every device: ones that now fall
      // inside the moved room become its children, ones that fell out get
      // unparented. Children of the moved room itself already travelled with
      // it via relative coords, but findBestEnclosingRoom will pick the
      // smallest enclosing room so nested layouts still resolve correctly.
      if (draggedNode.type === "room") {
        reparentAllDevices({ skipUndo: true });
        // Moving a room shifts its children by the origin delta; if the origin
        // sat off-grid, that delta knocks every child off the absolute grid.
        useSchematicStore.getState().snapRoomChildrenToGrid(draggedNode.id);
      }

      // #182: keep tags glued to their device. When a device moves, re-anchor its
      // connected (non-user-positioned) tags to the moved port by clearing `placed` —
      // StubLabelNode.tryPlace then re-runs and follows the device instead of leaving the
      // tag stranded with a dogleg. When a tag itself is dragged, mark it `userMoved` so
      // later device moves leave the user's placement alone.
      if (draggedNode.type === "device") {
        const st = useSchematicStore.getState();
        const settledNodes = settleTagsAfterMove(st.nodes, st.edges, new Set([draggedNode.id]));
        if (settledNodes) useSchematicStore.setState({ nodes: settledNodes });
      } else if (draggedNode.type === "stub-label") {
        useSchematicStore.setState((prev) => ({
          nodes: prev.nodes.map((n) =>
            n.id === draggedNode.id && n.type === "stub-label"
              ? { ...n, data: { ...(n.data as StubLabelData), userMoved: true, placed: true } }
              : n,
          ),
        }));
        useSchematicStore.getState().saveToLocalStorage();
      } else if (draggedNode.type === "text-stub") {
        useSchematicStore.setState((prev) => ({
          nodes: prev.nodes.map((n) =>
            n.id === draggedNode.id && n.type === "text-stub"
              ? { ...n, data: { ...(n.data as TextStubData), userMoved: true, placed: true } }
              : n,
          ),
        }));
        useSchematicStore.getState().saveToLocalStorage();
      }
      // Dropped outside the frame of the room this tab shows, it would vanish from the tab.
      if (roomIdRef.current) useSchematicStore.getState().keepInRoom([draggedNode.id], roomIdRef.current);

      flushPendingSnapshot();
    },
    [reparentNode, reparentAllDevices, flushPendingSnapshot],
  );

  // These go to <ReactFlow> as props, so they must keep one identity between renders: a new
  // function or object makes React Flow re-render every device and cable (#437).
  const onFlowConnect = useCallback((connection: Connection) => {
    // React Flow validated and accepted this one; the end handlers must not
    // re-check it once the port is occupied and re-enter the mismatch branch.
    // connectOrExplain rather than onConnect so a loop back to the same device asks
    // first (#380).
    connectHandledRef.current = true;
    connectOrExplain(connection);
    clearClickConnect();
  }, [connectOrExplain, clearClickConnect]);

  const onNodeClick = useCallback((event: React.MouseEvent, node: Node) => {
    if (!isClickConnectMode.current) return;
    // A click on a port is React Flow's own — onClickConnectEnd finishes that one.
    const target = event.target as HTMLElement;
    if (target.closest('.react-flow__handle')) return;

    // Anything else — a device body, a room, a note — goes through the one snap
    // rule: the port the ghost is showing wins, and only a click with no port in
    // range falls back to scanning the clicked device (#366).
    completeClickConnectAt(event.clientX, event.clientY, node.type === "device" ? node.id : null);
    clearClickConnect();
    rfStore.setState({ connectionClickStartHandle: null });
  }, [completeClickConnectAt, clearClickConnect, rfStore]);

  const onNodeDoubleClick = useCallback((event: React.MouseEvent, node: Node) => {
    if (node.type !== "room") return;
    // If double-click landed on the label, let the label's own handler deal with it
    const target = event.target as HTMLElement;
    if (target.closest("span, input")) return;
    const pos = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    setQuickAddPos(pos);
  }, [screenToFlowPosition]);

  const onNodeContextMenu = useCallback((event: React.MouseEvent, node: Node) => {
    if (node.type === "room") {
      event.preventDefault();
      useSchematicStore.setState({
        roomContextMenu: { nodeId: node.id, screenX: event.clientX, screenY: event.clientY },
      });
    } else if (node.type === "device") {
      event.preventDefault();
      useSchematicStore.setState({
        deviceContextMenu: { nodeId: node.id, screenX: event.clientX, screenY: event.clientY },
      });
    } else if (node.type === "stub-label") {
      event.preventDefault();
      useSchematicStore.setState({
        stubLabelContextMenu: { nodeId: node.id, screenX: event.clientX, screenY: event.clientY },
      });
    } else if (node.type === "text-stub") {
      event.preventDefault();
      useSchematicStore.setState({
        textStubContextMenu: { nodeId: node.id, screenX: event.clientX, screenY: event.clientY },
      });
    } else if (node.type === "image") {
      event.preventDefault();
      useSchematicStore.setState({
        imageContextMenu: { nodeId: node.id, screenX: event.clientX, screenY: event.clientY },
      });
    } else if (node.type === "note") {
      // While the note's text is being edited, leave the browser's own menu (spelling, paste).
      if ((event.target as HTMLElement).closest('[contenteditable="true"]')) return;
      event.preventDefault();
      useSchematicStore.setState({
        noteContextMenu: { nodeId: node.id, screenX: event.clientX, screenY: event.clientY },
      });
    } else if (node.type === "waypoint" || node.type === "bundle-junction") {
      // A handle sits on top of its cable, so it opens the cable's menu, at the handle.
      event.preventDefault();
      const { nodes, edges } = useSchematicStore.getState();
      const { bundleId } = node.data as { bundleId?: string };
      const edgeId = bundleId
        ? edges.find((e) => e.data?.bundleId === bundleId)?.id
        : (node.data as { edgeId: string }).edgeId;
      const handle = nodes.find((n) => n.id === node.id);
      if (!edgeId || !handle) return;
      const { dx, dy } = parentOffsetFromMap(handle, new Map(nodes.map((n) => [n.id, n] as const)));
      useSchematicStore.setState({
        edgeContextMenu: {
          edgeId, screenX: event.clientX, screenY: event.clientY,
          flowX: handle.position.x + dx, flowY: handle.position.y + dy,
        },
      });
    }
  }, []);

  const onEdgeContextMenu = useCallback((event: React.MouseEvent, edge: Edge) => {
    event.preventDefault();
    const flowPos = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    useSchematicStore.setState({
      edgeContextMenu: {
        edgeId: edge.id,
        screenX: event.clientX,
        screenY: event.clientY,
        flowX: flowPos.x,
        flowY: flowPos.y,
      },
    });
  }, [screenToFlowPosition]);

  const defaultEdgeOptions = useMemo(
    () => ({ type: "smoothstep", interactionWidth: edgeHitboxSize }),
    [edgeHitboxSize],
  );

  // Dynamic minZoom: allow zooming out just enough to see all nodes, with padding
  const canvasWidth = useStore((s) => s.width);
  const canvasHeight = useStore((s) => s.height);
  const minZoom = useMemo(() => minZoomToFit(nodes, canvasWidth, canvasHeight), [nodes, canvasWidth, canvasHeight]);
  const paintedNodes = useMemo(() => {
    const layered = withNoteLayers(nodes);
    return roomId && view ? nodesForRoomView(layered, roomId, view) : layered;
  }, [nodes, roomId, view]);
  const paintedEdges = useMemo(
    () => (roomId && view ? edgesForRoomView(visibleEdges, view) : visibleEdges),
    [visibleEdges, roomId, view],
  );
  // The first fit is React Flow's own; it only reads the options it is mounted with.
  const [firstFit] = useState(() => (view ? { nodes: [...view.nodeIds].map((id) => ({ id })) } : undefined));

  return (
    <>
    <ReactFlow
      // Port elements are looked up by id across the whole document, so each canvas needs its own.
      id={paneId}
      ref={rfContainerRef}
      className={[
        debugEdges ? "debug-active" : "",
        clickConnecting ? "click-connecting" : "",
        selectionDirection ? `selection-${selectionDirection}` : "",
        panMode === "pan-first" && !shiftHeld && !isMobile ? "pan-mode" : "",
      ].filter(Boolean).join(" ") || undefined}
      nodes={paintedNodes}
      edges={paintedEdges}
      onNodesChange={onNodesChange}
      onNodeDragStart={onNodeDragStart}
      onNodeDrag={onNodeDrag}
      onNodeDragStop={onNodeDragStop}
      onEdgesChange={onEdgesChange}
      onConnect={onFlowConnect}
      onConnectStart={onConnectStart}
      onConnectEnd={onConnectEnd}
      onClickConnectStart={onClickConnectStart}
      onClickConnectEnd={onClickConnectEnd}
      onPaneClick={onPaneClick}
      // Locked room context menu is handled by capture-phase listener on rfContainerRef

      onNodeClick={onNodeClick}
      onNodeDoubleClick={onNodeDoubleClick}
      onNodeContextMenu={onNodeContextMenu}
      onReconnectStart={onReconnectStart}
      onReconnect={onReconnect}
      onReconnectEnd={onReconnectEnd}
      isValidConnection={isValidHere as never}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onDragOver={onDragOver}
      onDrop={onDrop}
      selectionOnDrag={isMobile ? false : (panMode === "pan-first" ? shiftHeld : !spaceHeld)}
      selectionMode={selectionMode}
      panOnDrag={isMobile ? [0] : (panMode === "pan-first" ? (shiftHeld ? [1] : [0, 1]) : (spaceHeld ? [0, 1] : [1]))}
      fitView
      fitViewOptions={firstFit}
      // Heading for another pane is not reaching for more of this canvas.
      autoPanOnConnect={!split}
      minZoom={minZoom}
      elevateNodesOnSelect={false}
      elevateEdgesOnSelect={false}
      deleteKeyCode={null}
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      proOptions={PRO_OPTIONS}
      panOnScroll={false}
      zoomOnScroll={false}
      zoomOnDoubleClick={false}
      connectionMode={ConnectionMode.Loose}
      connectOnClick
      edgesReconnectable
      reconnectRadius={12}
      // Same number the ghost preview snaps at — see connectSnap.ts (#366).
      connectionRadius={CONNECT_SNAP_RADIUS}
      defaultEdgeOptions={defaultEdgeOptions}
      connectionLineType={ConnectionLineType.SmoothStep}
      connectionLineStyle={CONNECTION_LINE_STYLE}
      snapToGrid
      snapGrid={SNAP_GRID}
      nodeExtent={undefined}
      onEdgeContextMenu={onEdgeContextMenu}
    >
      <ResizeSnapGuides dragGuides={snapGuides} />
      {printView && !roomId && <PageBoundaryOverlay />}
      {showPortAddresses && <PortAddressLayer lead={lead} shown={view?.nodeIds} />}
      {view && <LeavingCableTags cables={view.leaving} />}
      {connectPreview && <ConnectPreviewLine preview={connectPreview} />}
      {debugEdges && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 z-50 flex gap-2">
          <button
            className="bg-blue-600 text-white text-xs px-3 py-1.5 rounded shadow-lg hover:bg-blue-700 font-mono"
            onClick={(e) => {
              const btn = e.currentTarget;
              const report = (window as unknown as Record<string, unknown>).__routingReport;
              if (report) {
                navigator.clipboard.writeText(JSON.stringify(report, null, 2)).then(() => {
                  btn.textContent = "✓ Copied!";
                  setTimeout(() => { btn.textContent = "📋 Copy Routing Report"; }, 1500);
                });
              } else {
                btn.textContent = "⚠ No report yet";
                setTimeout(() => { btn.textContent = "📋 Copy Routing Report"; }, 1500);
              }
            }}
          >
            📋 Copy Routing Report
          </button>
        </div>
      )}
      {!printView && <CanvasOriginOverlay />}
      <Background variant={BackgroundVariant.Dots} gap={GRID_SIZE} size={1} color={isDark ? "#374151" : "#d4d4d4"} />
      <Controls position="bottom-right" onFitView={roomId ? () => void rfInstance.fitView(fitTargets()) : undefined} />
      {focused && <AutoRouteChip />}
      {focused && <AutoRouteConfirmDialog />}
      {showMinimap && !roomId && (
        <>
          <MiniMap
            position="bottom-left"
            pannable
            zoomable
            style={{ width: 200, height: 150 }}
            nodeColor={(node) => node.type === "image" ? "transparent" : node.type === "room" ? (isDark ? "#334155" : "#e5e7eb") : "#3b82f6"}
          />
          {/* ✕ to dismiss the minimap; restore via View ▸ Minimap. Sits at the
              minimap's top-right corner (both anchored bottom-left, 15px margin;
              the 200×150 box puts its top-right at +182/-132 from that origin). (#210) */}
          <Panel position="bottom-left">
            <button
              onClick={() => setShowMinimap(false)}
              title="Hide minimap (restore via View ▸ Minimap)"
              aria-label="Hide minimap"
              style={{
                transform: "translate(182px, -132px)",
                width: 18,
                height: 18,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 0,
                borderRadius: 4,
                border: "1px solid var(--color-border)",
                background: "var(--color-surface)",
                color: "var(--color-text)",
                fontSize: 12,
                lineHeight: 1,
                cursor: "pointer",
              }}
            >
              ✕
            </button>
          </Panel>
        </>
      )}
      <RoutingDebugOverlay />
    </ReactFlow>
    {focused && <RoutingTuningPanel />}
    {focused && <SelectionFilterBar />}
    {quickAddPos && (
      <QuickAddDevice
        position={quickAddPos}
        onClose={() => setQuickAddPos(null)}
        onOpenDeviceCreator={() => { deviceCreatorPosRef.current = quickAddPos ?? undefined; setShowDeviceCreator(true); }}
      />
    )}
    {showDeviceCreator && deviceCreatorPosRef.current && <DeviceCreatorPicker position={deviceCreatorPosRef.current} onClose={() => { setShowDeviceCreator(false); deviceCreatorPosRef.current = undefined; }} />}
    </>
  );
}

function PrintTitleBlock() {
  const titleBlock = useSchematicStore((s) => s.titleBlock);
  const today = new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const showLine = [titleBlock.company, titleBlock.showName, titleBlock.venue].filter(Boolean).join(" — ");

  return (
    <div className="print-title-block hidden justify-between items-end px-4 py-2 border-b-[3px] border-double border-gray-800">
      <div>
        <div className="text-lg font-bold text-gray-900">{titleBlock.drawingTitle || titleBlock.showName || "Untitled"}</div>
        {showLine && <div className="text-xs text-gray-500">{showLine}</div>}
      </div>
      <div className="text-[10px] text-gray-400 text-right leading-relaxed">
        <div>{titleBlock.designer && `Designer: ${titleBlock.designer}`}</div>
        <div>{titleBlock.date || today}</div>
        <div>EasySchematic</div>
      </div>
    </div>
  );
}

function DemoBanner() {
  const isDemo = useSchematicStore((s) => s.isDemo);
  const [dismissed, setDismissed] = useState(
    () => localStorage.getItem("easyschematic-demo-dismissed") === "1",
  );

  if (!isDemo || dismissed) return null;

  return (
    <div className="bg-slate-700 text-slate-200 text-sm px-4 py-2 flex items-center justify-between gap-4" data-print-hide>
      <span>
        You&apos;re viewing a demo schematic. Start fresh with{" "}
        <strong>File &gt; New</strong>, or explore to see what EasySchematic can do.
      </span>
      <button
        className="text-slate-400 hover:text-white shrink-0"
        onClick={() => {
          setDismissed(true);
          localStorage.setItem("easyschematic-demo-dismissed", "1");
        }}
      >
        ✕
      </button>
    </div>
  );
}

/** Makes a pane's React Flow reachable from the menus and dialogs outside it. */
function PaneFlow({ paneId }: { paneId: string }) {
  const flow = useReactFlow();
  useLayoutEffect(() => registerFlow(paneId, flow as unknown as ReactFlowInstance), [paneId, flow]);
  return null;
}

/** One page of the schematic, under the tabs of the pages open in this pane. */
function PagePane({ paneId, size, lead, split }: { paneId: string; size: number; lead: boolean; split: boolean }) {
  const { page, focused } = usePaneState(paneId);
  const pageType = useSchematicStore((s) => s.pages.find((p) => p.id === page)?.type);
  const roomId = roomOfPage(page);
  return (
    <ReactFlowProvider>
      <PaneFlow paneId={paneId} />
      <div
        data-pane-id={paneId}
        data-pane-focused={focused || undefined}
        className="flex flex-col min-w-0 overflow-hidden"
        style={{
          flex: `${size} 1 0`,
          // Which pane the menus and the keyboard act on. Only worth saying when there is a choice.
          boxShadow: split && focused ? "inset 0 2px 0 #3b82f6" : undefined,
        }}
        onPointerDownCapture={() => focusPane(paneId)}
        // A page dragged from the pages column or from another pane's tabs. Taken on the way
        // down, before the canvas sees it as a device being dropped.
        onDragOverCapture={(e) => {
          if (!e.dataTransfer.types.includes(PAGE_DRAG_TYPE)) return;
          e.preventDefault();
          e.stopPropagation();
        }}
        onDropCapture={(e) => {
          const data = e.dataTransfer.getData(PAGE_DRAG_TYPE);
          if (!data) return;
          e.preventDefault();
          e.stopPropagation();
          dropPage(paneId, data);
        }}
        onFocusCapture={() => focusPane(paneId)}
      >
        <PageTabs paneId={paneId} />
        {roomId && <RoomPath paneId={paneId} roomId={roomId} />}
        {isCanvasPage(page) ? (
          <div className="flex-1 min-h-0 relative">
            <SchematicCanvas paneId={paneId} roomId={roomId} lead={lead} focused={focused} />
          </div>
        ) : pageType === "print-sheet" ? (
          <PrintSheetPage pageId={page} />
        ) : pageType === "patch-panel" ? (
          <PatchPanelPage pageId={page} />
        ) : (
          <RackPage pageId={page} />
        )}
      </div>
    </ReactFlowProvider>
  );
}

/** The open panes side by side, with the canvas panels around them while any shows a canvas. */
function Workspace() {
  const panes = usePanes((s) => s.panes);
  const focusedId = usePanes((s) => s.focusedId);
  // The first pane that shows a canvas routes for all of them.
  const leadId = useSchematicStore((s) =>
    panes.find((p) => isCanvasPage(existingPage(p.id === focusedId ? s.activePage : p.page, s.pages, s.nodes)))?.id,
  );
  const split = panes.length > 1;
  return (
    <div className="flex flex-1 overflow-hidden">
      <div data-print-hide data-mobile-hide>
        <PagesPanel />
      </div>
      {leadId && (
        <div data-print-hide data-mobile-hide>
          <DeviceLibrary />
        </div>
      )}
      <div className="flex flex-1 min-w-0">
        {panes.map((pane, i) => (
          <Fragment key={pane.id}>
            <PagePane paneId={pane.id} size={pane.size} lead={pane.id === leadId} split={split} />
            {i < panes.length - 1 && <PaneDivider paneId={pane.id} />}
          </Fragment>
        ))}
      </div>
      {leadId && (
        <div data-print-hide className="hidden md:flex">
          <SignalFlowDriver />
          <ViewOptionsPanel />
          <ShowInfoPanel />
          <SignalColorPanel />
        </div>
      )}
    </div>
  );
}

export default function App() {
  const printView = useSchematicStore((s) => s.printView);
  const activePage = useSchematicStore((s) => s.activePage);
  const isSchematicActive = activePage === SCHEMATIC_PAGE;
  const undo = useSchematicStore((s) => s.undo);
  const redo = useSchematicStore((s) => s.redo);

  // Before the load below, which brings the first pages.
  useEffect(() => followPages(), []);

  // Load saved state once, here rather than in a canvas: opening a second one must not put
  // the autosave back over the open schematic. Ref-guarded because StrictMode double-invokes
  // mount effects in dev, which loaded twice — harmless while the load succeeded, but once
  // a failed load surfaced a toast (#240) it showed the error twice, stacked.
  const didHydrateRef = useRef(false);
  const loadFromLocalStorage = useSchematicStore((s) => s.loadFromLocalStorage);
  useEffect(() => {
    if (didHydrateRef.current) return;
    didHydrateRef.current = true;
    loadFromLocalStorage();
  }, [loadFromLocalStorage]);

  // Online/offline detection + cloud cache sync
  useEffect(() => {
    const store = useSchematicStore.getState();
    const goOnline = () => {
      store.setIsOnline(true);
      refreshCloudCache();
    };
    const goOffline = () => store.setIsOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);

    // Refresh cache on tab focus (if online and logged in)
    const onFocus = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        checkSession().then((u) => { if (u) refreshCloudCache(); });
      }
    };
    document.addEventListener("visibilitychange", onFocus);

    // Poll navigator.onLine every 3s as a fallback — browser events
    // don't always fire reliably (especially with DevTools offline toggle)
    const interval = setInterval(() => {
      const current = navigator.onLine;
      if (current !== useSchematicStore.getState().isOnline) {
        useSchematicStore.getState().setIsOnline(current);
        if (current) refreshCloudCache();
      }
    }, 3000);

    // Populate cache on mount if logged in
    checkSession().then((u) => { if (u) refreshCloudCache(); });

    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      document.removeEventListener("visibilitychange", onFocus);
      clearInterval(interval);
    };
  }, []);

  // MCP bridge (Beta): connect to the local MCP server when the user enables it.
  useMcpBridge();

  // Keep the browser tab title in sync with the current schematic name, so it
  // reflects the active file (incl. after Save As / Open / rename). (#174)
  const schematicName = useSchematicStore((s) => s.schematicName);
  useEffect(() => {
    document.title = schematicName
      ? `${schematicName} — EasySchematic`
      : "EasySchematic — AV Signal Flow Diagram Tool";
  }, [schematicName]);

  // Handle /s/{token} URLs for shared schematics
  useEffect(() => {
    const match = window.location.pathname.match(/^\/s\/([a-f0-9-]+)$/);
    if (match) {
      loadSharedSchematic(match[1]).then((data) => {
        useSchematicStore.getState().importFromJSON(data as SchematicFile);
        window.history.replaceState(null, "", "/");
      }).catch(() => {
        // Invalid or expired share link — just load normally
        window.history.replaceState(null, "", "/");
      });
    }
  }, []);

  // Seed the test fixture from ?fixture=test (#307), so a test pass can start
  // from a known scene on a deployed build as well as in dev.
  useEffect(() => {
    loadTestSchematicFromUrl();
  }, []);

  // Global keyboard shortcuts that should work on every page (schematic, rack, print sheet).
  // Page-specific shortcuts (Delete, Copy/Paste, Ctrl+A) live in their respective renderers.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement).isContentEditable) return;

      // Normalize letter keys so shortcuts still fire with Caps Lock on (#179).
      const k = normalizeShortcutKey(e.key);
      // While the port-edit conflict dialog is open, undo/redo would swap the state
      // out from under the staged conflicts — resolve or close the dialog first (#306).
      // Same while the device editor is open: it has its own undo for its form, and the
      // canvas history behind it (down to the just-placed device itself) is off limits (#412).
      if ((e.ctrlKey || e.metaKey) && (k === "z" || k === "y") &&
          (useSchematicStore.getState().pendingPortEditConflicts || isDeviceEditorOpen(useSchematicStore.getState()))) {
        e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === "z") {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && k === "z") {
        e.preventDefault();
        undo();
      } else if ((e.ctrlKey || e.metaKey) && k === "y") {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && k === "b") {
        e.preventDefault();
        useSchematicStore.getState().toggleDebugEdges();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === "s") {
        e.preventDefault();
        // A held key repeats, and each repeat would download another copy where the
        // browser blocks the save window (#492).
        if (!e.repeat) window.dispatchEvent(new CustomEvent("easyschematic:save-as"));
      } else if ((e.ctrlKey || e.metaKey) && k === "s") {
        e.preventDefault();
        if (!e.repeat) window.dispatchEvent(new CustomEvent("easyschematic:save"));
      } else if ((e.ctrlKey || e.metaKey) && k === "o") {
        e.preventDefault();
        if (!e.repeat) window.dispatchEvent(new CustomEvent("easyschematic:open"));
      } else if (e.key === "F9") {
        e.preventDefault();
        const s = useSchematicStore.getState();
        s.setPrintView(!s.printView);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [undo, redo]);

  return (
    <div className="flex flex-col h-full">
      <CableIdSync />
      <div data-print-hide>
        <MenuBar />
      </div>
      <UpdatePill />
      <BetaBanner />
      <DemoBanner />
      <PendingSubmissionBanner />
      {printView && isSchematicActive && <PrintViewBar />}
      {isSchematicActive && <PrintTitleBlock />}
      <Workspace />
      <DeviceEditor />
      <RoomEditor />
      <AnnotationEditor />
      <EdgeContextMenu />
      <RoomContextMenu />
      <DeviceContextMenu />
      <StubLabelContextMenu />
      <TextStubContextMenu />
      <NoteContextMenu />
      <ImageContextMenu />
      <PdfPageDialog />
      <PortContextMenu />
      <IncompatibleConnectionDialog />
      <SelfConnectionDialog />
      <UpdatePlacedDialog />
      <PortEditConflictDialog />
      <DeviceSwapDialog />
      <MobileGate />
      <ToastContainer />
      <CustomTypeDialogHost />
    </div>
  );
}
