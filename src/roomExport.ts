/**
 * "Export Room as PDF" (#498): works out which parts of the drawing belong to a room and
 * the one page that frames them, then hands both to the ordinary PDF export.
 */
import type { ReactFlowInstance } from "@xyflow/react";
import { collectColorKeyEntries } from "./colorKeyLayout";
import { captureBounds, unionRects, type FlowRect } from "./exportUtils";
import { segmentsCross, type RoutedEdge } from "./edgeRouter";
import { waypointsToSvgPathWithHops } from "./pathfinding";
import { colorKeyGeometryIn, exportPdf } from "./pdfExport";
import { getPaperSize, PAGE_MARGIN_IN, printTitleBlockHeightIn, type Orientation, type PaperSize } from "./printConfig";
import type { PageRect } from "./printPageGrid";
import { getAbsolutePosition, useSchematicStore } from "./store";
import type { ConnectionEdge, DeviceData, RoomData, SchematicNode, TextStubData } from "./types";

const DPI = 96;
/** Space left around the room, on paper, so cables leaving it are seen to leave. */
const ROOM_PAD_IN = 0.4;
/** Same limit as the print view's scale: a tiny room on a big sheet stays readable, not huge. */
const MAX_SCALE = 2;

export interface RoomContents {
  /** The room, everything drawn in it at any depth, and the tags attached to its devices. */
  nodeIds: Set<string>;
  /** Every connection with at least one end in the room. */
  edgeIds: Set<string>;
}

function isDrawn(n: SchematicNode, hiddenAdapterIds: ReadonlySet<string>): boolean {
  if (n.type === "waypoint" || n.type === "bundle-junction" || hiddenAdapterIds.has(n.id)) return false;
  return !(n.type === "device" && (n.data as DeviceData).offCanvas);
}

function sizeOf(n: SchematicNode): { width: number; height: number } {
  const isRoom = n.type === "room";
  return {
    width: n.measured?.width ?? (n.style?.width as number) ?? n.width ?? (isRoom ? 400 : 144),
    height: n.measured?.height ?? (n.style?.height as number) ?? n.height ?? (isRoom ? 300 : 48),
  };
}

/**
 * What a person sees in the room. Membership (parentId) alone misses things: a room dropped
 * inside another, a shape from the Insert menu and a dropped note have no parent until they
 * are next dragged. So whatever has its centre in the room counts too, by the same rule that
 * assigns membership, and so on for the rooms inside it.
 */
export function collectRoomContents(
  roomId: string,
  nodes: readonly SchematicNode[],
  edges: readonly ConnectionEdge[],
  hiddenAdapterIds: ReadonlySet<string>,
): RoomContents {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const room = byId.get(roomId);
  if (!room) return { nodeIds: new Set(), edgeIds: new Set() };

  const boxes = new Map(nodes.map((n) => [n.id, { ...getAbsolutePosition(n.id, byId), ...sizeOf(n) }]));
  const area = (id: string) => boxes.get(id)!.width * boxes.get(id)!.height;
  const surrounding = new Set<string>();
  for (let up = room.parentId; up && !surrounding.has(up); up = byId.get(up)?.parentId) surrounding.add(up);
  // A room or shape as big as this one is around it or beside it, wherever its centre falls.
  const canSitInside = (n: SchematicNode) =>
    (n.type !== "room" && n.type !== "annotation") || area(n.id) < area(roomId);
  const centreIn = (id: string, containerId: string) => {
    const c = boxes.get(containerId)!;
    const x = boxes.get(id)!.x + boxes.get(id)!.width / 2;
    const y = boxes.get(id)!.y + boxes.get(id)!.height / 2;
    return x >= c.x && x <= c.x + c.width && y >= c.y && y <= c.y + c.height;
  };

  const nodeIds = new Set([roomId]);
  // Rooms found along the way join the end of the set, so this visits them as well.
  for (const containerId of nodeIds) {
    const isRoom = byId.get(containerId)!.type === "room";
    for (const n of nodes) {
      if (nodeIds.has(n.id) || surrounding.has(n.id) || !isDrawn(n, hiddenAdapterIds)) continue;
      if (n.parentId === containerId || (isRoom && canSitInside(n) && centreIn(n.id, containerId))) nodeIds.add(n.id);
    }
  }

  // A run through a hidden adapter is drawn whole on the leg going in, so the room needs
  // both legs when a device at either end of the run is in it.
  const ends = new Set(nodeIds);
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of edges) {
      for (const [near, far] of [[e.source, e.target], [e.target, e.source]]) {
        if (ends.has(near) && hiddenAdapterIds.has(far) && !ends.has(far)) {
          ends.add(far);
          grew = true;
        }
      }
    }
  }

  const edgeIds = new Set<string>();
  for (const e of edges) {
    if (!ends.has(e.source) && !ends.has(e.target)) continue;
    edgeIds.add(e.id);
    for (const id of [e.source, e.target]) {
      if (byId.get(id)?.type === "stub-label") nodeIds.add(id);
    }
  }
  for (const n of nodes) {
    if (n.type === "text-stub" && nodeIds.has((n.data as TextStubData).anchorNodeId)) nodeIds.add(n.id);
  }
  return { nodeIds, edgeIds };
}

