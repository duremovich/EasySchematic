/**
 * All tabs of a browser share one autosave. Coming back to the canvas from the Racks tab
 * reloads it, which used to swap in whatever another tab had saved last while keeping this
 * tab's file, so the next save wrote the other tab's schematic over that file.
 * Each fresh import of the store below is one tab.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "../testSchematic/schematic.json";
import type { SchematicFile, SchematicNode } from "../types";

const AUTOSAVE = "easyschematic-autosave";
const WRITER = "easyschematic-autosave-writer";
let stored: Map<string, string>;
let full = false;
let writes = 0;

beforeEach(() => {
  stored = new Map();
  full = false;
  writes = 0;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new Error("QuotaExceededError");
      if (k === AUTOSAVE) writes++;
      stored.set(k, v);
    },
    removeItem: (k: string) => void stored.delete(k),
    clear: () => stored.clear(),
    key: () => null,
    get length() { return stored.size; },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

async function openTab() {
  vi.resetModules();
  return (await import("../store")).useSchematicStore;
}
type Tab = Awaited<ReturnType<typeof openTab>>;

const schematic = (name: string) => ({ ...structuredClone(fixture), name }) as unknown as SchematicFile;
const autosave = () => JSON.parse(stored.get(AUTOSAVE)!) as SchematicFile & { cloudSchematicId?: string };
const file = (name: string) => ({ name }) as unknown as FileSystemFileHandle;
/** What mounting the canvas does: at startup, and on coming back from another page. */
const mountCanvas = (tab: Tab) => tab.getState().loadFromLocalStorage();
const label = (tab: Tab, id: string) => (tab.getState().nodes.find((n) => n.id === id)!.data as { label: string }).label;

async function tabWithFile() {
  const tab = await openTab();
  tab.getState().importFromJSON(schematic("Mine"));
  tab.getState().adoptLocalFile(file("Mine.json"));
  return tab;
}

describe("coming back to the canvas", () => {
  it("keeps this tab's schematic when another tab saved last, and leaves that one's autosave alone", async () => {
    const mine = await tabWithFile();
    mine.getState().setCloudSchematicId("mine-cloud");
    const count = mine.getState().nodes.length;
    const other = await openTab();
    mountCanvas(other);
    other.getState().newSchematic();
    expect(autosave().nodes).toHaveLength(0);

    const { loadSeq, docSeq } = mine.getState();
    expect(mountCanvas(mine)).toBe(true);
    expect(mine.getState()).toMatchObject({
      schematicName: "Mine", cloudSchematicId: "mine-cloud", loadSeq: loadSeq + 1, docSeq,
    });
    expect(mine.getState().fileHandle?.name).toBe("Mine.json");
    expect(mine.getState().nodes).toHaveLength(count);
    expect(autosave()).toMatchObject({ name: "Untitled Schematic", nodes: [] });

    // An actual change is saved as usual.
    mine.getState().setSchematicName("Mine 2");
    expect(autosave()).toMatchObject({ name: "Mine 2", cloudSchematicId: "mine-cloud" });

    // And the other way round: the other tab keeps its own.
    mountCanvas(other);
    expect(other.getState().nodes).toHaveLength(0);
    expect(other.getState().cloudSchematicId).toBeNull();
  });

  it("with one tab, reloads from the autosave without writing it again", async () => {
    const tab = await tabWithFile();
    const { nodes, loadSeq } = tab.getState();
    writes = 0;
    mountCanvas(tab);
    expect(writes).toBe(0);
    expect(tab.getState().loadSeq).toBe(loadSeq + 1);
    expect(tab.getState().nodes).not.toBe(nodes);
    expect(tab.getState().nodes.map((n) => n.id)).toEqual(nodes.map((n) => n.id));
  });

  it.each([false, true])("keeps a change still waiting for autosave (another tab saved: %s)", async (withOther) => {
    const tab = await tabWithFile();
    const device = tab.getState().nodes.find((n) => n.type === "device" && !n.parentId) ?? tab.getState().nodes.find((n) => n.type === "device")!;
    if (withOther) (await openTab()).getState().newSchematic();
    const position = { x: device.position.x + 320, y: device.position.y };
    tab.getState().onNodesChange([{ id: device.id, type: "position", position, dragging: true }]);
    const moved = tab.getState().nodes.find((n) => n.id === device.id)!.position;
    expect(moved.x).toBeGreaterThan(device.position.x);
    if (!withOther) expect((autosave().nodes as SchematicNode[]).find((n) => n.id === device.id)!.position.x).toBe(device.position.x);

    mountCanvas(tab);
    expect(tab.getState().nodes.find((n) => n.id === device.id)!.position).toEqual(moved);
  });

  it("keeps the open schematic when storage is full and the autosave is out of date", async () => {
    const tab = await tabWithFile();
    const { id } = tab.getState().nodes.find((n) => n.type === "device")!;
    full = true;
    tab.getState().updateDeviceLabel(id, "NOT IN THE AUTOSAVE");
    mountCanvas(tab);
    expect(label(tab, id)).toBe("NOT IN THE AUTOSAVE");
    full = false;
    mountCanvas(tab);
    expect(label(tab, id)).toBe("NOT IN THE AUTOSAVE");
    tab.getState().setSchematicName("Room again");
    expect(JSON.stringify(autosave())).toContain("NOT IN THE AUTOSAVE");
  });

  it("isn't fooled by a tab still running a version that leaves no mark", async () => {
    const tab = await tabWithFile();
    stored.set(AUTOSAVE, JSON.stringify(schematic("From an older version")));
    mountCanvas(tab);
    expect(tab.getState().schematicName).toBe("Mine");
  });
});

