import { useMemo, useState } from "react";
import { MAX_PANES, openTab, PAGE_DRAG_TYPE, splitPane, usePanes, usePaneState } from "../paneStore";
import { filterRoomTree, roomPageId, roomTree, SCHEMATIC_PAGE, type RoomBranch } from "../roomViews";
import { useSchematicStore } from "../store";
import DebouncedSearchInput from "./DebouncedSearchInput";

const SHOWN_KEY = "easyschematic-pages-shown";

/** Closed until the user opens it, so that nobody loses canvas to a column they never asked
 *  for; then as they left it. */
function wasShown(): boolean {
  try { return localStorage.getItem(SHOWN_KEY) === "1"; } catch { return false; } // storage blocked
}

/**
 * Styled after the device library, which it stands beside.
 *
 * Everything that can be opened in a pane: the schematic, its rooms nested as they are drawn,
 * and the other pages. A click opens it in the pane in use; it can also be dragged onto a pane.
 */
export default function PagesPanel() {
  const focusedId = usePanes((s) => s.focusedId);
  const canSplit = usePanes((s) => s.panes.length < MAX_PANES);
  const { page: current } = usePaneState(focusedId);
  const pages = useSchematicStore((s) => s.pages);
  // As text, so that dragging devices around does not redraw the column.
  const treeKey = useSchematicStore((s) => JSON.stringify(roomTree(s.nodes)));
  const tree = useMemo(() => JSON.parse(treeKey) as RoomBranch[], [treeKey]);
  const [collapsed, setCollapsed] = useState(() => !wasShown());
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const shown = useMemo(() => filterRoomTree(tree, query), [tree, query]);

  const collapse = (value: boolean) => {
    setCollapsed(value);
    try { localStorage.setItem(SHOWN_KEY, value ? "0" : "1"); } catch { /* storage blocked */ }
  };

  if (collapsed) {
    return (
      <div className="w-8 bg-[var(--color-surface)] border-r border-[var(--color-border)] flex flex-col items-center h-full">
        <button
          onClick={() => collapse(false)}
          className="py-3 cursor-pointer hover:bg-[var(--color-surface-hover)] w-full flex justify-center transition-colors"
          title="Show pages"
        >
          <svg viewBox="0 0 16 16" className="w-4 h-4 text-[var(--color-text-muted)]" fill="none" stroke="currentColor" strokeWidth={2}>
            <path d="M6 3l5 5-5 5" />
          </svg>
        </button>
        <div
          className="text-[10px] uppercase tracking-widest text-[var(--color-text-muted)] mt-2 select-none"
          style={{ writingMode: "vertical-rl" }}
        >
          Pages
        </div>
      </div>
    );
  }

  const wanted = query.trim().toLowerCase();
  // A file can hold a page with no name. (#176)
  const found = pages.filter((p) => (p.label ?? "").toLowerCase().includes(wanted));
  const racks = found.filter((p) => p.type === "rack-elevation");
  const otherPages = found.filter((p) => p.type !== "rack-elevation");

  const row = (page: string, label: string, depth: number, extra?: { branch?: RoomBranch; inside?: RoomBranch[]; icon?: string }) => {
    const branch = extra?.branch;
    const folds = !!(extra?.inside ?? branch?.rooms)?.length;
    const isOpen = !!query || !closed.has(page);
    const active = page === current;
    return (
      <div
        key={page}
        role="treeitem"
        aria-level={depth + 1}
        aria-selected={active}
        aria-expanded={folds ? isOpen : undefined}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(PAGE_DRAG_TYPE, JSON.stringify({ page }));
          e.dataTransfer.effectAllowed = "copyMove";
        }}
        onContextMenu={branch && ((e) => {
          e.preventDefault();
          useSchematicStore.setState({ roomContextMenu: { nodeId: branch.id, screenX: e.clientX, screenY: e.clientY } });
        })}
        className={`group flex items-center gap-1 pr-2 rounded text-xs transition-colors ${
          active
            ? "bg-[var(--color-surface-hover)] font-semibold text-[var(--color-text-heading)]"
            : "font-medium text-[var(--color-text-heading)] hover:bg-[var(--color-surface-hover)]"
        }`}
        style={{ paddingLeft: 4 + depth * 12 }}
      >
        {folds ? (
          <button
            className="w-3 py-1.5 shrink-0 flex items-center justify-center cursor-pointer text-[9px] text-[var(--color-text-muted)]"
            aria-label={`${isOpen ? "Collapse" : "Expand"} ${label}`}
            onClick={() => setClosed((was) => {
              const next = new Set(was);
              if (!next.delete(page)) next.add(page);
              return next;
            })}
          >
            <span className={`transition-transform ${isOpen ? "rotate-90" : ""}`}>▶</span>
          </button>
        ) : (
          <span className="w-3 shrink-0" />
        )}
        <button
          className="flex-1 min-w-0 py-1.5 text-left truncate cursor-pointer"
          title={label}
          onClick={() => openTab(focusedId, page, { preview: true })}
          onDoubleClick={() => openTab(focusedId, page)}
        >
          {extra?.icon}{label}
        </button>
        {canSplit && (
          <button
            className="shrink-0 hidden group-hover:flex group-focus-within:flex items-center justify-center cursor-pointer text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            title="Open to the side"
            aria-label={`Open ${label} to the side`}
            onClick={() => splitPane(focusedId, page)}
          >
            <SplitIcon />
          </button>
        )}
        {!!branch?.devices && (
          <span className="shrink-0 text-[10px] font-normal text-[var(--color-text-muted)] opacity-60" title="Devices inside">{branch.devices}</span>
        )}
      </div>
    );
  };

  const branches = (rooms: RoomBranch[], depth: number): React.ReactNode[] =>
    rooms.flatMap((branch) => {
      const page = roomPageId(branch.id);
      return [
        row(page, branch.label || "Unnamed", depth, { branch }),
        ...(query || !closed.has(page) ? branches(branch.rooms, depth + 1) : []),
      ];
    });

  return (
    <div className="w-56 bg-[var(--color-surface)] border-r border-[var(--color-border)] flex flex-col h-full overflow-hidden select-none">
      <div className="px-3 py-2 border-b border-[var(--color-border)] flex items-center justify-between">
        <h2 className="text-xs font-semibold text-[var(--color-text-heading)] uppercase tracking-wider">Pages</h2>
        <button
          onClick={() => collapse(true)}
          className="cursor-pointer hover:bg-[var(--color-surface-hover)] rounded p-0.5 transition-colors"
          title="Collapse pages"
        >
          <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 text-[var(--color-text-muted)]" fill="none" stroke="currentColor" strokeWidth={2}>
            <path d="M10 3l-5 5 5 5" />
          </svg>
        </button>
      </div>
      <div className="px-2 pt-2 pb-2 border-b border-[var(--color-border)]">
        <div className="relative">
          <svg
            className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--color-text-muted)]"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" strokeLinecap="round" />
          </svg>
          <DebouncedSearchInput initialValue={query} placeholder="Search pages..." onSearch={setQuery} />
        </div>
      </div>
      <div role="tree" aria-label="Pages" className="flex-1 overflow-y-auto p-2">
        {/* The rooms are parts of the schematic, so they hang from it. */}
        {row(SCHEMATIC_PAGE, "Schematic", 0, { inside: shown })}
        {(query || !closed.has(SCHEMATIC_PAGE)) && branches(shown, 1)}
        {tree.length === 0 && (
          <p className="px-3 py-2 text-[11px] text-[var(--color-text-muted)]">
            Rooms you draw are listed here. Click one to work on it by itself.
          </p>
        )}
        {query && shown.length === 0 && found.length === 0 && (
          <p className="px-3 py-2 text-[11px] text-[var(--color-text-muted)]">No page matches.</p>
        )}
        {racks.length > 0 && <SectionTitle>Racks</SectionTitle>}
        {racks.map((p) => row(p.id, p.label, 0))}
        {otherPages.length > 0 && <SectionTitle>Other pages</SectionTitle>}
        {otherPages.map((p) => row(p.id, p.label, 0, { icon: p.type === "print-sheet" ? "📄 " : "🔌 " }))}
      </div>
    </div>
  );
}

function SectionTitle({ children }: { children: string }) {
  return <div className="px-1 mt-2 mb-0.5 text-[10px] uppercase tracking-wider text-[var(--color-text-muted)]">{children}</div>;
}

export function SplitIcon() {
  return (
    <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={1.5}>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" />
      <path d="M8 2.75v10.5" />
    </svg>
  );
}
