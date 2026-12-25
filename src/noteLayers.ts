import type { RoutedEdge } from "./edgeRouter";
import type { ConnectionEdge, NoteData, SchematicNode } from "./types";
import { parentOffsetFromMap } from "./snapUtils";

/**
 * Layer order for notes (#495).
 *
 * Canvas items share one z-order: rooms at the bottom, then cables, then devices, shapes
 * and notes, then stub tags. A note is on one of three levels, `data.layer`:
 *   "back"   above its room, below every cable that is drawn over that room
 *   (unset)  level with devices, where notes have always been: over most cables, but under
 *            those lifted a step for their line jumps
 *   "front"  above devices, cables and stub tags
 * Pictures (#186) are at the back too: just above the room they are in, else behind every room.
 * Notes sharing the back or front level paint in schematic order, so moving one past
 * another there reorders the list.
 */
export type NoteLayerMove = "back" | "backward" | "forward" | "front";

/** Above stub tags and routing handles (both 100). */
const FRONT_Z = 101;

/** The z-index React Flow gives an item: its own, but always above the room it sits in. */
function roomZ(room: SchematicNode, nodeMap: Map<string, SchematicNode>, seen = new Set<string>()): number {
  const own = room.zIndex ?? 0;
  const parent = room.parentId && !seen.has(room.id) ? nodeMap.get(room.parentId) : undefined;
  if (!parent) return own;
  seen.add(room.id);
  const parentZ = roomZ(parent, nodeMap, seen);
  return parentZ >= own ? parentZ + 1 : own;
}

/** Below every room, so a floorplan can have rooms drawn on it. */
const BEHIND_ROOMS_Z = -2;

/** The z-index of a picture, or of a note sent back or brought forward; undefined at the default level. */
function noteZ(n: SchematicNode, nodeMap: Map<string, SchematicNode>): number | undefined {
  const isImage = n.type === "image";
  const layer = isImage ? "back" : (n.data as NoteData).layer;
  if (layer === "front") return FRONT_Z;
  if (layer !== "back") return undefined;
  const room = n.parentId ? nodeMap.get(n.parentId) : undefined;
  return room ? roomZ(room, nodeMap) : isImage ? BEHIND_ROOMS_Z : -1;
}

const layered = new WeakMap<SchematicNode, { z: number | undefined; node: SchematicNode }>();

/**
 * Nodes as the canvas should paint them: each note's and picture's level turned into a z-index. It goes
 * on `style` because React Flow lifts a node's own zIndex above its room's, which is
 * already level with the cables. Derived on render rather than stored, so it follows a
 * note dragged into another room. Everything else keeps its identity.
 */
export function withNoteLayers(nodes: SchematicNode[]): SchematicNode[] {
  let nodeMap: Map<string, SchematicNode> | undefined;
  let changed = false;
  const out = nodes.map((n) => {
    if (n.type !== "note" && n.type !== "image") return n;
    if (n.type === "image" || n.data.layer) nodeMap ??= new Map(nodes.map((m) => [m.id, m]));
    const z = nodeMap ? noteZ(n, nodeMap) : undefined;
    // React Flow can hand a painted note back to the store, so a stale z-index is dropped too.
    if (n.style?.zIndex === z) return n;
    changed = true;
    const hit = layered.get(n);
    if (hit && hit.z === z) return hit.node;
    const { zIndex: _z, ...style } = n.style ?? {};
    const node = { ...n, style: z === undefined ? style : { ...style, zIndex: z } } as SchematicNode;
    layered.set(n, { z, node });
    return node;
  });
  return changed ? out : nodes;
}

export interface NoteLayerCable {
  id: string;
  /** Paint level on its own; React Flow adds that of the devices it joins. */
  zIndex: number;
  source: string;
  target: string;
  segments: { x1: number; y1: number; x2: number; y2: number }[];
}

