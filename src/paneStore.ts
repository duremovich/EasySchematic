// Split view: the schematic's pages open side by side.
//
// Each pane shows one page. The focused pane's page IS the schematic store's `activePage`,
// so everything that already reads or sets the active page goes on working and simply means
// "the pane the user is in". Only the pages of the other panes are kept here. The layout
// belongs to the window, not to the document: it is not saved in the file.

import { useReactFlow, type ReactFlowInstance } from "@xyflow/react";
import { create } from "zustand";
import type { SnapHandle } from "./connectSnap";
import { existingPage, isCanvasPage, roomOfPage, roomPageId, roomPath, roomView, SCHEMATIC_PAGE } from "./roomViews";
import { useSchematicStore } from "./store";

export const MAX_PANES = 4;

export interface Pane {
  id: string;
  /** Out of date while the pane is focused: `activePage` has the truth then. */
  page: string;
  /** The pages with a tab here, in order. Ids of deleted pages may linger: undo can bring
   *  the page back, and its tab with it. */
  tabs: string[];
  /** The tab that the next page opened in passing takes over, so that looking around the
   *  rooms doesn't leave a tab behind for each. */
  preview: string | null;
  /** Share of the width, relative to the other panes. */
  size: number;
}

interface PaneState {
  panes: Pane[];
  focusedId: string;
  /** Devices a pane has been asked to bring into view, once it shows the right page. */
  reveal: { paneId: string; nodeIds: string[] } | null;
  /** Each pane's React Flow. It outlives the canvas, so it is there on a rack page too. */
  flows: Readonly<Record<string, ReactFlowInstance>>;
}

let nextPane = 2;

export const usePanes = create<PaneState>(() => ({
  panes: [{ id: "1", page: SCHEMATIC_PAGE, tabs: [SCHEMATIC_PAGE], preview: null, size: 1 }],
  focusedId: "1",
  reveal: null,
  flows: {},
}));

/** The page a pane shows, falling back to the schematic when that page is gone. */
export function pageOfPane(paneId: string): string {
  const { panes, focusedId } = usePanes.getState();
  const { activePage, pages, nodes } = useSchematicStore.getState();
  const page = paneId === focusedId ? activePage : panes.find((p) => p.id === paneId)?.page ?? SCHEMATIC_PAGE;
  return existingPage(page, pages, nodes);
}

export function usePaneState(paneId: string): { page: string; focused: boolean } {
  const focused = usePanes((s) => s.focusedId === paneId);
  const stored = usePanes((s) => s.panes.find((p) => p.id === paneId)?.page ?? SCHEMATIC_PAGE);
  const page = useSchematicStore((s) => existingPage(focused ? s.activePage : stored, s.pages, s.nodes));
  return { page, focused };
}

export function focusPane(paneId: string): void {
  const { panes, focusedId } = usePanes.getState();
  if (paneId === focusedId || !panes.some((p) => p.id === paneId)) return;
  const leaving = pageOfPane(focusedId);
  const entering = pageOfPane(paneId);
  usePanes.setState({
    focusedId: paneId,
    panes: panes.map((p) => (p.id === focusedId ? { ...p, page: leaving } : p)),
  });
  const store = useSchematicStore.getState();
  if (store.activePage !== entering) store.setActivePage(entering);
}

/** The tabs a pane shows. The page it is on always has one. */
export function tabsOfPane(paneId: string): string[] {
  const pane = usePanes.getState().panes.find((p) => p.id === paneId);
  const { pages, nodes } = useSchematicStore.getState();
  const tabs = (pane?.tabs ?? []).filter((t) => existingPage(t, pages, nodes) === t);
  const page = pageOfPane(paneId);
  return tabs.includes(page) ? tabs : [...tabs, page];
}

const patchPane = (paneId: string, patch: (pane: Pane) => Partial<Pane>) =>
  usePanes.setState((s) => ({ panes: s.panes.map((p) => (p.id === paneId ? { ...p, ...patch(p) } : p)) }));

/** Show a page in a pane, giving it a tab there if it has none. `preview` is for looking
 *  around: the tab is reused by the next preview unless it is opened for good meanwhile. */
export function openTab(paneId: string, page: string, { preview = false }: { preview?: boolean } = {}): void {
  patchPane(paneId, (pane) => {
    if (pane.tabs.includes(page)) return preview || pane.preview !== page ? {} : { preview: null };
    if (!preview) return { tabs: [...pane.tabs, page] };
    const at = pane.preview ? pane.tabs.indexOf(pane.preview) : -1;
    return { tabs: at < 0 ? [...pane.tabs, page] : pane.tabs.with(at, page), preview: page };
  });
  focusPane(paneId);
  useSchematicStore.getState().setActivePage(page);
}

