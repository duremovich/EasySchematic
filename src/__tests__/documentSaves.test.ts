/**
 * Overlapping saves: two quick saves used to write at the same time, and whichever finished
 * last won, so the older version could end up on disk. The fake file below only changes when
 * its write is closed, like the real one, and each write waits until the test lets it go.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { createSaveQueue } from "../saveQueue";
import type { SchematicFile } from "../types";

class MemStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  key() { return null; }
  get length() { return this.m.size; }
}

const api = vi.hoisted(() => ({ checkSession: vi.fn(), updateSchematicInCloud: vi.fn(), saveSchematicToCloud: vi.fn() }));
vi.mock("../templateApi", async (original) => ({ ...(await original<object>()), ...api }));

interface PendingWrite { finish: () => void; fail: (message: string) => void }

class FakeFile {
  disk = "";
  open = 0;
  maxOpen = 0;
  opened = 0;
  aborted = 0;
  writes: PendingWrite[] = [];
  /** What the file would read as; counts reads. */
  reads = 0;
  readonly name: string;
  constructor(name: string) { this.name = name; }

  /** A new handle each time, as when the same file is picked twice. */
  handle(): FileSystemFileHandle {
    const h = {
      name: this.name,
      file: this,
      isSameEntry: async (other: { file: FakeFile }) => other.file === this,
      getFile: async () => { this.reads++; return { text: async () => this.disk }; },
      createWritable: async () => {
        this.opened++;
        this.open++;
        this.maxOpen = Math.max(this.maxOpen, this.open);
        let content = "";
        return {
          write: async (text: string) => { content = text; },
          close: () => new Promise<void>((resolve, reject) => {
            this.writes.push({
              finish: () => { this.disk = content; this.open--; resolve(); },
              fail: (message) => { reject(new Error(message)); },
            });
          }),
          abort: async () => { this.aborted++; this.open--; },
        };
      },
    };
    return h as unknown as FileSystemFileHandle;
  }
  /** Name of the schematic now on disk. */
  get saved() { return this.disk ? (JSON.parse(this.disk) as { name: string }).name : null; }
}

let useSchematicStore: typeof import("../store")["useSchematicStore"];
let saves: typeof import("../documentSaves");

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  ({ useSchematicStore } = await import("../store"));
  saves = await import("../documentSaves");
});

beforeEach(() => {
  useSchematicStore.setState({ schematicName: "Start", fileHandle: null, cloudSchematicId: null, cloudSavedAt: null, toasts: [] });
  api.checkSession.mockReset().mockResolvedValue({ id: "u" });
  api.updateSchematicInCloud.mockReset();
  api.saveSchematicToCloud.mockReset();
});

afterEach(() => { vi.useRealTimers(); });

const tick = () => new Promise((r) => setTimeout(r, 0));
const rename = (schematicName: string) => useSchematicStore.setState({ schematicName });
const remember = (fileHandle: FileSystemFileHandle | null) => useSchematicStore.setState({ fileHandle });
const toasts = () => useSchematicStore.getState().toasts.map((t) => t.message);

