import { useRef } from "react";
import { useSchematicStore } from "../store";
import { useContextMenuPosition } from "../hooks/useContextMenuPosition";
import { useContextMenuDismiss } from "../hooks/useContextMenuDismiss";
import type { CanvasImageData } from "../types";

const closeMenu = () => useSchematicStore.setState({ imageContextMenu: null });
const itemClass = "block w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-blue-50 hover:text-blue-700 cursor-pointer";

/** Right-click menu for a picture (#186): how strongly it shows, lock, and delete. */
export default function ImageContextMenu() {
  const menu = useSchematicStore((s) => s.imageContextMenu);
  const data = useSchematicStore((s) => s.nodes.find((n) => n.id === menu?.nodeId)?.data) as CanvasImageData | undefined;
  const { ref, pos } = useContextMenuPosition(menu?.screenX ?? 0, menu?.screenY ?? 0);
  useContextMenuDismiss(!!menu, closeMenu);
  /** The menu whose slider has already made its undo step. */
  const undoStepFor = useRef<object | null>(null);

  if (!menu || !data) return null;
  const { patchImage, pushSnapshot } = useSchematicStore.getState();
  const opacity = data.opacity ?? 100;

  const remove = () => {
    closeMenu();
    useSchematicStore.setState((s) => ({
      nodes: s.nodes.map((n) => ({ ...n, selected: n.id === menu.nodeId })),
      edges: s.edges.map((e) => ({ ...e, selected: false })),
    }));
    useSchematicStore.getState().removeSelected();
  };

  return (
    <div
      ref={ref}
      data-context-menu=""
      className="fixed z-50 bg-white border border-gray-300 rounded shadow-lg py-1 min-w-[180px]"
      style={{ left: pos.x, top: pos.y, visibility: pos.ready ? "visible" : "hidden" }}
      onClick={(e) => e.stopPropagation()}
    >
      <label className="flex items-center gap-2 px-3 py-1.5 text-xs text-gray-700">
        Opacity
        <input
          type="range" min={10} max={100} step={5} value={opacity} className="flex-1 min-w-0"
          onChange={(e) => {
            if (undoStepFor.current !== menu) { pushSnapshot(); undoStepFor.current = menu; }
            const value = Number(e.target.value);
            patchImage(menu.nodeId, { opacity: value === 100 ? undefined : value });
          }}
        />
        <span className="w-8 text-right tabular-nums">{opacity}%</span>
      </label>
      <div className="border-t border-gray-200 my-1" />
      <button
        className={itemClass}
        onClick={() => { closeMenu(); pushSnapshot(); patchImage(menu.nodeId, { locked: data.locked ? undefined : true }); }}
      >
        {data.locked ? "Unlock Image" : "Lock Image"}
      </button>
      <button className="block w-full text-left px-3 py-1.5 text-xs text-red-600 hover:bg-red-50 hover:text-red-700 cursor-pointer" onClick={remove}>
        Delete Image
      </button>
    </div>
  );
}