/** Close a tab; the page itself stays. A pane goes with its last tab, unless it is the only one. */
export function closeTab(paneId: string, page: string): void {
  const tabs = tabsOfPane(paneId);
  const at = tabs.indexOf(page);
  if (at < 0) return;
  if (tabs.length === 1) {
    closePane(paneId);
    return;
  }
  // Leave the page first: the page a pane is on always gets its tab back.
  if (pageOfPane(paneId) === page) openTab(paneId, tabs[at + 1] ?? tabs[at - 1]);
  patchPane(paneId, (pane) => ({
    tabs: pane.tabs.filter((t) => t !== page),
    preview: pane.preview === page ? null : pane.preview,
  }));
}

/** What is dragged from a tab or from the pages column: `{ page, from? }`, `from` being the pane. */
export const PAGE_DRAG_TYPE = "application/easyschematic-page";

/** Drop a dragged page on a pane. A tab moves over; from the pages column it is opened. */
export function dropPage(paneId: string, data: string): void {
  let drag: { page?: unknown; from?: unknown } | null;
  try { drag = JSON.parse(data) as typeof drag; } catch { return; }
  const { pages, nodes } = useSchematicStore.getState();
  if (typeof drag?.page !== "string" || existingPage(drag.page, pages, nodes) !== drag.page || drag.from === paneId) return;
  openTab(paneId, drag.page);
  if (typeof drag.from === "string") closeTab(drag.from, drag.page);
}

/** Open a pane to the right of `paneId`, on `page` or on the same page, and move into it. */
export function splitPane(paneId: string, page = pageOfPane(paneId)): void {
  const { panes } = usePanes.getState();
  const at = panes.findIndex((p) => p.id === paneId);
  if (at < 0 || panes.length >= MAX_PANES) return;
  const id = String(nextPane++);
  // Everyone gets an equal share again: halving one pane each time soon leaves a sliver.
  const size = 1 / (panes.length + 1);
  const next = panes.map((p) => ({ ...p, size }));
  next.splice(at + 1, 0, { id, page, tabs: [page], preview: null, size });
  usePanes.setState({ panes: next });
  focusPane(id);
}

export function closePane(paneId: string): void {
  const { panes, focusedId, reveal } = usePanes.getState();
  const at = panes.findIndex((p) => p.id === paneId);
  if (at < 0 || panes.length === 1) return;
  const neighbour = panes[at - 1] ?? panes[at + 1];
  if (focusedId === paneId) focusPane(neighbour.id);
  usePanes.setState((s) => ({
    panes: s.panes
      .filter((p) => p.id !== paneId)
      .map((p) => (p.id === neighbour.id ? { ...p, size: p.size + panes[at].size } : p)),
    reveal: reveal?.paneId === paneId ? null : reveal,
  }));
}

/** Move the divider after `paneId` so that pane takes `share` (0-1) of the two it separates. */
export function resizePanes(paneId: string, share: number): void {
  const { panes } = usePanes.getState();
  const at = panes.findIndex((p) => p.id === paneId);
  const right = panes[at + 1];
  if (at < 0 || !right) return;
  const total = panes[at].size + right.size;
  const size = total * Math.min(0.85, Math.max(0.15, share));
  usePanes.setState({
    panes: panes.map((p) => (p.id === paneId ? { ...p, size } : p.id === right.id ? { ...p, size: total - size } : p)),
  });
}

/** The room the focused pane is limited to, or null. */
export function activeRoomId(): string | null {
  return roomOfPage(pageOfPane(usePanes.getState().focusedId));
}

/**
 * Bring devices into view: in the pane they are asked for from when it already shows them,
 * else in another pane that does, else by opening their room (or the schematic).
 */
export function revealNodes(nodeIds: string[], opts: { elsewhere?: boolean } = {}): void {
  const { panes, focusedId } = usePanes.getState();
  const { nodes, edges, hiddenAdapterNodeIds } = useSchematicStore.getState();
  const showsAll = (page: string) => {
    if (!isCanvasPage(page)) return false;
    const roomId = roomOfPage(page);
    if (roomId === null) return true;
    const view = roomView(roomId, nodes, edges, hiddenAdapterNodeIds);
    return !!view && nodeIds.every((id) => view.nodeIds.has(id));
  };
  const others = panes.filter((p) => p.id !== focusedId).map((p) => p.id);
  const order = opts.elsewhere ? [...others, focusedId] : [focusedId, ...others];
  let paneId = order.find((id) => showsAll(pageOfPane(id)));
  if (paneId) {
    focusPane(paneId);
  } else {
    paneId = focusedId;
    // The innermost room that has them all.
    const parent = nodes.find((n) => n.id === nodeIds[0])?.parentId;
    const room = parent ? roomPath(parent, nodes).reverse().find((r) => showsAll(roomPageId(r.id))) : undefined;
    openTab(paneId, room ? roomPageId(room.id) : SCHEMATIC_PAGE, { preview: true });
  }
  usePanes.setState({ reveal: { paneId, nodeIds } });
}

