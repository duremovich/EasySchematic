import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closePane, closeTab, dropPage, focusPane, followPages, MAX_PANES, openTab, pageOfPane, resizePanes, revealNodes, splitPane, tabsOfPane, usePanes } from "../paneStore";
import { useSchematicStore } from "../store";
import type { SchematicNode } from "../types";

const room = (id: string, parentId?: string) =>
  ({ id, type: "room", parentId, position: { x: 0, y: 0 }, data: { label: id } }) as unknown as SchematicNode;
const device = (id: string, parentId: string) =>
  ({ id, type: "device", parentId, position: { x: 0, y: 0 }, data: { label: id, ports: [] } }) as unknown as SchematicNode;
const activePage = () => useSchematicStore.getState().activePage;
const panes = () => usePanes.getState().panes;
const total = () => panes().reduce((sum, p) => sum + p.size, 0);

beforeEach(() => {
  useSchematicStore.setState({
    nodes: [room("a"), room("b"), room("c", "b"), device("a1", "a"), device("b1", "b"), device("c1", "c")],
    edges: [], pages: [], activePage: "schematic", hiddenAdapterNodeIds: new Set(),
  } as never);
  usePanes.setState({ panes: [{ id: "1", page: "schematic", tabs: ["schematic"], preview: null, size: 1 }], focusedId: "1", reveal: null });
});

afterAll(followPages());

describe("panes", () => {
  it("keeps each pane's page while the focus moves", () => {
    splitPane("1", "room:a");
    const second = usePanes.getState().focusedId;
    expect(activePage()).toBe("room:a");
    openTab("1", "room:b");
    expect([pageOfPane("1"), pageOfPane(second)]).toEqual(["room:b", "room:a"]);
    focusPane(second);
    expect(activePage()).toBe("room:a");
    expect(pageOfPane("1")).toBe("room:b");
  });

  it("opens beside the pane it was asked from, up to the limit", () => {
    splitPane("1");
    splitPane("1");
    expect(panes()[1].id).toBe(usePanes.getState().focusedId);
    for (let i = 0; i < 5; i++) splitPane("1");
    expect(panes().map((p) => p.size)).toEqual(Array(MAX_PANES).fill(1 / MAX_PANES));
  });

  it("gives a closed pane's room and the focus to its neighbour, and keeps the last pane", () => {
    openTab("1", "room:a");
    splitPane("1", "room:b");
    closePane(usePanes.getState().focusedId);
    expect(activePage()).toBe("room:a");
    expect(panes()).toHaveLength(1);
    expect(total()).toBeCloseTo(1);
    closePane("1");
    expect(panes()).toHaveLength(1);
  });

  it("resizes two neighbours without letting either vanish", () => {
    splitPane("1");
    resizePanes("1", 0.3);
    expect(panes()[0].size).toBeCloseTo(0.3);
    resizePanes("1", 0);
    expect(panes()[0].size).toBeGreaterThan(0.1);
    expect(total()).toBeCloseTo(1);
  });

  it("shows the schematic in a pane whose room was deleted", () => {
    splitPane("1", "room:a");
    const second = usePanes.getState().focusedId;
    focusPane("1");
    useSchematicStore.setState({ nodes: [room("b")] });
    expect(pageOfPane(second)).toBe("schematic");
  });
});

describe("revealNodes", () => {
  it("uses a pane that already shows the device", () => {
    openTab("1", "room:a");
    splitPane("1", "room:b");
    revealNodes(["a1"]);
    expect(usePanes.getState()).toMatchObject({ focusedId: "1", reveal: { paneId: "1", nodeIds: ["a1"] } });
  });

  it("opens the innermost room that has the device, in passing", () => {
    openTab("1", "room:a");
    revealNodes(["c1"]);
    expect(activePage()).toBe("room:c");
    revealNodes(["b1"]);
    expect(activePage()).toBe("room:b");
    expect(tabsOfPane("1")).toEqual(["schematic", "room:a", "room:b"]);
    revealNodes(["c1"]); // room c is inside b, so it is in view already
    expect(activePage()).toBe("room:b");
  });

  it("falls back to the schematic for a device in no room", () => {
    useSchematicStore.setState({ nodes: [room("a"), device("free", undefined as never)] });
    openTab("1", "room:a");
    revealNodes(["free"]);
    expect(activePage()).toBe("schematic");
  });
});

describe("tabs", () => {
  const rack = (id: string) => ({ id, type: "rack-elevation", label: id, racks: [], placements: [], accessories: [] });

  it("starts a new pane with only the page it was opened on", () => {
    openTab("1", "room:a");
    splitPane("1", "room:b");
    expect(tabsOfPane("1")).toEqual(["schematic", "room:a"]);
    expect(tabsOfPane(usePanes.getState().focusedId)).toEqual(["room:b"]);
  });

  it("reuses the preview tab until it is opened for good", () => {
    openTab("1", "room:a", { preview: true });
    openTab("1", "room:b", { preview: true });
    expect(tabsOfPane("1")).toEqual(["schematic", "room:b"]);
    openTab("1", "room:b");
    openTab("1", "room:c", { preview: true });
    expect(tabsOfPane("1")).toEqual(["schematic", "room:b", "room:c"]);
  });

  it("closes a tab onto its neighbour, and a pane with its last tab", () => {
    openTab("1", "room:a");
    openTab("1", "room:b");
    closeTab("1", "room:a");
    expect(activePage()).toBe("room:b");
    closeTab("1", "room:b");
    expect(activePage()).toBe("schematic");
    closeTab("1", "schematic");
    expect(tabsOfPane("1")).toEqual(["schematic"]);

    splitPane("1", "room:b");
    closeTab(usePanes.getState().focusedId, "room:b");
    expect(panes()).toHaveLength(1);
  });

  it("moves a dragged tab, copies from the column, and ignores anything else", () => {
    openTab("1", "room:a");
    splitPane("1", "room:b");
    const second = usePanes.getState().focusedId;
    dropPage(second, JSON.stringify({ page: "room:a", from: "1" }));
    expect(tabsOfPane("1")).toEqual(["schematic"]);
    expect(tabsOfPane(second)).toEqual(["room:b", "room:a"]);
    dropPage("1", JSON.stringify({ page: "room:c" }));
    expect(tabsOfPane("1")).toEqual(["schematic", "room:c"]);
    for (const bad of ["", "{}", "null", JSON.stringify({ page: "room:gone" })]) expect(() => dropPage("1", bad)).not.toThrow();
    expect(tabsOfPane("1")).toHaveLength(2);
  });

  it("gives new pages a tab in the pane in use, and drops those of deleted pages", () => {
    splitPane("1", "room:b");
    const second = usePanes.getState().focusedId;
    useSchematicStore.setState({ pages: [rack("r1")] } as never);
    expect(tabsOfPane(second)).toEqual(["room:b", "r1"]);
    expect(tabsOfPane("1")).toEqual(["schematic"]);
    useSchematicStore.setState({ pages: [] });
    expect(tabsOfPane(second)).toEqual(["room:b"]);
  });

  it("starts again from one pane when another schematic is opened", () => {
    splitPane("1", "room:b");
    useSchematicStore.setState((s) => ({ docSeq: s.docSeq + 1, pages: [rack("r1")], nodes: [], activePage: "schematic" }) as never);
    expect(panes()).toHaveLength(1);
    expect(tabsOfPane(panes()[0].id)).toEqual(["schematic", "r1"]);
  });
});