/** Whether a cable's whole run is in the room, looking past hidden adapters to its real ends. */
export function runStaysInside(
  edge: ConnectionEdge,
  nodeIds: ReadonlySet<string>,
  edges: readonly ConnectionEdge[],
  hiddenAdapterIds: ReadonlySet<string>,
): boolean {
  const run = new Set([edge]);
  for (const leg of run) {
    for (const id of [leg.source, leg.target]) {
      if (hiddenAdapterIds.has(id)) {
        for (const e of edges) if (e.source === id || e.target === id) run.add(e);
      } else if (!nodeIds.has(id)) return false;
    }
  }
  return true;
}

/** Paths for the cables whose line jumps cross a cable that is left out: a gap there would
 *  read as a break in the cable. Jumps over cables that are shown stay. */
export function redrawJumps(
  routes: Readonly<Record<string, RoutedEdge>>,
  edgeIds: ReadonlySet<string>,
): Map<string, string> {
  const shown = [...edgeIds].flatMap((id) => (routes[id] ? [{ id, route: routes[id] }] : []));
  const paths = new Map<string, string>();
  for (const { id, route } of shown) {
    if (!route.svgPathWithHops) continue;
    const arcs: { x: number; y: number }[] = [];
    const gaps: { x: number; y: number }[] = [];
    for (const other of shown) {
      if (other.id === id) continue;
      for (const seg of route.segments) {
        for (const cross of other.route.segments) {
          if (!segmentsCross(seg, cross)) continue;
          if (seg.axis === "h") arcs.push({ x: cross.x1, y: seg.y1 });
          else gaps.push({ x: seg.x1, y: cross.y1 });
        }
      }
    }
    paths.set(id, arcs.length + gaps.length > 0
      ? waypointsToSvgPathWithHops(route.waypoints, arcs, gaps)
      : route.svgPath);
  }
  return paths;
}

export interface RoomPageOptions {
  paperSize: PaperSize;
  orientation: Orientation;
  /** 0 when the title block is hidden. */
  titleBlockHeightIn: number;
  /** The signal key's size and corner when it is on, so it doesn't land on the room. */
  colorKey?: { width: number; height: number; corner: "top-left" | "top-right" | "bottom-left" | "bottom-right" } | null;
}

/** The single page, and its scale, that fits `bounds` as large as it goes up to MAX_SCALE,
 *  centred on the sheet as far as the title block and signal key allow. Null when the paper
 *  has no room left for a drawing. */