describe("starting up", () => {
  it("brings back another tab's unsaved work after this one only switched pages", async () => {
    const a = await tabWithFile();
    const b = await openTab();
    b.getState().importFromJSON(schematic("B unsaved")); // then closed
    mountCanvas(a);
    const reopened = await openTab();
    mountCanvas(reopened);
    expect(reopened.getState().schematicName).toBe("B unsaved");
  });

  it("works where the browser offers no crypto.randomUUID (plain http)", async () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const tab = await tabWithFile();
    const other = await openTab();
    other.getState().newSchematic();
    mountCanvas(tab);
    expect(tab.getState().schematicName).toBe("Mine");
    tab.getState().addToast("One", "info");
    tab.getState().addToast("Two", "info");
    expect(new Set(tab.getState().toasts.map((t) => t.id)).size).toBe(2);
  });

  it("the first-visit demo counts as a newly opened schematic", async () => {
    const tab = await openTab();
    const { docSeq } = tab.getState();
    expect(mountCanvas(tab)).toBe(false);
    await vi.waitFor(() => expect(tab.getState().isDemo).toBe(true));
    expect(tab.getState().docSeq).toBe(docSeq + 1);
  });

  it("loads an autosave that has no mark, and treats it as this tab's from then on", async () => {
    stored.set(AUTOSAVE, JSON.stringify(schematic("Older version")));
    const tab = await openTab();
    expect(mountCanvas(tab)).toBe(true);
    expect(tab.getState().schematicName).toBe("Older version");
    writes = 0;
    mountCanvas(tab);
    expect(writes).toBe(0);
    expect(tab.getState().schematicName).toBe("Older version");
  });

  it("a new tab takes the last saved schematic with its own cloud link and no file", async () => {
    const mine = await tabWithFile();
    mine.getState().setCloudSchematicId("mine-cloud");
    const other = await openTab();
    other.getState().importFromJSON(schematic("Other"));

    let reloaded = await openTab();
    mountCanvas(reloaded);
    expect(reloaded.getState()).toMatchObject({ schematicName: "Other", cloudSchematicId: null, fileHandle: null });

    other.getState().setCloudSchematicId("other-cloud");
    reloaded = await openTab();
    mountCanvas(reloaded);
    expect(reloaded.getState()).toMatchObject({ schematicName: "Other", cloudSchematicId: "other-cloud", fileHandle: null });
  });
});

