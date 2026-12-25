import { useSchematicStore } from "../store";
import { moveNoteLayers, noteLayerCables, type NoteLayerMove } from "../noteLayers";
import { useContextMenuPosition } from "../hooks/useContextMenuPosition";
import { useContextMenuDismiss } from "../hooks/useContextMenuDismiss";

const closeMenu = () => useSchematicStore.setState({ noteContextMenu: null });

const MOVES: { label: string; move: NoteLayerMove }[] = [
  { label: "Bring to Front", move: "front" },
  { label: "Bring Forward", move: "forward" },
  { label: "Send Backward", move: "backward" },
  { label: "Send to Back", move: "back" },
];

/** Right-click menu for notes (#495): layer order and delete. Right-clicking a selected note
 *  acts on every selected note; an unselected one is changed alone. */
export default function NoteContextMenu() {
  const menu = useSchematicStore((s) => s.noteContextMenu);
  const { ref: menuRef, pos: menuPos } = useContextMenuPosition(
    menu?.screenX ?? 0,
    menu?.screenY ?? 0,
  );

  // One menu at a time; a press or right-click outside it, or Escape, closes it (#411).
  useContextMenuDismiss(!!menu, closeMenu);

  if (!menu) return null;

  const state = useSchematicStore.getState();
  const { nodes, moveNotesInLayers } = state;
  const cables = noteLayerCables(state);
  const clicked = nodes.find((n) => n.id === menu.nodeId);
  const ids = clicked?.selected
    ? nodes.filter((n) => n.type === "note" && n.selected).map((n) => n.id)
    : [menu.nodeId];
  const idSet = new Set(ids);

  const deleteNotes = () => {
    closeMenu();
    useSchematicStore.setState((s) => ({
      nodes: s.nodes.map((n) => ({ ...n, selected: idSet.has(n.id) })),
      edges: s.edges.map((e) => ({ ...e, selected: false })),
    }));
    useSchematicStore.getState().removeSelected();
  };

  return (
    <div
      ref={menuRef}
      data-context-menu=""
      className="fixed z-50 bg-white border border-gray-300 rounded shadow-lg py-1 min-w-[160px]"
      style={{
        left: menuPos.x,
        top: menuPos.y,
        maxHeight: menuPos.maxHeight,
        overflowY: menuPos.maxHeight ? "auto" : undefined,
        visibility: menuPos.ready ? "visible" : "hidden",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {MOVES.map(({ label, move }) => {
        const disabled = !moveNoteLayers(nodes, idSet, move, cables);
        return (
          <button
            key={move}
            disabled={disabled}
            className={`block w-full text-left px-3 py-1.5 text-xs text-gray-700 ${
              disabled ? "opacity-40 cursor-default" : "hover:bg-blue-50 hover:text-blue-700 cursor-pointer"
            }`}
            onClick={() => {
              closeMenu();
              moveNotesInLayers(ids, move);
            }}
          >
            {label}
          </button>
        );
      })}
      <div className="border-t border-gray-200 my-1" />
      <button
        className="block w-full text-left px-3 py-1.5 text-xs text-red-600 hover:bg-red-50 hover:text-red-700 cursor-pointer"
        onClick={deleteNotes}
      >
        {ids.length > 1 ? `Delete ${ids.length} Notes` : "Delete Note"}
      </button>
    </div>
  );
}