export function fitRoomPage(bounds: FlowRect, options: RoomPageOptions): { page: PageRect; scale: number } | null {
  const { paperSize, orientation, titleBlockHeightIn, colorKey } = options;
  const long = Math.max(paperSize.widthIn, paperSize.heightIn);
  const short = Math.min(paperSize.widthIn, paperSize.heightIn);
  const pageW = orientation === "landscape" ? long : short;
  const pageH = orientation === "landscape" ? short : long;

  // Inches from the top-left of the drawing border.
  const drawW = pageW - 2 * PAGE_MARGIN_IN;
  const drawH = pageH - 2 * PAGE_MARGIN_IN;
  const whole = { left: 0, top: 0, right: drawW, bottom: drawH - titleBlockHeightIn };
  let areas = [whole];
  if (colorKey) {
    // Keep clear of the key by staying beside it or by staying above/below it.
    areas = [
      colorKey.corner.endsWith("left") ? { ...whole, left: colorKey.width } : { ...whole, right: drawW - colorKey.width },
      colorKey.corner.startsWith("top")
        ? { ...whole, top: colorKey.height }
        : { ...whole, bottom: Math.min(whole.bottom, drawH - colorKey.height) },
    ];
  }

  let best: { scale: number; centerX: number; centerY: number } | null = null;
  for (const a of areas) {
    const w = a.right - a.left;
    const h = a.bottom - a.top;
    const pad = Math.min(ROOM_PAD_IN, w * 0.05, h * 0.05);
    const scale = Math.min(MAX_SCALE, Math.min((w - 2 * pad) / bounds.width, (h - 2 * pad) / bounds.height) * DPI);
    if (scale > 0 && (!best || scale > best.scale)) {
      const halfW = (bounds.width * scale) / DPI / 2 + pad;
      const halfH = (bounds.height * scale) / DPI / 2 + pad;
      best = {
        scale,
        centerX: Math.max(a.left + halfW, Math.min(a.right - halfW, drawW / 2)),
        centerY: Math.max(a.top + halfH, Math.min(a.bottom - halfH, drawH / 2)),
      };
    }
  }
  if (!best) return null;

  const { scale } = best;
  const px = (inches: number) => (inches * DPI) / scale;
  const contentX = bounds.x + bounds.width / 2 - px(best.centerX);
  const contentY = bounds.y + bounds.height / 2 - px(best.centerY);
  return {
    scale,
    page: {
      index: 0, col: 0, row: 0,
      x: contentX - px(PAGE_MARGIN_IN),
      y: contentY - px(PAGE_MARGIN_IN),
      widthPx: px(pageW),
      heightPx: px(pageH),
      contentX,
      contentY,
      contentW: px(drawW),
      contentH: px(drawH - titleBlockHeightIn),
    },
  };
}

export async function exportRoomPdf(rfInstance: ReactFlowInstance, roomId: string): Promise<void> {
  const state = useSchematicStore.getState();
  const room = state.nodes.find((n) => n.id === roomId);
  if (!room) return;
  const { nodeIds, edgeIds } = collectRoomContents(roomId, state.nodes, state.edges, state.hiddenAdapterNodeIds);
  // Hidden signals aren't drawn, so they have no place in the signal key either.
  const hiddenSignals = new Set(state.hiddenSignalTypes.split(","));
  for (const e of state.edges) if (hiddenSignals.has(e.data?.signalType ?? "none")) edgeIds.delete(e.id);

  // Cables that stay in the room can still loop outside its border; keep those whole too.
  const runs: FlowRect[] = [];
  for (const e of state.edges) {
    if (!edgeIds.has(e.id) || !runStaysInside(e, nodeIds, state.edges, state.hiddenAdapterNodeIds)) continue;
    for (const p of state.routedEdges[e.id]?.waypoints ?? []) runs.push({ ...p, width: 0, height: 0 });
  }
  const bounds = unionRects(captureBounds(rfInstance, rfInstance.getNodes().filter((n) => nodeIds.has(n.id))), runs);

  const paperSize = getPaperSize(state.printPaperId, state.printCustomWidthIn, state.printCustomHeightIn);
  const keyEntries = state.colorKeyEnabled
    ? collectColorKeyEntries(state.edges.filter((e) => edgeIds.has(e.id)), state.signalColors, state.signalLineStyles, state.colorKeyOverrides)
    : [];
  const fit = fitRoomPage(bounds, {
    paperSize,
    orientation: state.printOrientation,
    titleBlockHeightIn: printTitleBlockHeightIn(state.titleBlockLayout, state.printTitleBlockEnabled),
    colorKey: keyEntries.length > 0
      ? { ...colorKeyGeometryIn(keyEntries, state.colorKeyColumns), corner: state.colorKeyCorner }
      : null,
  });
  if (!fit) {
    state.addToast("The paper size is too small to fit this room.", "error");
    return;
  }

  await exportPdf(
    rfInstance, paperSize, state.printOrientation, fit.scale, state.titleBlock, state.titleBlockLayout,
    {
      page: fit.page,
      nodeIds,
      edgeIds,
      paths: state.showLineJumps ? redrawJumps(state.routedEdges, edgeIds) : new Map(),
      name: (room.data as RoomData).label,
    },
  );
}
