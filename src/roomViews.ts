// Room tabs: a room shown on a page of its own.
//
// A room tab is a VIEW of the one schematic, not a second drawing. Every device keeps its
// place and every cable stays a single connection in the file, so reports, routing and the
// Schematic page never have to know a tab exists. The tab only decides what is drawn: the
// room and what is in it, with a tag where a cable leaves for a device outside.
//
// Free of React and the store so the rules can be tested on their own.

import { hopHiddenAdapters } from "./adapterVisibility";
import { resolvePortLabel } from "./packList";
import { nodeRect } from "./snapUtils";
import { buildStubLabelText, type StubLabelParts } from "./stubLabelText";
import type { ConnectionEdge, RoomData, SchematicNode, SchematicPage } from "./types";

export const SCHEMATIC_PAGE = "schematic";
const ROOM_PAGE_PREFIX = "room:";

/** The page id of a room's tab. Rack, print and patch bay pages carry ids of their own. */
export function roomPageId(roomId: string): string {
  return ROOM_PAGE_PREFIX + roomId;
}

/** The room a page shows, or null for every other kind of page. */
export function roomOfPage(page: string): string | null {
  return page.startsWith(ROOM_PAGE_PREFIX) ? page.slice(ROOM_PAGE_PREFIX.length) : null;
}

/** Does this page show the schematic canvas, whole or one room of it? */
export function isCanvasPage(page: string): boolean {
  return page === SCHEMATIC_PAGE || roomOfPage(page) !== null;
}

/** `page` if it still exists, else the schematic: a room can be deleted, or a page undone,
 *  while a tab is showing it. */
export function existingPage(
  page: string,
  pages: readonly SchematicPage[],
  nodes: readonly SchematicNode[],
): string {
  const roomId = roomOfPage(page);
  const exists = roomId !== null
    ? nodes.some((n) => n.id === roomId && n.type === "room")
    : pages.some((p) => p.id === page);
  return exists ? page : SCHEMATIC_PAGE;
}

/** A room with the rooms inside it. */
export interface RoomBranch {
  id: string;
  label: string;
  /** Devices inside, those of nested rooms included. */
  devices: number;
  rooms: RoomBranch[];
}

const labelOf = (n: SchematicNode) => (n.data as RoomData).label ?? "";

/** The rooms as they nest, by name: their order in the file is only the order of drawing. */
export function roomTree(nodes: readonly SchematicNode[]): RoomBranch[] {
  const branches = new Map<string, RoomBranch>();
  for (const n of nodes) if (n.type === "room") branches.set(n.id, { id: n.id, label: labelOf(n), devices: 0, rooms: [] });
  const parentOf = new Map(nodes.map((n) => [n.id, n.parentId]));
  const top: RoomBranch[] = [];
  for (const [id, branch] of branches) {
    const parent = branches.get(parentOf.get(id) ?? "");
    (parent ? parent.rooms : top).push(branch);
  }
  for (const n of nodes) {
    if (n.type !== "device") continue;
    for (let id = n.parentId; id; id = parentOf.get(id)) {
      const branch = branches.get(id);
      if (branch) branch.devices++;
    }
  }
  const byName = (a: RoomBranch, b: RoomBranch) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" });
  for (const branch of branches.values()) branch.rooms.sort(byName);
  return top.sort(byName);
}

/** The rooms whose name contains the text, with the rooms they sit in; a match keeps all it holds. */
export function filterRoomTree(tree: RoomBranch[], text: string): RoomBranch[] {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return tree;
  return tree.flatMap((branch) => {
    if (branch.label.toLowerCase().includes(wanted)) return [branch];
    const rooms = filterRoomTree(branch.rooms, text);
    return rooms.length > 0 ? [{ ...branch, rooms }] : [];
  });
}

/** From the outermost room down to this one. Empty when the room doesn't exist. */
export function roomPath(roomId: string, nodes: readonly SchematicNode[]): { id: string; label: string }[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const path: { id: string; label: string }[] = [];
  for (let n = byId.get(roomId); n?.type === "room"; n = n.parentId ? byId.get(n.parentId) : undefined) {
    path.unshift({ id: n.id, label: labelOf(n) });
  }
  return path;
}

