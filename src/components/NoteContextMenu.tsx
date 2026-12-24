import { useCallback } from "react";
import type { NoteLayer } from "../noteLayers";
import { useSchematicStore } from "../store";
import { useContextMenuPosition } from "../hooks/useContextMenuPosition";
import { useContextMenuDismiss } from "../hooks/useContextMenuDismiss";

const closeMenu = () => useSchematicStore.setState({ noteContextMenu: null });

/** Right-click menu for notes: layer order and delete. */
export default function NoteContextMenu() {
  const menu = useSchematicStore((s) => s.noteContextMenu);
  const { ref: menuRef, pos: menuPos } = useContextMenuPosition(
    menu?.screenX ?? 0,
    menu?.screenY ?? 0,
  );

  // One menu at a time; a press or right-click outside it, or Escape, closes it (#411).
  useContextMenuDismiss(!!menu, closeMenu);

  const setLayer = useCallback((layer: NoteLayer) => {
    if (!menu) return;
    useSchematicStore.getState().setNoteLayer(menu.nodeId, layer);
    closeMenu();
  }, [menu]);

  const deleteNote = useCallback(() => {
    if (!menu) return;
    useSchematicStore.getState().deleteNode(menu.nodeId);
    closeMenu();
  }, [menu]);

  if (!menu) return null;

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
      <MenuItem label="Bring to Front" onClick={() => setLayer("front")} />
      <MenuItem label="Send to Back" onClick={() => setLayer("back")} />
      <div className="border-t border-gray-200 my-1" />
      <MenuItem label="Delete Note" onClick={deleteNote} />
    </div>
  );
}

function MenuItem({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      className="block w-full text-left px-3 py-1.5 text-xs cursor-pointer text-gray-700 hover:bg-blue-50 hover:text-blue-700"
      onClick={onClick}
    >
      {label}
    </button>
  );
}
