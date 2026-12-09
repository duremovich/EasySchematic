import { useCallback, useState } from "react";
import { useSchematicStore } from "../store";
import { useContextMenuPosition } from "../hooks/useContextMenuPosition";
import { useContextMenuDismiss } from "../hooks/useContextMenuDismiss";
import {
  CONNECTION_TEXT_FIELD_KEY,
  connectionPatchTargets,
  connectionTextValue,
  type ConnectionTextField,
} from "../connectionMenu";
import ConnectionMenuItems from "./ConnectionMenuItems";

const closeMenu = () => useSchematicStore.setState({ edgeContextMenu: null });

const TEXT_FIELD_TITLE: Record<ConnectionTextField, string> = {
  label: "Midpoint Label",
  multicable: "Cable Label",
  source: "Source-end Label",
  target: "Target-end Label",
  length: "Cable Length",
};

const TEXT_FIELD_PLACEHOLDER: Record<ConnectionTextField, string> = {
  label: "e.g. Program Feed",
  multicable: "e.g. Audio Snake A",
  source: "e.g. Program Feed",
  target: "e.g. Program Feed",
  length: "e.g. 50 ft",
};

const currentText = (edgeId: string, field: ConnectionTextField): string => {
  const { nodes, edges } = useSchematicStore.getState();
  return connectionTextValue(nodes, edges, edgeId, field);
};

export default function EdgeContextMenu() {
  const menu = useSchematicStore((s) => s.edgeContextMenu);

  // One menu at a time; a press or right-click outside it, or Escape, closes it (#411).
  useContextMenuDismiss(!!menu, closeMenu);

  const [editingLabel, setEditingLabel] = useState<false | ConnectionTextField>(false);
  const [labelValue, setLabelValue] = useState("");

  // When opened directly into a text editor (double-click on the length label, #100,
  // or a label item in a stub tag's Connection flyout, #441), prime the editor with
  // the current value; otherwise a fresh open of the menu shows the normal item list.
  // Reset while rendering the new open rather than in an effect, so the stale mode
  // never paints for a frame.
  const [openedFor, setOpenedFor] = useState(menu);
  if (menu !== openedFor) {
    setOpenedFor(menu);
    if (menu?.initialEdit) {
      setLabelValue(currentText(menu.edgeId, menu.initialEdit));
      setEditingLabel(menu.initialEdit);
    } else if (menu) {
      setEditingLabel(false);
    }
  }

  const { ref: menuRef, pos: menuPos } = useContextMenuPosition(
    menu?.screenX ?? 0,
    menu?.screenY ?? 0,
    [editingLabel],
  );

  const editText = useCallback((field: ConnectionTextField) => {
    if (!menu) return;
    setLabelValue(currentText(menu.edgeId, field));
    setEditingLabel(field);
  }, [menu]);

  const commitLabel = useCallback(() => {
    if (!menu || !editingLabel) return;
    const s = useSchematicStore.getState();
    s.batchPatchEdgeData(connectionPatchTargets(s.nodes, s.edges, menu.edgeId, {
      [CONNECTION_TEXT_FIELD_KEY[editingLabel]]: labelValue.trim() || undefined,
    }));
    closeMenu();
    setEditingLabel(false);
  }, [menu, labelValue, editingLabel]);

  if (!menu) return null;

  if (editingLabel) {
    return (
      <div
        ref={menuRef}
        data-context-menu=""
        className="fixed z-50 bg-white border border-gray-300 rounded shadow-lg p-2 min-w-[200px]"
        style={{
          left: menuPos.x,
          top: menuPos.y,
          maxHeight: menuPos.maxHeight,
          overflowY: menuPos.maxHeight ? "auto" : undefined,
          visibility: menuPos.ready ? "visible" : "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-xs text-gray-500 mb-1">{TEXT_FIELD_TITLE[editingLabel]}</div>
        <input
          className="w-full bg-gray-50 border border-gray-300 rounded px-2 py-1 text-xs outline-none focus:border-blue-500"
          value={labelValue}
          onChange={(e) => setLabelValue(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commitLabel();
            else if (e.key === "Escape") {
              setEditingLabel(false);
              closeMenu();
            }
          }}
          placeholder={TEXT_FIELD_PLACEHOLDER[editingLabel]}
          autoFocus
        />
        <div className="flex justify-end gap-1 mt-1.5">
          <button
            onClick={() => { setEditingLabel(false); closeMenu(); }}
            className="px-2 py-0.5 text-[10px] text-gray-500 hover:text-gray-700 cursor-pointer"
          >
            Cancel
          </button>
          <button
            onClick={commitLabel}
            className="px-2 py-0.5 text-[10px] bg-blue-600 text-white rounded hover:bg-blue-500 cursor-pointer"
          >
            Set
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={menuRef}
      data-context-menu=""
      className="fixed z-50 bg-white border border-gray-300 rounded shadow-lg py-1 min-w-[160px] max-w-[320px]"
      style={{
        left: menuPos.x,
        top: menuPos.y,
        maxHeight: menuPos.maxHeight,
        overflowY: menuPos.maxHeight ? "auto" : undefined,
        visibility: menuPos.ready ? "visible" : "hidden",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <ConnectionMenuItems
        edgeId={menu.edgeId}
        at={{ x: menu.flowX, y: menu.flowY }}
        close={closeMenu}
        onEditText={editText}
      />
    </div>
  );
}