/** One end of a cable that leaves the room: the port inside, and what is at the other end. */
export interface LeavingCable {
  edgeId: string;
  /** Device and port inside the room. */
  nodeId: string;
  handleId: string | null;
  /** Device and port the cable runs to, read past hidden adapters. */
  farNodeId: string;
  farHandleId: string | null;
}

export interface RoomView {
  nodeIds: ReadonlySet<string>;
  /** Connections drawn in full: both ends are in the room. */
  edgeIds: ReadonlySet<string>;
  leaving: LeavingCable[];
}

/** What a room's tab shows. Null when the room doesn't exist. */
export function roomView(
  roomId: string,
  nodes: readonly SchematicNode[],
  edges: readonly ConnectionEdge[],
  hiddenAdapterIds: ReadonlySet<string>,
): RoomView | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  if (byId.get(roomId)?.type !== "room") return null;

  const within = (node: SchematicNode | undefined): boolean => {
    for (let n = node; n; n = n.parentId ? byId.get(n.parentId) : undefined) {
      if (n.id === roomId) return true;
    }
    return false;
  };
  const nodeIds = new Set<string>();
  for (const n of nodes) {
    // These follow a cable or a device rather than a room; they are settled below.
    if (n.type === "waypoint" || n.type === "bundle-junction" || n.type === "stub-label" || n.type === "text-stub") continue;
    if (!hiddenAdapterIds.has(n.id) && within(n)) nodeIds.add(n.id);
  }

  const legsOf = new Map<string, ConnectionEdge[]>();
  for (const e of edges) {
    for (const id of new Set([e.source, e.target])) {
      if (!hiddenAdapterIds.has(id) && byId.get(id)?.type !== "stub-label") continue;
      legsOf.set(id, [...(legsOf.get(id) ?? []), e]);
    }
  }
  const across = (e: ConnectionEdge, id: string) => (e.source === id ? e.target : e.source);
  for (const n of nodes) {
    if (n.type === "text-stub") {
      if (nodeIds.has(n.data.anchorNodeId)) nodeIds.add(n.id);
    } else if (n.type === "stub-label") {
      // A tag goes with the device it is plugged into, wherever it was dragged.
      if (legsOf.get(n.id)?.some((e) => nodeIds.has(across(e, n.id)))) nodeIds.add(n.id);
    } else if (hiddenAdapterIds.has(n.id)) {
      // Drawn as part of its cable, so it is here only when the whole cable is.
      const legs = legsOf.get(n.id) ?? [];
      if (legs.length > 0 && legs.every((e) => nodeIds.has(across(e, n.id)))) nodeIds.add(n.id);
    }
  }

  const edgeIds = new Set<string>();
  const bundleIds = new Set<string>();
  const leaving: LeavingCable[] = [];
  for (const e of edges) {
    const source = nodeIds.has(e.source);
    const target = nodeIds.has(e.target);
    if (source && target) {
      edgeIds.add(e.id);
      if (e.data?.bundleId) bundleIds.add(e.data.bundleId);
    } else if (source !== target) {
      const near = { nodeId: source ? e.source : e.target, handleId: (source ? e.sourceHandle : e.targetHandle) ?? null };
      const far = hopHiddenAdapters(
        { nodeId: source ? e.target : e.source, handleId: (source ? e.targetHandle : e.sourceHandle) ?? null },
        e.id, nodes, edges, hiddenAdapterIds,
      );
      leaving.push({ edgeId: e.id, ...near, farNodeId: far.nodeId, farHandleId: far.handleId });
    }
  }
  for (const n of nodes) {
    if (n.type === "waypoint") {
      // A handle on a bundle's shared trunk carries the bundle's id instead of a cable's.
      const { edgeId, bundleId } = n.data as { edgeId: string; bundleId?: string };
      if (edgeIds.has(edgeId) || (bundleId && bundleIds.has(bundleId))) nodeIds.add(n.id);
    }
    if (n.type === "bundle-junction" && bundleIds.has(n.data.bundleId)) nodeIds.add(n.id);
  }
  return { nodeIds, edgeIds, leaving };
}

export interface LeavingLabelOptions {
  showArrow: boolean;
  showPort: boolean;
  /** Applies the auto-case preference to names (the port label already carries it). */
  displayLabel?: (text: string) => string;
}

