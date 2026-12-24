import type { NoteNode, SchematicNode } from "./types";

export type NoteLayer = "front" | "back";

/** Above cables (including line-jump cables at 1) and devices, below stub tags and
 *  waypoints (100) so those stay visible and clickable. */
const NOTE_FRONT_Z_INDEX = 50;

/** Rooms are pinned at -1, and React Flow draws a nested room one above its parent. */
const ROOM_Z_INDEX = -1;

/**
 * Wrapper z-index for a note, or undefined for React Flow's default.
 *
 * This goes in `style.zIndex`, not `node.zIndex`: React Flow lifts a child to at least
 * its parent's z + 1, so a note inside a room (-1) can never get below 0, where the
 * cables are. `node.style` is applied after that computed value, so it wins.
 *
 * A "back" note shares its own room's z. It paints over the room because it comes later
 * in the DOM, and under the cables because they are at least one higher.
 */
function noteZIndex(note: NoteNode, byId: Map<string, SchematicNode>): number | undefined {
  if (note.data.layer === "front") return NOTE_FRONT_Z_INDEX;
  if (note.data.layer !== "back") return undefined;
  let z = ROOM_Z_INDEX;
  const seen = new Set<string>();
  let parent = note.parentId ? byId.get(note.parentId) : undefined;
  while (parent?.parentId && !seen.has(parent.id)) {
    seen.add(parent.id);
    z++;
    parent = byId.get(parent.parentId);
  }
  return z;
}

/** Bring every note's wrapper z-index in line with its layer and current room.
 *  Returns the same reference when nothing changes. */
export function syncNoteLayers(nodes: SchematicNode[]): SchematicNode[] {
  if (!nodes.some((n) => n.type === "note" && n.data.layer)) return nodes;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  let changed = false;
  const next = nodes.map((n) => {
    if (n.type !== "note" || !n.data.layer) return n;
    const zIndex = noteZIndex(n, byId);
    if (n.style?.zIndex === zIndex) return n;
    changed = true;
    return { ...n, style: { ...n.style, zIndex } };
  });
  return changed ? next : nodes;
}

/** Move a note to the front or back. Array order decides overlaps between notes on the
 *  same layer; a "back" note goes after the last room so parents still come first. */
export function moveNoteToLayer(
  nodes: SchematicNode[],
  noteId: string,
  layer: NoteLayer,
): SchematicNode[] {
  const note = nodes.find((n) => n.id === noteId);
  if (note?.type !== "note") return nodes;
  const moved: NoteNode = { ...note, data: { ...note.data, layer } };
  const rest = nodes.filter((n) => n.id !== noteId);
  const at = layer === "front" ? rest.length : rest.findLastIndex((n) => n.type === "room") + 1;
  return syncNoteLayers([...rest.slice(0, at), moved, ...rest.slice(at)]);
}
