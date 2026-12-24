/**
 * Opening a different schematic must leave nothing of the old one behind. Undo used to bring
 * the old one back under the new one's name, and the next save wrote it over the new one's
 * file. Coming back to the Schematic tab reloads the same schematic and must keep its history.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "../testSchematic/schematic.json";
import { useSchematicStore } from "../store";
import type { SchematicFile } from "../types";

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() { return m.size; },
  };
});

const st = () => useSchematicStore.getState();
const schematic = () => structuredClone(fixture) as unknown as SchematicFile;
const device = () => st().nodes.find((n) => n.type === "device")!;
const label = () => (device().data as { label: string }).label;
const handlesOn = (edgeId: string) => st().edges.find((e) => e.id === edgeId)!.data?.manualWaypoints;
const HANDLE = [{ x: 11111, y: 22222 }];

/** Leave behind everything a schematic can: undo and redo steps, a gesture about to become an
 *  undo step, a new device being set up, and the routes from before auto-route went on. */
function workOnA() {
  st().importFromJSON(schematic());
  if (st().autoRoute) st().toggleAutoRoute();
  const [edge] = st().edges;
  useSchematicStore.setState({
    edges: st().edges.map((e) => (e.id === edge.id ? { ...e, data: { ...e.data!, manualWaypoints: HANDLE } } : e)),
  });
  st().toggleAutoRoute();
  st().updateDeviceLabel(device().id, "A1");
  st().updateDeviceLabel(device().id, "A2");
  st().undo();
  useSchematicStore.setState({ autoRouteConfirmPending: true, creatingNodeId: device().id, editingNodeId: device().id });
  st().setPendingUndoSnapshot();
  expect(st().canUndo() && st().canRedo()).toBe(true);
  expect(st()._edgeWaypointStash).not.toBeNull();
  expect(st()._bundleStash).not.toBeNull();
  return edge.id;
}

beforeEach(() => { localStorage.clear(); });

// File > Open, share links, My Schematics and the test schematic all load through importFromJSON.
describe.each<[string, () => void]>([
  ["opening a schematic", () => st().importFromJSON(schematic())],
  ["New", () => st().newSchematic()],
  ["New from a template", () => st().newSchematic(schematic())],
])("%s", (_what, open) => {
  it("forgets the old schematic's undo history and stashed routes", () => {
    workOnA();
    const { docSeq, loadSeq } = st();
    open();
    expect(st()).toMatchObject({ docSeq: docSeq + 1, loadSeq: loadSeq + 1 }); // loadSeq refits the view
    expect([st().canUndo(), st().canRedo(), st().undoSize, st().redoSize]).toEqual([false, false, 0, 0]);
    expect(st()._edgeWaypointStash).toBeNull();
    expect(st()._bundleStash).toBeNull();
    expect([st().autoRouteConfirmPending, st().creatingNodeId, st().editingNodeId]).toEqual([false, null, null]);

    const opened = JSON.stringify(st().nodes);
    st().undo();
    st().redo();
    expect(JSON.stringify(st().nodes)).toBe(opened);
  });
});

describe("after opening a schematic", () => {
  it("the first undo goes back to that schematic, not to a half-finished change in the old one", () => {
    workOnA();
    st().importFromJSON(schematic());
    const opened = label();
    st().updateDeviceLabel(device().id, "B1");
    st().undo();
    expect(label()).toBe(opened);
  });

  it("turning auto-route off doesn't bring in the old schematic's routes", () => {
    const edgeId = workOnA();
    st().importFromJSON(schematic());
    localStorage.setItem("easyschematic-autoroute-pref", "revert");
    if (!st().autoRoute) st().toggleAutoRoute();
    st().toggleAutoRoute();
    expect(st().autoRoute).toBe(false);
    expect(handlesOn(edgeId)).not.toEqual(HANDLE);
  });

  it("a file that can't be opened leaves the current schematic and its history alone", () => {
    workOnA();
    const before = { docSeq: st().docSeq, undoSize: st().undoSize, nodes: st().nodes };
    expect(() => st().importFromJSON({ ...schematic(), nodes: [null] } as unknown as SchematicFile)).toThrow();
    expect({ docSeq: st().docSeq, undoSize: st().undoSize, nodes: st().nodes }).toEqual(before);
    expect(st().canUndo()).toBe(true);
  });
});

describe("staying in the same schematic", () => {
  it("coming back to the Schematic tab keeps undo, redo and the stashed routes", () => {
    workOnA();
    st().clearPendingUndoSnapshot();
    st().saveToLocalStorage();
    const { docSeq, loadSeq, undoSize, redoSize, _edgeWaypointStash } = st();
    const before = label();
    expect(st().loadFromLocalStorage()).toBe(true);
    expect(st().loadSeq).toBe(loadSeq + 1);
    expect(st()).toMatchObject({ docSeq, undoSize, redoSize });
    expect(st()._edgeWaypointStash).toBe(_edgeWaypointStash);
    st().redo();
    expect(label()).toBe("A2");
    st().undo();
    expect(label()).toBe(before);
  });

  it("switching pages keeps undo", () => {
    workOnA();
    const { docSeq } = st();
    const rack = st().addRackPage("Rack");
    const { undoSize } = st();
    st().setActivePage("schematic");
    st().setActivePage(rack);
    expect(st()).toMatchObject({ docSeq, undoSize });
  });
});