/** The cables on show, with their routes, for telling whether a layer step changes anything. */
export function noteLayerCables(state: {
  edges: ConnectionEdge[];
  routedEdges: Record<string, RoutedEdge>;
  hiddenSignalTypes: string;
}): NoteLayerCable[] {
  const hidden = new Set(state.hiddenSignalTypes ? state.hiddenSignalTypes.split(",") : []);
  return state.edges
    .filter((e) => state.routedEdges[e.id] && !hidden.has(e.data?.signalType ?? ""))
    .map((e) => ({
      id: e.id, zIndex: e.zIndex ?? 0, source: e.source, target: e.target,
      segments: state.routedEdges[e.id].segments,
    }));
}

type Rect = { left: number; top: number; right: number; bottom: number };

const crosses = (a: Rect, b: Rect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const levelOf = (n: SchematicNode) => {
  const layer = (n.data as NoteData).layer;
  return layer === "back" ? 0 : layer === "front" ? 2 : 1;
};

const LAYERS = ["back", undefined, "front"] as const;

function relevel(n: SchematicNode, level: number): SchematicNode {
  if (levelOf(n) === level) return n;
  const { layer: _layer, ...data } = n.data as NoteData;
  const layer = LAYERS[level];
  return { ...n, data: layer ? { ...data, layer } : data } as SchematicNode;
}

/** The z-index an item paints at. */
function paintZ(n: SchematicNode, nodeMap: Map<string, SchematicNode>): number {
  return (n.type === "note" || n.type === "image" ? noteZ(n, nodeMap) : undefined) ?? roomZ(n, nodeMap);
}

/**
 * Move notes in the layer order. Notes moved together keep their order. A single step
 * passes the next overlapping note on the same level, or goes to the next level when there
 * is none; steps that would not change what the notes cover are skipped, so each one shows.
 * Returns null when nothing would change.
 */
export function moveNoteLayers(
  nodes: SchematicNode[],
  noteIds: ReadonlySet<string>,
  move: NoteLayerMove,
  cables: NoteLayerCable[] = [],
): SchematicNode[] | null {
  const isMoving = (n: SchematicNode) => n.type === "note" && noteIds.has(n.id);
  // Bottom to top; the sort is stable, so list order decides within a level.
  const inPaintOrder = (ns: SchematicNode[]) => ns.filter(isMoving).sort((a, b) => levelOf(a) - levelOf(b));
  if (!nodes.some(isMoving)) return null;

  if (move === "front" || move === "back") {
    const level = move === "front" ? 2 : 0;
    const moved = inPaintOrder(nodes).map((n) => relevel(n, level));
    const rest = nodes.filter((n) => !isMoving(n));
    // The other back notes follow, rather than these going first: a note must stay after its room.
    const above = move === "back" ? rest.filter((n) => n.type === "note" && levelOf(n) === 0) : [];
    const next = [...rest.filter((n) => !above.includes(n)), ...moved, ...above];
    const order = (ns: SchematicNode[]) =>
      ns.filter((n) => n.type === "note" && levelOf(n) === level).map((n) => n.id).join("\n");
    return order(next) === order(nodes) ? null : next;
  }

  const positions = new Map(nodes.map((n) => [n.id, n]));
  const rects = new Map(nodes.map((n): [string, Rect] => {
    const { dx, dy } = parentOffsetFromMap(n, positions);
    const left = n.position.x + dx;
    const top = n.position.y + dy;
    const w = n.measured?.width ?? n.width ?? (n.style?.width as number | undefined) ?? 144;
    const h = n.measured?.height ?? n.height ?? (n.style?.height as number | undefined) ?? 48;
    return [n.id, { left, top, right: left + w, bottom: top + h }];
  }));
  const overlaps = (a: SchematicNode, b: SchematicNode) => crosses(rects.get(a.id)!, rects.get(b.id)!);

  const up = move === "forward";
  const step = (from: SchematicNode[]): SchematicNode[] | null => {
    let out = from;
    // Furthest along first. Those already done stay ahead of the rest, so notes moved
    // together keep their order even when only some of them have something to pass.
    const queue = inPaintOrder(from);
    if (up) queue.reverse();
    const done = new Set<string>();
    for (const { id } of queue) {
      const ahead = out.filter((n) => done.has(n.id));
      done.add(id);
      const at = out.findIndex((n) => n.id === id);
      const note = out[at];
      const level = levelOf(note);
      const z = paintZ(note, positions);
      const room = note.parentId ? out.findIndex((n) => n.id === note.parentId) : -1;
      const next = (k: number) => {
        const m = out[k];
        return m.type === "note" && !isMoving(m) && levelOf(m) === level && paintZ(m, positions) === z && overlaps(note, m);
      };
      let k = at + (up ? 1 : -1);
      while (k > room && k < out.length && !next(k)) k += up ? 1 : -1;
      let rest = out.filter((_, i) => i !== at);
      let moved = note;
      if (k > room && k < out.length) {
        rest.splice(k, 0, note);
      } else {
        const to = level + (up ? 1 : -1);
        if (to < 0 || to > 2) continue;
        // Wait for a note ahead that still has something to pass on this level.
        if (ahead.some((m) => levelOf(m) === level)) continue;
        // Arrive on the near side of the notes already there.
        const first = up
          ? rest.findIndex((m) => m.type === "note" && levelOf(m) === to && (isMoving(m) || overlaps(note, m)))
          : -1;
        moved = relevel(note, to);
        rest.splice(first === -1 ? rest.length : Math.max(first, room + 1), 0, moved);
      }
      // Take along any note ahead that this one has just passed.
      const p = rest.indexOf(moved);
      const passed = ahead.filter((m) =>
        levelOf(m) === levelOf(moved) && paintZ(m, positions) === paintZ(moved, positions) &&
        (up ? rest.indexOf(m) < p : rest.indexOf(m) > p));
      if (passed.length > 0) {
        // One that can't come, as it would end up before its own room, holds this one back.
        if (!up && passed.some((m) => rest.findIndex((n) => n.id === m.parentId) >= p)) continue;
        rest = rest.filter((n) => !passed.includes(n));
        rest.splice(rest.indexOf(moved) + (up ? 1 : 0), 0, ...passed);
      }
      out = rest;
    }
    return out === from ? null : out;
  };

  /** What each moving note covers, as one comparable string. */
  const covered = (ns: SchematicNode[]) => {
    const nodeMap = new Map(ns.map((n) => [n.id, n]));
    const zs = ns.map((n) => paintZ(n, nodeMap));
    const liftOf = (id: string) => {
      const end = nodeMap.get(id);
      return end?.parentId ? paintZ(end, nodeMap) : 0;
    };
    const cableZs = cables.map((c) => c.zIndex + Math.max(liftOf(c.source), liftOf(c.target)));
    return ns.flatMap((note, at) => {
      if (!isMoving(note)) return [];
      const rect = rects.get(note.id)!;
      const under = ns.filter((m, k) =>
        !isMoving(m) && !m.hidden && m.type !== "room" && m.type !== "waypoint" && m.type !== "bundle-junction" &&
        (zs[k] < zs[at] || (zs[k] === zs[at] && k < at)) && overlaps(note, m));
      // At the same z-index, cables come first in the page and so paint below.
      const cablesUnder = cables.filter((c, k) => cableZs[k] <= zs[at] && c.segments.some((g) => crosses(rect, {
        left: Math.min(g.x1, g.x2), right: Math.max(g.x1, g.x2), top: Math.min(g.y1, g.y2), bottom: Math.max(g.y1, g.y2),
      })));
      return [[note.id, ...under.map((m) => m.id).sort(), "|", ...cablesUnder.map((c) => c.id)].join("\n")];
    }).sort().join("\n\n");
  };

  const before = covered(nodes);
  let next = step(nodes);
  while (next && covered(next) === before) next = step(next);
  return next;
}