describe("reloading the page", () => {
  /** A browser tab: its sessionStorage outlives a reload and no other tab sees it. */
  function browserTab() {
    const session = new Map<string, string>();
    let sessionFull = false;
    const storage = {
      getItem: (k: string) => session.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (sessionFull) throw new Error("QuotaExceededError");
        session.set(k, v);
      },
      removeItem: (k: string) => void session.delete(k),
    };
    return {
      session,
      fill: () => { sessionFull = true; },
      /** Open or reload the page in this tab. */
      load: async () => {
        vi.stubGlobal("sessionStorage", storage);
        const tab = await openTab();
        mountCanvas(tab);
        return tab;
      },
      /** Make this the tab whose code runs next. */
      focus: () => vi.stubGlobal("sessionStorage", storage),
    };
  }

  async function twoTabs() {
    stored.set(AUTOSAVE, JSON.stringify(schematic("Start")));
    const tabA = browserTab(), tabB = browserTab();
    const a = await tabA.load();
    a.getState().importFromJSON(schematic("A"));
    a.getState().setCloudSchematicId("a-cloud");
    const b = await tabB.load();
    expect(b.getState().schematicName).toBe("A"); // a new tab starts from the last save
    b.getState().importFromJSON(schematic("B"));
    return { tabA, tabB };
  }

  it("brings back the tab's own schematic and cloud link, and leaves the other's autosave alone", async () => {
    const { tabA, tabB } = await twoTabs();
    const a = await tabA.load();
    expect(a.getState()).toMatchObject({ schematicName: "A", cloudSchematicId: "a-cloud" });
    expect(autosave().name).toBe("B");
    mountCanvas(a); // back from the Racks page
    expect(a.getState().schematicName).toBe("A");
    const b = await tabB.load();
    expect(b.getState()).toMatchObject({ schematicName: "B", cloudSchematicId: null });
  });

  it.each(["the same open document", "the same cloud schematic"])("takes over newer work on %s from another tab", async (how) => {
    stored.set(AUTOSAVE, JSON.stringify(schematic("Start")));
    const tabA = browserTab(), tabB = browserTab();
    const a = await tabA.load();
    a.getState().importFromJSON(schematic("X"));
    a.getState().setCloudSchematicId("x-cloud");
    const b = await tabB.load();
    if (how === "the same cloud schematic") b.getState().importFromJSON(schematic("X"));
    b.getState().setCloudSchematicId("x-cloud");
    await new Promise((r) => setTimeout(r, 5));
    b.getState().setSchematicName("X, hours later");

    const reloaded = await tabA.load();
    expect(reloaded.getState()).toMatchObject({ schematicName: "X, hours later", cloudSchematicId: "x-cloud" });
    reloaded.getState().setCurrency("EUR");
    expect(autosave().name).toBe("X, hours later");
  });

  it("does so too when both tabs started from an autosave of an older version", async () => {
    stored.set(AUTOSAVE, JSON.stringify(schematic("Old version")));
    const tabA = browserTab(), tabB = browserTab();
    await tabA.load();
    (await tabB.load()).getState().setSchematicName("Newer");
    expect((await tabA.load()).getState().schematicName).toBe("Newer");
  });

  it("keeps this tab's newer changes over the other tab's older ones", async () => {
    stored.set(AUTOSAVE, JSON.stringify(schematic("Start")));
    const tabA = browserTab(), tabB = browserTab();
    const a = await tabA.load();
    const b = await tabB.load();
    b.getState().setSchematicName("From B");
    await new Promise((r) => setTimeout(r, 5));
    tabA.focus();
    a.getState().setSchematicName("From A");
    expect((await tabA.load()).getState().schematicName).toBe("From A");
  });

  it("opens the shared autosave when only the tab's own copy is damaged, and sets that aside", async () => {
    stored.set(AUTOSAVE, JSON.stringify(schematic("Good")));
    const tab = browserTab();
    await tab.load();
    tab.session.set("easyschematic-autosave-tab", "{damaged");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await tab.load();
    quiet.mockRestore();
    expect(s.getState().schematicName).toBe("Good");
    expect(s.getState().toasts).toEqual([]);
    expect(tab.session.get("easyschematic-autosave-tab-unreadable")).toBe("{damaged");
  });

  it("keeps the save stamp out of schematic files", async () => {
    const { tabA } = await twoTabs();
    const a = await tabA.load();
    expect(a.getState().exportToJSON()).not.toHaveProperty("autosave");
  });

  it("also in a tab that only looked at the schematic", async () => {
    stored.set(AUTOSAVE, JSON.stringify(schematic("Looked at")));
    const viewer = browserTab(), other = browserTab();
    await viewer.load();
    (await other.load()).getState().importFromJSON(schematic("Other"));
    viewer.focus();
    expect((await viewer.load()).getState().schematicName).toBe("Looked at");
  });

  it("uses the shared autosave, not an old copy, once the schematic is too big for the tab's own", async () => {
    stored.set(AUTOSAVE, JSON.stringify(schematic("Old")));
    const tab = browserTab();
    const s = await tab.load();
    tab.fill();
    s.getState().setSchematicName("Newer");
    expect((await tab.load()).getState().schematicName).toBe("Newer");
  });

  it("keeps work the shared autosave had no room for", async () => {
    stored.set(AUTOSAVE, JSON.stringify(schematic("Old")));
    const tab = browserTab();
    const s = await tab.load();
    full = true;
    s.getState().setSchematicName("Newer");
    expect(autosave().name).toBe("Old");
    expect((await tab.load()).getState().schematicName).toBe("Newer");
  });
});

it("keeps the mark out of the schematic", async () => {
  const tab = await tabWithFile();
  const id = stored.get(WRITER)!.split(":")[0];
  expect(id.length).toBeGreaterThan(10);
  expect(stored.get(AUTOSAVE)).not.toContain(id);
  expect(JSON.stringify(tab.getState().exportToJSON())).not.toContain(id);
});
