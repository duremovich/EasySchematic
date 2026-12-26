import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSchematicStore } from "../store";
import { closePane, closeTab, MAX_PANES, openTab, PAGE_DRAG_TYPE, splitPane, usePanes, usePaneState } from "../paneStore";
import { roomOfPage, SCHEMATIC_PAGE } from "../roomViews";
import { SplitIcon } from "./PagesPanel";
import { useContextMenuDismiss } from "../hooks/useContextMenuDismiss";

interface ContextMenuState {
  pageId: string;
  x: number;
  y: number;
}

export default function PageTabs({ paneId }: { paneId: string }) {
  const pages = useSchematicStore((s) => s.pages);
  const { page: activePage } = usePaneState(paneId);
  const paneCount = usePanes((s) => s.panes.length);
  const preview = usePanes((s) => s.panes.find((p) => p.id === paneId)?.preview);
  const ownTabs = usePanes((s) => s.panes.find((p) => p.id === paneId)?.tabs);
  // As text, so that dragging devices around does not redraw the tabs.
  const roomNamesKey = useSchematicStore((s) =>
    JSON.stringify((ownTabs ?? []).concat(activePage).flatMap((t) => {
      const room = s.nodes.find((n) => n.id === roomOfPage(t));
      return room?.type === "room" ? [[t, room.data.label || "Unnamed"]] : [];
    })),
  );
  const tabs = useMemo(() => {
    const roomNames = new Map(JSON.parse(roomNamesKey) as [string, string][]);
    const ids = (ownTabs ?? []).includes(activePage) ? ownTabs! : [...(ownTabs ?? []), activePage];
    return ids.flatMap((id) => {
      const page = pages.find((p) => p.id === id);
      const label = id === SCHEMATIC_PAGE ? "Schematic" : page?.label ?? roomNames.get(id);
      return label === undefined ? [] : [{ id, label, page }];
    });
  }, [roomNamesKey, ownTabs, activePage, pages]);
  const canClose = tabs.length > 1 || paneCount > 1;
  const addRackPage = useSchematicStore((s) => s.addRackPage);
  const removeRackPage = useSchematicStore((s) => s.removeRackPage);
  const renameRackPage = useSchematicStore((s) => s.renameRackPage);
  const addPrintSheetPage = useSchematicStore((s) => s.addPrintSheetPage);
  const removePrintSheetPage = useSchematicStore((s) => s.removePrintSheetPage);
  const renamePrintSheetPage = useSchematicStore((s) => s.renamePrintSheetPage);
  const duplicateRackPage = useSchematicStore((s) => s.duplicateRackPage);
  const duplicatePrintSheetPage = useSchematicStore((s) => s.duplicatePrintSheetPage);
  const addPatchPanelPage = useSchematicStore((s) => s.addPatchPanelPage);
  const removePatchPanelPage = useSchematicStore((s) => s.removePatchPanelPage);
  const renamePatchPanelPage = useSchematicStore((s) => s.renamePatchPanelPage);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // With many tabs in a narrow pane, the one being shown can start out of sight.
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    stripRef.current?.querySelector("[data-active-tab]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activePage, paneCount]);

  // One menu at a time, shared with the canvas menus; a press outside it or Escape
  // closes it (#411).
  const closeMenu = useCallback(() => setContextMenu(null), []);
  useContextMenuDismiss(!!contextMenu, closeMenu);

  const startRename = useCallback((pageId: string, currentLabel: string) => {
    setContextMenu(null);
    setEditingId(pageId);
    setEditValue(currentLabel);
    setTimeout(() => inputRef.current?.select(), 0);
  }, []);

  const commitRename = useCallback(() => {
    if (!editingId || !editValue.trim()) { setEditingId(null); return; }
    const page = pages.find((p) => p.id === editingId);
    if (!page) { setEditingId(null); return; }
    if (page.type === "print-sheet") renamePrintSheetPage(editingId, editValue.trim());
    else if (page.type === "patch-panel") renamePatchPanelPage(editingId, editValue.trim());
    else renameRackPage(editingId, editValue.trim());
    setEditingId(null);
  }, [editingId, editValue, pages, renameRackPage, renamePrintSheetPage, renamePatchPanelPage]);

  const handleContextMenu = useCallback((e: React.MouseEvent, pageId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ pageId, x: e.clientX, y: e.clientY });
  }, []);

  const menuPage = contextMenu ? pages.find((p) => p.id === contextMenu.pageId) : null;
  const menuLabel = tabs.find((t) => t.id === contextMenu?.pageId)?.label;
  const isPrintSheet = menuPage?.type === "print-sheet";
  const isPatchBay = menuPage?.type === "patch-panel";

  const handleRename = () => {
    if (!menuPage) return;
    startRename(menuPage.id, menuPage.label);
  };

  const handleDuplicate = () => {
    if (!menuPage || menuPage.type === "patch-panel") return;
    setContextMenu(null);
    if (menuPage.type === "print-sheet") duplicatePrintSheetPage(menuPage.id);
    else duplicateRackPage(menuPage.id);
  };

  const handleDelete = () => {
    if (!menuPage) return;
    setContextMenu(null);
    if (menuPage.type === "print-sheet") {
      if (confirm(`Delete print sheet "${menuPage.label}"?`)) removePrintSheetPage(menuPage.id);
    } else if (menuPage.type === "patch-panel") {
      if (confirm(`Delete patch bay page "${menuPage.label}"? Panels and patch assignments are kept — only the tab is removed.`)) {
        removePatchPanelPage(menuPage.id);
      }
    } else {
      if (confirm(`Delete rack page "${menuPage.label}"? This will remove all racks and placements on this page.`)) {
        removeRackPage(menuPage.id);
      }
    }
  };

  type TabVariant = "rack" | "print" | "patch";
  const tabClass = (isActive: boolean, variant: TabVariant = "rack") =>
    `rounded-t border border-b-0 whitespace-nowrap transition-colors ${
      isActive
        ? variant === "print"
          ? "bg-white border-violet-400 font-semibold text-violet-900"
          : variant === "patch"
            ? "bg-white border-sky-400 font-semibold text-sky-900"
            : "bg-white border-neutral-300 font-semibold text-neutral-900"
        : variant === "print"
          ? "bg-violet-50 border-transparent text-violet-600 hover:bg-violet-100"
          : variant === "patch"
            ? "bg-sky-50 border-transparent text-sky-600 hover:bg-sky-100"
            : "bg-neutral-200 border-transparent text-neutral-600 hover:bg-neutral-50"
    }`;

  return (
    <>
      <div
        data-print-hide
        className="flex items-center gap-0.5 bg-neutral-100 border-b border-neutral-300 px-2 py-0 text-xs select-none"
        style={{ minHeight: 28 }}
      >
        {/* Only the tabs scroll: the pane buttons stay in reach however many there are. */}
        <div ref={stripRef} className="flex flex-1 min-w-0 items-center gap-0.5 overflow-x-auto whitespace-nowrap [&>*]:shrink-0" style={{ scrollbarWidth: "thin" }}>
        {tabs.map(({ id, label, page }) => {
          const variant: TabVariant =
            page?.type === "print-sheet" ? "print" : page?.type === "patch-panel" ? "patch" : "rack";
          const active = id === activePage;
          return (
            <div
              key={id}
              data-active-tab={active || undefined}
              className={`group flex items-center ${tabClass(active, variant)}`}
              draggable={editingId !== id}
              onDragStart={(e) => {
                e.dataTransfer.setData(PAGE_DRAG_TYPE, JSON.stringify({ page: id, from: paneId }));
                e.dataTransfer.effectAllowed = "copyMove";
              }}
              onAuxClick={(e) => { if (e.button === 1 && canClose) closeTab(paneId, id); }}
              onContextMenu={(e) => handleContextMenu(e, id)}
            >
              {page && editingId === id ? (
                <input
                  ref={inputRef}
                  className="bg-white border border-blue-400 rounded px-1 py-0 text-xs w-24 outline-none"
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") commitRename();
                    if (e.key === "Escape") setEditingId(null);
                  }}
                />
              ) : (
                <button
                  className={`py-1 pl-3 cursor-pointer ${canClose ? "pr-1" : "pr-3"} ${preview === id ? "italic" : ""}`}
                  onClick={() => openTab(paneId, id, { preview: preview === id })}
                  onDoubleClick={() => { if (page) startRename(id, page.label); else openTab(paneId, id); }}
                  title={
                    page ? "Double-click to rename, right-click for options"
                      : preview === id ? "The next room you open replaces this tab. Double-click to keep it"
                        : "Right-click for options"
                  }
                >
                  {variant === "print" ? "📄 " : variant === "patch" ? "🔌 " : ""}{label}
                </button>
              )}
              {canClose && (
                <button
                  className={`w-4 h-4 mr-1 flex items-center justify-center rounded cursor-pointer hover:bg-neutral-200 focus-visible:opacity-100 group-hover:opacity-100 ${active ? "" : "opacity-0"}`}
                  onClick={() => closeTab(paneId, id)}
                  title="Close tab"
                  aria-label={`Close tab ${label}`}
                >
                  ×
                </button>
              )}
            </div>
          );
        })}

        {/* Add rack page */}
        <button
          className="px-2 py-1 text-neutral-400 hover:text-neutral-700 hover:bg-neutral-200 rounded"
          onClick={() => addRackPage(`Rack Page ${pages.filter((p) => p.type === "rack-elevation").length + 1}`)}
          title="Add rack elevation page"
        >
          +
        </button>

        {/* Add print sheet */}
        <button
          className="px-2 py-1 text-violet-400 hover:text-violet-700 hover:bg-violet-100 rounded"
          onClick={() => addPrintSheetPage()}
          title="Add print sheet"
        >
          📄+
        </button>

        {/* Add patch bay page (single instance — hidden once it exists) */}
        {!pages.some((p) => p.type === "patch-panel") && (
          <button
            className="px-2 py-1 text-sky-400 hover:text-sky-700 hover:bg-sky-100 rounded"
            onClick={() => addPatchPanelPage()}
            title="Add patch bay page"
          >
            🔌+
          </button>
        )}

        </div>
        {paneCount < MAX_PANES && (
          <button
            className="px-2 py-1 text-neutral-500 hover:text-neutral-900 hover:bg-neutral-200 rounded"
            onClick={() => splitPane(paneId)}
            title="Split view: open a second pane beside this one"
            aria-label="Split view"
          >
            <SplitIcon />
          </button>
        )}
        {paneCount > 1 && (
          <button
            className="px-2 py-1 text-neutral-500 hover:text-neutral-900 hover:bg-neutral-200 rounded"
            onClick={() => closePane(paneId)}
            title="Close this pane"
            aria-label="Close this pane"
          >
            ✕
          </button>
        )}
      </div>

      {/* Context menu */}
      {contextMenu && (
        <div
          ref={menuRef}
          data-context-menu=""
          className="fixed z-50 bg-white border border-gray-300 rounded shadow-lg py-1 min-w-[140px] text-xs"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="px-3 py-1 text-[10px] uppercase tracking-wider text-neutral-400 border-b border-neutral-100 mb-1 truncate">
            {isPrintSheet ? "📄 " : isPatchBay ? "🔌 " : ""}{menuLabel}
          </div>
          {paneCount < MAX_PANES && (
            <button
              className="block w-full text-left px-3 py-1.5 text-gray-700 hover:bg-blue-50 hover:text-blue-700 cursor-pointer"
              onClick={() => { setContextMenu(null); splitPane(paneId, contextMenu.pageId); }}
            >
              Open to the Side
            </button>
          )}
          {canClose && (
            <button
              className="block w-full text-left px-3 py-1.5 text-gray-700 hover:bg-blue-50 hover:text-blue-700 cursor-pointer"
              onClick={() => { setContextMenu(null); closeTab(paneId, contextMenu.pageId); }}
            >
              Close Tab
            </button>
          )}
          {menuPage && <><button
            className="block w-full text-left px-3 py-1.5 text-gray-700 hover:bg-blue-50 hover:text-blue-700 cursor-pointer"
            onClick={handleRename}
          >
            Rename
          </button>
          {!isPatchBay && (
            <button
              className="block w-full text-left px-3 py-1.5 text-gray-700 hover:bg-blue-50 hover:text-blue-700 cursor-pointer"
              onClick={handleDuplicate}
            >
              Duplicate
            </button>
          )}
          <div className="border-t border-gray-100 my-1" />
          <button
            className="block w-full text-left px-3 py-1.5 text-red-600 hover:bg-red-50 hover:text-red-700 cursor-pointer"
            onClick={handleDelete}
          >
            Delete
          </button></>}
        </div>
      )}
    </>
  );
}