/**
 * Run something that places new items on the canvas. In a room's tab they belong in that
 * room: left outside its frame they would vanish as soon as they were placed.
 */
export function addToActiveView(add: () => void): void {
  const before = new Set(useSchematicStore.getState().nodes.map((n) => n.id));
  add();
  const roomId = activeRoomId();
  if (!roomId) return;
  const added = useSchematicStore.getState().nodes.filter((n) => !before.has(n.id)).map((n) => n.id);
  if (added.length > 0) useSchematicStore.getState().keepInRoom(added, roomId);
}

/** Is this element in a pane other than the one in use? Its page should leave the keys alone. */
export function inIdlePane(el: Element | null): boolean {
  const id = el?.closest<HTMLElement>("[data-pane-id]")?.dataset.paneId;
  return id !== undefined && id !== usePanes.getState().focusedId;
}

/**
 * Keep the tabs in step with the document, until the returned function is called. Pages come
 * and go, and get shown, from many places that know nothing of tabs: a page that is new to
 * the document, or that the user is sent to, gets its tab here.
 */
export function followPages(): () => void {
  return useSchematicStore.subscribe((now, before) => {
    if (now.docSeq !== before.docSeq) {
      // Another schematic: start again from one pane with everything but its rooms.
      const page = existingPage(now.activePage, now.pages, now.nodes);
      usePanes.setState((s) => ({
        panes: [{ id: s.panes[0].id, page, tabs: [SCHEMATIC_PAGE, ...now.pages.map((p) => p.id)], preview: null, size: 1 }],
        focusedId: s.panes[0].id,
        reveal: null,
      }));
      return;
    }
    if (now.pages === before.pages && now.activePage === before.activePage) return;
    const known = new Set(before.pages.map((p) => p.id));
    const fresh = now.pages.filter((p) => !known.has(p.id)).map((p) => p.id);
    if (now.activePage !== before.activePage) fresh.push(now.activePage);
    const { focusedId, panes } = usePanes.getState();
    const missing = [...new Set(fresh)].filter((id) => !panes.find((p) => p.id === focusedId)?.tabs.includes(id));
    if (missing.length > 0) patchPane(focusedId, (pane) => ({ tabs: [...pane.tabs, ...missing] }));
  });
}

// ─── The canvases on screen ───────────────────────────────────────────────

export function registerFlow(paneId: string, flow: ReactFlowInstance): () => void {
  usePanes.setState((s) => ({ flows: { ...s.flows, [paneId]: flow } }));
  return () => usePanes.setState((s) => {
    if (s.flows[paneId] !== flow) return s;
    const { [paneId]: _closed, ...flows } = s.flows;
    return { flows };
  });
}

/** The focused pane's React Flow, for menus and dialogs that live outside every pane. */
export function useActiveFlow(): ReactFlowInstance {
  const own = useReactFlow() as unknown as ReactFlowInstance;
  return usePanes((s) => s.flows[s.focusedId]) ?? own;
}

function inFocusedPane(selector: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-pane-id="${usePanes.getState().focusedId}"] ${selector}`);
}

/** The canvas element of the focused pane, if it is showing one. */
export function activeCanvasElement(): HTMLElement | null {
  return inFocusedPane(".react-flow");
}

export function activeViewportElement(): HTMLElement | null {
  return inFocusedPane(".react-flow__viewport");
}

/** A canvas a connection can be dropped on. */
export interface PaneCanvas {
  paneId: string;
  flow: ReactFlowInstance;
  /** Every port a drag may land on, centred in this canvas's flow space. */
  handles: () => SnapHandle[];
}

const canvases = new Map<string, PaneCanvas>();

export function registerCanvas(canvas: PaneCanvas): () => void {
  canvases.set(canvas.paneId, canvas);
  return () => { if (canvases.get(canvas.paneId) === canvas) canvases.delete(canvas.paneId); };
}

/** The canvas under a point on screen. Null over anything else, a dialog included. */
export function canvasAt(clientX: number, clientY: number): PaneCanvas | null {
  const pane = document.elementFromPoint(clientX, clientY)?.closest(".react-flow")?.closest<HTMLElement>("[data-pane-id]");
  return (pane?.dataset.paneId && canvases.get(pane.dataset.paneId)) || null;
}

/** Run an export of the whole drawing from a room's tab: open the Schematic page for as long
 *  as it takes, then go back. */
export async function onWholeSchematic<T>(run: () => Promise<T> | T): Promise<T> {
  const paneId = usePanes.getState().focusedId;
  const page = pageOfPane(paneId);
  if (roomOfPage(page) === null) return run();
  useSchematicStore.getState().setActivePage(SCHEMATIC_PAGE);
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  try {
    return await run();
  } finally {
    if (usePanes.getState().focusedId === paneId && pageOfPane(paneId) === SCHEMATIC_PAGE) {
      useSchematicStore.getState().setActivePage(page);
    }
  }
}