/** What the tag of a leaving cable says, worded like a stub tag. The room is always named:
 *  being somewhere else is the reason the tag is there. */
export function leavingCableLabel(
  cable: LeavingCable,
  toTheRight: boolean,
  nodesById: ReadonlyMap<string, SchematicNode>,
  { showArrow, showPort, displayLabel = (t) => t }: LeavingLabelOptions,
): string {
  const far = nodesById.get(cable.farNodeId);
  const room = far?.parentId ? nodesById.get(far.parentId) : undefined;
  const nameOf = (n: SchematicNode | undefined) => displayLabel(((n?.data as { label?: string } | undefined)?.label) ?? "");
  const parts: StubLabelParts = {
    arrow: toTheRight ? "→" : "←",
    farLabel: nameOf(far),
    farPort: far ? resolvePortLabel(far, cable.farHandleId) : "",
    farRoom: nameOf(room),
    myPage: "",
    farPage: "",
    cableId: "",
  };
  return buildStubLabelText(parts, { showArrow, showPort, showRoom: true, pageMode: "never" });
}

/** Added to what a room tab leaves out; index.css hides it. */
export const OUTSIDE_VIEW_CLASS = "outside-room-view";

// None of these depend on which room is shown, so two panes on two rooms share them.
const shownFrames = new WeakMap<SchematicNode, SchematicNode>();
const outsideNodes = new WeakMap<SchematicNode, SchematicNode>();
const outsideEdges = new WeakMap<ConnectionEdge, ConnectionEdge>();

function once<T extends object>(cache: WeakMap<T, T>, item: T, make: () => T): T {
  let made = cache.get(item);
  if (!made) cache.set(item, (made = make()));
  return made;
}

/**
 * The nodes a room tab hands to React Flow. Nothing is taken out: React Flow has to go on
 * measuring every device, because routing reads port positions from the canvas and must give
 * the same cables whichever tab is open. What is outside is hidden and can't be touched.
 * Each node keeps one identity between renders, or React Flow redraws them all (#437).
 */
export function nodesForRoomView(nodes: SchematicNode[], roomId: string, view: RoomView): SchematicNode[] {
  return nodes.map((n) => {
    // Moving the frame would move the room on the Schematic page, unseen.
    if (n.id === roomId) return once(shownFrames, n, () => ({ ...n, draggable: false }));
    if (view.nodeIds.has(n.id)) return n;
    return once(outsideNodes, n, () => ({
      ...n,
      className: [n.className, OUTSIDE_VIEW_CLASS].filter(Boolean).join(" "),
      selectable: false,
      draggable: false,
      connectable: false,
      focusable: false,
    }));
  });
}

export function edgesForRoomView(edges: ConnectionEdge[], view: RoomView): ConnectionEdge[] {
  return edges.map((e) => (view.edgeIds.has(e.id) ? e : once(outsideEdges, e, () => ({ ...e, hidden: true }))));
}

interface Box { left: number; top: number; right: number; bottom: number }

/**
 * How far a group of nodes has to move to sit inside a room's frame, on the routing grid.
 * Zero when it already does. A group larger than the room lines up with its top left corner.
 */
export function shiftIntoFrame(boxes: readonly Box[], frame: Box, grid: number): { dx: number; dy: number } {
  if (boxes.length === 0) return { dx: 0, dy: 0 };
  const axis = (from: number, to: number, min: number, max: number) => {
    let d = 0;
    if (to > max) d = Math.floor((max - to) / grid) * grid;
    if (from + d < min) d = Math.ceil((min - from) / grid) * grid;
    return d + 0; // never -0
  };
  return {
    dx: axis(Math.min(...boxes.map((b) => b.left)), Math.max(...boxes.map((b) => b.right)), frame.left, frame.right),
    dy: axis(Math.min(...boxes.map((b) => b.top)), Math.max(...boxes.map((b) => b.bottom)), frame.top, frame.bottom),
  };
}

/** A node's box at an absolute position. */
export function boxAt(node: SchematicNode, at: { x: number; y: number }): Box {
  const r = nodeRect(node);
  return { left: at.x, top: at.y, right: at.x + (r.right - r.left), bottom: at.y + (r.bottom - r.top) };
}