describe("saving to a file", () => {
  it("runs one write at a time, skips to the latest, and says Saved once", async () => {
    const file = new FakeFile("A.json");
    const h = file.handle();
    remember(h);
    const results = [];
    for (const name of ["One", "Two", "Three"]) {
      rename(name);
      results.push(saves.saveToFile(h));
    }
    await tick();
    expect(file.writes).toHaveLength(1);
    file.writes[0].finish();
    await tick();
    expect(file.saved).toBe("One");
    expect(toasts().filter((t) => t.startsWith("Saved"))).toEqual([]); // the newest isn't there yet
    file.writes[1].finish();
    expect(await Promise.all(results)).toEqual([true, true, true]);
    expect(file.saved).toBe("Three");
    expect(file.opened).toBe(2);
    expect(file.maxOpen).toBe(1);
    expect(toasts()).toEqual(["Saved"]);
  });

  it("treats two handles to the same file as one file", async () => {
    const file = new FakeFile("A.json");
    rename("One");
    const first = saves.saveToFile(file.handle());
    await tick();
    const again = file.handle();
    remember(again);
    rename("Two");
    const second = saves.saveToFile(again);
    await tick();
    expect(file.opened).toBe(1);
    file.writes[0].finish();
    await tick();
    file.writes[1].finish();
    await Promise.all([first, second]);
    expect(file.saved).toBe("Two");
    expect(toasts()).toEqual(["Saved"]);
  });

  it("doesn't claim a change made during the write was saved", async () => {
    const file = new FakeFile("A.json");
    const h = file.handle();
    remember(h);
    rename("Before");
    const save = saves.saveToFile(h);
    await tick();
    rename("After");
    file.writes[0].finish();
    await save;
    expect(file.saved).toBe("Before");
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toContain("aren't in the file yet");
  });

  it("reports a failed write, keeps the old file, and lets the next save through", async () => {
    const file = new FakeFile("A.json");
    file.disk = JSON.stringify({ name: "Old" });
    const h = file.handle();
    remember(h);
    const save = saves.saveToFile(h);
    await tick();
    file.writes[0].fail("Disk full");
    expect(await save).toBe(false);
    expect(file.saved).toBe("Old");
    expect(file.aborted).toBe(1);
    expect(toasts()).toEqual(["Couldn't save to A.json. Disk full"]);

    rename("Retry");
    const retry = saves.saveToFile(h);
    await tick();
    file.writes[1].finish();
    expect(await retry).toBe(true);
    expect(file.saved).toBe("Retry");
  });

  it("says nothing more once a normal save has finished", async () => {
    vi.useFakeTimers();
    const file = new FakeFile("A.json");
    const h = file.handle();
    remember(h);
    const save = saves.saveToFile(h);
    await vi.advanceTimersByTimeAsync(10);
    file.writes[0].finish();
    await save;
    expect(toasts()).toEqual(["Saved"]);
    await vi.advanceTimersByTimeAsync(10_500);
    expect(toasts()).toEqual([]);
  });

  it("a failed write doesn't ask for a new file when a newer save is waiting", async () => {
    const file = new FakeFile("A.json");
    const h = file.handle();
    remember(h);
    const first = saves.saveToFile(h);
    await tick();
    rename("Newer");
    const second = saves.saveToFile(h);
    await tick();
    file.writes[0].fail("Busy");
    expect(await first).toBe(true);
    await tick();
    file.writes[1].finish();
    expect(await second).toBe(true);
    expect(file.saved).toBe("Newer");
    expect(toasts()).toEqual(["Couldn't save to A.json. Busy", "Saved"]);
  });

  it("Save As to another file doesn't wait for the first, and both keep their latest", async () => {
    const a = new FakeFile("A.json");
    const b = new FakeFile("B.json");
    const ha = a.handle();
    const hb = b.handle();
    remember(ha);
    rename("A1");
    const s1 = saves.saveToFile(ha);
    rename("A2");
    const s2 = saves.saveToFile(ha);
    await tick();
    remember(hb);
    rename("B");
    const s3 = saves.saveToFile(hb);
    await tick();
    b.writes[0].finish();
    await s3;
    expect(b.saved).toBe("B");
    expect(toasts().at(-1)).toBe("Saved");
    a.writes[0].finish();
    await tick();
    a.writes[1].finish();
    await Promise.all([s1, s2]);
    expect(a.saved).toBe("A2");
    expect(toasts()).toEqual(["Saved", "Saved to A.json"]);
  });

  it("opening another schematic mid-write leaves its content out of the old file", async () => {
    const a = new FakeFile("A.json");
    const h = a.handle();
    remember(h);
    rename("A1");
    const s1 = saves.saveToFile(h);
    rename("A2");
    const s2 = saves.saveToFile(h);
    await tick();
    remember(new FakeFile("Other.json").handle());
    rename("Other");
    a.writes[0].fail("Busy");
    expect(await s1).toBe(true);
    await tick();
    a.writes[1].fail("Gone");
    // True: the file now on screen must not be forgotten or saved somewhere else.
    expect(await s2).toBe(true);
    expect(toasts()).toHaveLength(2);

    remember(h);
    rename("A3");
    const s3 = saves.saveToFile(h);
    remember(null);
    rename("Other");
    await tick();
    a.writes[2].finish();
    await s3;
    expect(a.saved).toBe("A3");
  });

  it("says so when a write is still running, on every further save and after 10 seconds", async () => {
    vi.useFakeTimers();
    const file = new FakeFile("A.json");
    const h = file.handle();
    remember(h);
    const notice = "Still saving to A.json. If this doesn't finish, use Save As.";
    rename("One");
    const first = saves.saveToFile(h);
    await vi.advanceTimersByTimeAsync(9_900);
    expect(toasts()).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(toasts()).toEqual([notice]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(toasts()).toEqual([]);

    rename("Two");
    const second = saves.saveToFile(h);
    await vi.advanceTimersByTimeAsync(10);
    expect(toasts()).toEqual([notice]);
    rename("Three");
    const third = saves.saveToFile(h);
    await vi.advanceTimersByTimeAsync(10);
    expect(toasts()).toEqual([notice]);
    expect(file.opened).toBe(1);

    // Save As elsewhere works while A is stuck.
    const other = new FakeFile("B.json");
    const hb = other.handle();
    remember(hb);
    const saveAs = saves.saveToFile(hb);
    await vi.advanceTimersByTimeAsync(10);
    other.writes[0].finish();
    expect(await saveAs).toBe(true);
    expect(other.saved).toBe("Three");
    expect(toasts()).toEqual([notice, "Saved"]);

    // The stuck write settles at last: the newest content follows it.
    file.writes[0].finish();
    await vi.advanceTimersByTimeAsync(10);
    file.writes[1].finish();
    await Promise.all([first, second, third]);
    expect(file.saved).toBe("Three");
    expect(file.maxOpen).toBe(1);
    expect(toasts()).not.toContain(notice);
  });
});

describe("opening a file while saves run", () => {
  it("waits for the save still going to that file, but not for other files", async () => {
    const file = new FakeFile("A.json");
    file.disk = JSON.stringify({ name: "Old" });
    rename("New");
    const save = saves.saveToFile(file.handle());
    await tick();
    const other = new FakeFile("B.json");
    expect(await saves.prepareOpen().file(other.handle())).not.toBeNull();
    const opening = saves.prepareOpen().file(file.handle());
    await tick();
    expect(file.reads).toBe(0);
    expect(toasts()).toContain("Finishing the save to A.json before opening…");
    file.writes[0].finish();
    await save;
    const opened = await opening;
    expect(JSON.parse(await opened!.text()).name).toBe("New");
    expect(toasts()).not.toContain("Finishing the save to A.json before opening…");
  });

  it("keeps changes made during the wait instead of opening over them", async () => {
    const file = new FakeFile("A.json");
    const save = saves.saveToFile(file.handle());
    await tick();
    const opening = saves.prepareOpen().file(file.handle());
    await tick();
    rename("Edited");
    file.writes[0].finish();
    await save;
    expect(await opening).toBeNull();
    expect(toasts().at(-1)).toContain("A.json wasn't opened, because the current schematic changed");
  });

  it("stops when the save to that file fails, even if it was another schematic's", async () => {
    const file = new FakeFile("A.json");
    const h = file.handle();
    remember(h);
    const save = saves.saveToFile(h);
    await tick();
    useSchematicStore.getState().newSchematic();
    const opening = saves.prepareOpen().file(file.handle());
    await tick();
    file.writes[0].fail("Disk full");
    await save;
    expect(await opening).toBeNull();
    expect(file.reads).toBe(0);
  });

  it("stops when that save fails, and works when asked again", async () => {
    const file = new FakeFile("A.json");
    const h = file.handle();
    remember(h);
    const save = saves.saveToFile(h);
    await tick();
    const opening = saves.prepareOpen().file(file.handle());
    await tick();
    file.writes[0].fail("Disk full");
    await save;
    expect(await opening).toBeNull();
    expect(file.reads).toBe(0);
    expect(toasts().at(-1)).toContain("Nothing was opened, because saving to A.json failed");
    expect(await saves.prepareOpen().file(file.handle())).not.toBeNull();
  });

  it("stops when a save failed while the open window was showing", async () => {
    const file = new FakeFile("A.json");
    const h = file.handle();
    remember(h);
    const save = saves.saveToFile(h);
    await tick();
    const opening = saves.prepareOpen();
    file.writes[0].fail("Disk full");
    await save;
    expect(await opening.file(new FakeFile("B.json").handle())).toBeNull();
    expect(toasts().at(-1)).toContain("Nothing was opened");
  });

  it("gives up on a stuck save after 10 seconds", async () => {
    vi.useFakeTimers();
    const file = new FakeFile("A.json");
    const save = saves.saveToFile(file.handle());
    await vi.advanceTimersByTimeAsync(10);
    let result: unknown = "waiting";
    void saves.prepareOpen().file(file.handle()).then((r) => { result = r; });
    await vi.advanceTimersByTimeAsync(9_900);
    expect(result).toBe("waiting");
    await vi.advanceTimersByTimeAsync(200);
    expect(result).toBeNull();
    expect(file.reads).toBe(0);
    expect(toasts()).toEqual([expect.stringMatching(/^A\.json is still being saved, so it wasn't opened.*reload the page to open A\.json/)]);
    file.writes[0].finish();
    await save;
  });

  it("drops an open that waited while something else was opened", async () => {
    const file = new FakeFile("A.json");
    const save = saves.saveToFile(file.handle());
    await tick();
    const opening = saves.prepareOpen().file(file.handle());
    useSchematicStore.getState().newSchematic();
    await tick();
    file.writes[0].finish();
    await save;
    expect(await opening).toBeNull();
  });
});

describe("save queue", () => {
  it("doesn't lose a save whose place check ends after the running save has finished", async () => {
    let matched = (_: boolean) => {};
    let finishFirst = () => {};
    const written: string[] = [];
    const queue = createSaveQueue<{ n: number }, string, void>(
      () => new Promise((r) => { matched = r; }),
      (_t, content) => {
        written.push(content);
        return content === "first" ? new Promise((r) => { finishFirst = r; }) : Promise.resolve();
      },
      { slowMs: 1000, onStillSaving: () => {}, onFinished: () => {} },
    );
    const first = queue.save({ n: 1 }, "first");
    await tick();
    const second = queue.save({ n: 2 }, "second");
    await tick();
    finishFirst();
    await first;
    await tick();
    matched(true);
    expect(await second).toEqual({ status: "saved", result: undefined });
    expect(written).toEqual(["first", "second"]);
  });
});

describe("saving to an existing cloud schematic", () => {
  it("sends one update at a time and skips to the latest", async () => {
    const release: (() => void)[] = [];
    api.updateSchematicInCloud.mockImplementation((_id: string, data: { name: string }) =>
      new Promise((resolve) => release.push(() => resolve({ updated_at: data.name }))));
    useSchematicStore.setState({ cloudSchematicId: "c1" });
    const results = ["One", "Two", "Three"].map((name) => {
      rename(name);
      return saves.saveToCloud();
    });
    await tick();
    expect(release).toHaveLength(1);
    expect(toasts()).toEqual([expect.stringContaining("Still saving to the cloud")]);
    release[0]();
    await tick();
    release[1]();
    expect(await Promise.all(results)).toEqual(["superseded", "superseded", "saved"]);
    expect(api.updateSchematicInCloud.mock.calls.map((c) => (c[1] as { name: string }).name)).toEqual(["One", "Three"]);
    expect(useSchematicStore.getState().cloudSavedAt).toBe("Three");
    expect(toasts()).toEqual([]);
  });

  it("sends the schematic that was open when saving, not one opened during the session check", async () => {
    let signIn = (_: unknown) => {};
    api.checkSession.mockReturnValue(new Promise((r) => { signIn = r; }));
    api.updateSchematicInCloud.mockResolvedValue({ updated_at: "now" });
    useSchematicStore.setState({ cloudSchematicId: "c1", schematicName: "Mine" });
    const save = saves.saveToCloud();
    useSchematicStore.setState({ cloudSchematicId: "c2", schematicName: "Other" });
    signIn({ id: "u" });
    await save;
    expect(api.updateSchematicInCloud).toHaveBeenCalledWith("c1", expect.objectContaining({ name: "Mine" }));
    expect(useSchematicStore.getState().cloudSavedAt).toBeNull();
  });

  it("doesn't mark the same cloud schematic as saved once it has been loaded again", async () => {
    let finish = (_: unknown) => {};
    api.updateSchematicInCloud.mockReturnValue(new Promise((r) => { finish = r; }));
    useSchematicStore.setState({ cloudSchematicId: "c1" });
    const save = saves.saveToCloud();
    await tick();
    useSchematicStore.getState().importFromJSON(useSchematicStore.getState().exportToJSON());
    useSchematicStore.setState({ cloudSchematicId: "c1", cloudSavedAt: "loaded" });
    finish({ updated_at: "now" });
    await save;
    expect(useSchematicStore.getState().cloudSavedAt).toBe("loaded");
  });

  it("shows one message however often a signed-out save is repeated", async () => {
    api.checkSession.mockResolvedValue(null);
    useSchematicStore.setState({ cloudSchematicId: "c1", schematicName: "Show" });
    for (let i = 0; i < 3; i++) expect(await saves.saveToCloud()).toBe("signed-out");
    expect(toasts()).toHaveLength(1);
  });

  it("says pictures are the reason when they make a schematic too big for the cloud (#186)", async () => {
    api.updateSchematicInCloud.mockRejectedValue(new Error("Schematic too large (max 10 MB)"));
    useSchematicStore.setState({ cloudSchematicId: "c1", schematicName: "Show" });
    await saves.saveToCloud();
    expect(toasts()).toEqual(['Couldn\'t save "Show" to the cloud. Schematic too large (max 10 MB)']);

    useSchematicStore.setState({ toasts: [] });
    const src = `data:image/png;base64,${"A".repeat(2 * 1024 * 1024)}`;
    useSchematicStore.getState().addImage({ src, width: 100, height: 100 }, { x: 0, y: 0 });
    await saves.saveToCloud();
    expect(toasts().at(-1)).toMatch(/It is 2\.\d MB and the limit is 10 MB\. Its pictures take up 2\.0 MB\. Remove a picture, or save to a file instead\.$/);
  });

  it("reports a failure without blocking the next save", async () => {
    useSchematicStore.setState({ cloudSchematicId: "c1", schematicName: "Show" });
    api.updateSchematicInCloud.mockRejectedValueOnce(new Error("Server down")).mockResolvedValue({ updated_at: "later" });
    expect(await saves.saveToCloud()).toBe("failed");
    expect(toasts()).toEqual(['Couldn\'t save "Show" to the cloud. Server down']);
    expect(await saves.saveToCloud()).toBe("saved");
    expect(useSchematicStore.getState().cloudSavedAt).toBe("later");
  });

  it("says a queued update wasn't saved when the user signs out meanwhile", async () => {
    let finish = (_: unknown) => {};
    api.updateSchematicInCloud.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    useSchematicStore.setState({ cloudSchematicId: "c1", schematicName: "Show" });
    const first = saves.saveToCloud();
    const queued = saves.saveToCloud();
    await tick();
    api.checkSession.mockResolvedValue(null);
    finish({ updated_at: "now" });
    await first;
    expect(await queued).toBe("signed-out");
    expect(api.updateSchematicInCloud).toHaveBeenCalledTimes(1);
    expect(toasts()).toEqual([expect.stringContaining('"Show" wasn\'t saved to the cloud')]);
  });
});

describe("opening a cloud schematic while it is being updated", () => {
  let finish: (result: unknown) => void;
  let fail: (error: Error) => void;
  const load = vi.fn(async () => "loaded");
  beforeEach(() => {
    load.mockClear();
    api.updateSchematicInCloud.mockReturnValue(new Promise((res, rej) => { finish = res; fail = rej; }));
    useSchematicStore.setState({ cloudSchematicId: "c1", schematicName: "Show" });
  });
  const open = (id = "c1") => saves.prepareOpen().cloud(id, "Show", load);

  it("waits for the update, but not for other schematics", async () => {
    const save = saves.saveToCloud();
    await tick();
    expect(await open("c2")).toBe("loaded");
    load.mockClear();
    const opening = open();
    await tick();
    expect(load).not.toHaveBeenCalled();
    expect(toasts()).toEqual(['Finishing the save to "Show" before opening…']);
    finish({ updated_at: "now" });
    await save;
    expect(await opening).toBe("loaded");
  });

  it("doesn't load when the update fails, or when it is signed out", async () => {
    const opening = saves.prepareOpen();
    const save = saves.saveToCloud();
    const first = opening.cloud("c1", "Show", load);
    await tick();
    fail(new Error("Server down"));
    await save;
    expect(await first).toBeNull();
    expect(load).not.toHaveBeenCalled();
    expect(toasts().at(-1)).toContain("Nothing was opened");
    expect(await opening.cloud("c1", "Show", load)).toBe("loaded");

    load.mockClear();
    api.checkSession.mockResolvedValue(null);
    const signedOut = saves.saveToCloud();
    expect(await opening.cloud("c1", "Show", load)).toBeNull();
    await signedOut;
    expect(load).not.toHaveBeenCalled();
  });

  it("doesn't load when the update failed while the list was showing", async () => {
    const opening = saves.prepareOpen();
    const save = saves.saveToCloud();
    await tick();
    fail(new Error("Server down"));
    await save;
    expect(await opening.cloud("c1", "Show", load)).toBeNull();
    expect(toasts().at(-1)).toContain("saving to the cloud failed");
  });

  it("gives up on a stuck update, and keeps changes made during the wait", async () => {
    vi.useFakeTimers();
    const save = saves.saveToCloud();
    await vi.advanceTimersByTimeAsync(10);
    const stuck = open();
    await vi.advanceTimersByTimeAsync(10_100);
    expect(await stuck).toBeNull();
    expect(toasts().at(-1)).toContain('reload the page to open "Show"');

    const opening = open();
    await vi.advanceTimersByTimeAsync(10);
    rename("Edited");
    finish({ updated_at: "now" });
    await save;
    expect(await opening).toBeNull();
    expect(toasts().at(-1)).toContain("Your changes are still here");
  });
});

describe("the first save to the cloud", () => {
  let create: ((result: unknown) => void)[];
  beforeEach(() => {
    create = [];
    api.saveSchematicToCloud.mockImplementation(() => new Promise((r) => create.push(r)));
    api.updateSchematicInCloud.mockResolvedValue({ updated_at: "updated" });
    useSchematicStore.getState().newSchematic();
    rename("A");
  });
  const cloudId = () => useSchematicStore.getState().cloudSchematicId;
  const other = () => ({ ...useSchematicStore.getState().exportToJSON(), name: "B" }) as SchematicFile;

  it("links the schematic that started it", async () => {
    const save = saves.saveToCloud();
    await tick();
    create[0]({ id: "a1", updated_at: "now" });
    expect(await save).toBe("saved");
    expect(cloudId()).toBe("a1");
    expect(useSchematicStore.getState().cloudSavedAt).toBe("now");
  });

  // Open, share links, examples and the cloud browser all load through importFromJSON.
  it.each<[string, () => void]>([
    ["New", () => useSchematicStore.getState().newSchematic()],
    ["New from a template", () => useSchematicStore.getState().newSchematic(other())],
    ["a loaded schematic", () => useSchematicStore.getState().importFromJSON(other())],
    ["a loaded file", () => {
      useSchematicStore.getState().importFromJSON(other());
      useSchematicStore.getState().adoptLocalFile(new FakeFile("B.json").handle());
    }],
    ["another cloud schematic", () => {
      useSchematicStore.getState().importFromJSON(other());
      useSchematicStore.getState().setCloudSchematicId("b1");
    }],
    ["Save As", () => useSchematicStore.getState().adoptLocalFile(new FakeFile("B.json").handle())],
  ])("never links %s that came meanwhile", async (_what, moveOn) => {
    const save = saves.saveToCloud();
    await tick();
    moveOn();
    const linkBefore = cloudId();
    create[0]({ id: "a1", updated_at: "now" });
    expect(await save).toBe("saved");
    expect(cloudId()).toBe(linkBefore);
    expect(useSchematicStore.getState().cloudSavedAt).toBeNull();
    expect(toasts()).toContainEqual(expect.stringMatching(/^Saved "A" to the cloud as a separate copy/));

    // Saving what is open now must not touch A's copy.
    void saves.saveToCloud();
    await tick();
    expect(api.updateSchematicInCloud.mock.calls.map((c) => c[0])).not.toContain("a1");
  });

  it("still links it after a trip to the Racks tab reloads the schematic", async () => {
    useSchematicStore.getState().saveToLocalStorage();
    const save = saves.saveToCloud();
    await tick();
    const { loadSeq } = useSchematicStore.getState();
    expect(useSchematicStore.getState().loadFromLocalStorage()).toBe(true); // what coming back does
    expect(useSchematicStore.getState().loadSeq).toBe(loadSeq + 1);
    create[0]({ id: "a1", updated_at: "now" });
    await save;
    expect(cloudId()).toBe("a1");
    expect(useSchematicStore.getState().cloudSavedAt).toBe("now");
    await saves.saveToCloud();
    expect(create).toHaveLength(1);
  });

  it("still links it when its file was only forgotten after a failed save", async () => {
    remember(new FakeFile("A.json").handle());
    const save = saves.saveToCloud();
    await tick();
    remember(null);
    create[0]({ id: "a1", updated_at: "now" });
    await save;
    expect(cloudId()).toBe("a1");
    expect(useSchematicStore.getState().cloudSavedAt).toBe("now");
  });

  it("makes one copy when the first try fails and two more saves follow", async () => {
    api.saveSchematicToCloud.mockImplementationOnce(() => new Promise((_, reject) => create.push(() => reject(new Error("Down")))));
    const first = saves.saveToCloud();
    const second = saves.saveToCloud();
    await tick();
    create[0](null);
    expect(await first).toBe("failed");
    const third = saves.saveToCloud();
    await tick();
    create[1]({ id: "a1", updated_at: "now" });
    await Promise.all([second, third]);
    expect(create).toHaveLength(2);
    expect(cloudId()).toBe("a1");
  });

  it("a double click makes one copy, holding the newest content", async () => {
    const first = saves.saveToCloud();
    await tick();
    rename("A2");
    const second = saves.saveToCloud();
    await tick();
    create[0]({ id: "a1", updated_at: "now" });
    await Promise.all([first, second]);
    expect(create).toHaveLength(1);
    expect(api.updateSchematicInCloud).toHaveBeenCalledWith("a1", expect.objectContaining({ name: "A2" }));
    expect(cloudId()).toBe("a1");
  });

  it("two schematics saved at once each get their own copy", async () => {
    const a = saves.saveToCloud();
    useSchematicStore.getState().newSchematic();
    rename("B");
    const b = saves.saveToCloud();
    await tick();
    create[1]({ id: "b1", updated_at: "now" });
    await b;
    create[0]({ id: "a1", updated_at: "now" });
    await a;
    expect(cloudId()).toBe("b1");
  });
});
