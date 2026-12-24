import { beforeEach, describe, expect, it, vi } from "vitest";
import { moveNoteLayers, withNoteLayers, type NoteLayerCable, type NoteLayerMove } from "../noteLayers";
import { useSchematicStore } from "../store";
import type { NoteData, SchematicFile, SchematicNode } from "../types";

/** The store clears its preference keys when it opens a file. */
const memory = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, v),
  removeItem: (k: string) => void memory.delete(k),
});

const note = (id: string, x = 0, extra: object = {}, data: object = {}) =>
  ({ id, type: "note", position: { x, y: 0 }, style: { width: 200, height: 100 }, data: { html: "", ...data }, ...extra }) as unknown as SchematicNode;
const room = (id: string, extra: object = {}) =>
  ({ id, type: "room", position: { x: 0, y: 0 }, zIndex: -1, style: { width: 800, height: 600 }, data: { label: id }, ...extra }) as unknown as SchematicNode;

/** Notes from bottom to top as "level:id". */
function stack(nodes: SchematicNode[]): string[] {
  const rank = (n: SchematicNode) => ({ back: 0, front: 2 })[(n.data as NoteData).layer as "back" | "front"] ?? 1;
  return nodes
    .filter((n) => n.type === "note")
    .map((n, i) => ({ n, i }))
    .sort((a, b) => rank(a.n) - rank(b.n) || a.i - b.i)
    .map(({ n }) => `${["back", "mid", "front"][rank(n)]}:${n.id}`);
}
/** A cable across every note at x = 0. */
const cable: NoteLayerCable = { id: "e", zIndex: 0, source: "x", target: "y", segments: [{ x1: -50, y1: 50, x2: 400, y2: 50 }] };
const device = (id: string, x = 0) =>
  ({ id, type: "device", position: { x, y: 0 }, measured: { width: 144, height: 80 }, data: { label: id, ports: [] } }) as unknown as SchematicNode;
const run = (nodes: SchematicNode[], ids: string[], ...moves: NoteLayerMove[]) =>
  moves.reduce((ns, m) => moveNoteLayers(ns, new Set(ids), m, [cable]) ?? ns, nodes);
/** Every stack passed through by repeating a step until it is refused. */
function walk(nodes: SchematicNode[], ids: string[], move: NoteLayerMove, cables = [cable]) {
  const seen: string[][] = [];
  for (let ns = moveNoteLayers(nodes, new Set(ids), move, cables); ns; ns = moveNoteLayers(ns, new Set(ids), move, cables)) {
    seen.push(stack(ns));
    if (seen.length > 20) throw new Error("never ends");
  }
  return seen;
}

describe("moveNoteLayers (#495)", () => {
  const abc = [note("a"), note("b"), note("c")]; // all overlapping

  it("sends to back below, and brings to front above, everything on that level", () => {
    const back = run(run(abc, ["a"], "back"), ["b"], "back");
    expect(stack(back)).toEqual(["back:b", "back:a", "mid:c"]);
    const front = run(run(abc, ["a"], "front"), ["b"], "front");
    expect(stack(front)).toEqual(["mid:c", "front:a", "front:b"]);
  });

  it("steps past one overlapping note at a time, then the cables, then stops", () => {
    expect(walk(abc, ["c"], "backward")).toEqual([
      ["mid:a", "mid:c", "mid:b"],
      ["mid:c", "mid:a", "mid:b"],
      ["back:c", "mid:a", "mid:b"],
    ]);
    const ns = run(run(run(abc, ["a"], "back"), ["b"], "back"), ["c"], "back"); // c b a, all behind the cable
    expect(walk(ns, ["c"], "forward")).toEqual([
      ["back:b", "back:c", "back:a"],
      ["back:b", "back:a", "back:c"],
      ["back:b", "back:a", "mid:c"],
    ]);
  });

  it("steps over a device", () => {
    expect(walk([note("a"), device("d")], ["a"], "forward", [])).toEqual([["front:a"]]);
    expect(walk([device("d"), note("a")], ["a"], "backward", [])).toEqual([["back:a"]]);
  });

  it("skips steps that would not show, and refuses when none would", () => {
    const alone = [note("a", 5000), note("b"), device("d")];
    expect(moveNoteLayers(alone, new Set(["a"]), "forward", [cable])).toBeNull();
    expect(moveNoteLayers(alone, new Set(["a"]), "backward", [cable])).toBeNull();
    // Front to back in one step: only the cable is in the way, nothing on the default level.
    const front = run([note("a")], ["a"], "front");
    expect(stack(run(front, ["a"], "backward"))).toEqual(["back:a"]);
    // Back and front stay available, so a note can be sent back before it is dragged into place.
    expect(stack(run(alone, ["a"], "back"))).toEqual(["back:a", "mid:b"]);
  });

  it("counts a cable by where it really paints", () => {
    // Between devices in a room the canvas lifts it; with line jumps it already covers a default note.
    const hop = { ...cable, zIndex: 1 };
    expect(walk([note("a")], ["a"], "backward", [hop])).toEqual([]);
    expect(walk([note("a")], ["a"], "forward", [hop])).toEqual([["front:a"]]);
  });

  it("keeps the order of notes moved together", () => {
    for (const m of ["back", "front", "backward", "forward"] as const) {
      expect(stack(run([...abc, device("d")], ["a", "b"], m)).filter((s) => !s.endsWith("c")).map((s) => s.split(":")[1])).toEqual(["a", "b"]);
    }
    const ns = run(run(abc, ["a", "b"], "front"), ["c"], "front"); // a b c
    expect(stack(run(ns, ["a", "b"], "forward"))).toEqual(["front:c", "front:a", "front:b"]);
    for (const s of walk(abc, ["a", "b"], "forward")) expect(s.findIndex((x) => x.endsWith("a"))).toBeLessThan(s.findIndex((x) => x.endsWith("b")));
    for (const s of walk(abc, ["b", "c"], "backward")) expect(s.findIndex((x) => x.endsWith("b"))).toBeLessThan(s.findIndex((x) => x.endsWith("c")));
  });

  it("keeps that order when only one of them has something to pass", () => {
    const at = (id: string, y: number, data: object = {}) => note(id, 0, { position: { x: 0, y } }, data);
    // b overlaps x and a; a does not reach x.
    const layout = (layer: "back" | "front" | undefined, ...ids: string[]) =>
      ids.map((id) => at(id, { x: 0, b: 80, a: 160 }[id]!, layer ? { layer } : {}));
    expect(walk(layout("back", "x", "a", "b"), ["a", "b"], "backward", [])).toEqual([["back:a", "back:b", "back:x"]]);
    expect(walk(layout("front", "b", "a", "x"), ["a", "b"], "forward", [])).toEqual([["front:x", "front:b", "front:a"]]);
    // The one with nothing to pass waits instead of going behind the cables alone.
    const mid = walk(layout(undefined, "x", "b", "a"), ["a", "b"], "backward", [cable]);
    for (const s of mid) expect(s.findIndex((v) => v.endsWith(":b"))).toBeLessThan(s.findIndex((v) => v.endsWith(":a")));
  });

  it("keeps the order of the moved notes, and of the rest, in random layouts", () => {
    let seed = 1;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    let steps = 0;
    for (let round = 0; round < 1500; round++) {
      const parentId = rnd(2) ? "r" : undefined;
      let ns: SchematicNode[] = [room("r")];
      for (let i = 0; i < 7; i++) {
        const layer = [undefined, "back", "front"][rnd(3)];
        const extra = { parentId, position: { x: rnd(5) * 90, y: rnd(5) * 45 } };
        ns.push(rnd(5) ? note(`n${i}`, 0, extra, layer ? { layer } : {}) : { ...device(`d${i}`), ...extra } as SchematicNode);
      }
      const ids = ns.filter((n) => n.type === "note" && rnd(2)).map((n) => n.id);
      const move = rnd(2) ? "forward" : "backward";
      const order = (of: SchematicNode[], moved: boolean) =>
        stack(of).map((s) => s.split(":")[1]).filter((id) => ids.includes(id) === moved);
      const before = [order(ns, true), order(ns, false)];
      for (let n = 0; ; n++) {
        const next = moveNoteLayers(ns, new Set(ids), move, [cable]);
        if (!next) break;
        expect(n).toBeLessThan(30);
        ns = next;
        steps++;
        expect([order(ns, true), order(ns, false)], `round ${round}, ${move} ${ids}`).toEqual(before);
        expect(ns[0].id).toBe("r");
      }
    }
    expect(steps).toBeGreaterThan(1000);
  });

  it("returns null when the note can go no further, or is not a note", () => {
    expect(moveNoteLayers(run(abc, ["a"], "front"), new Set(["a"]), "front")).toBeNull();
    expect(moveNoteLayers(run(abc, ["a"], "front"), new Set(["a"]), "forward")).toBeNull();
    expect(moveNoteLayers(run(abc, ["a"], "back"), new Set(["a"]), "backward")).toBeNull();
    expect(moveNoteLayers([room("r")], new Set(["r"]), "back")).toBeNull();
  });

  it("only touches notes, and keeps a note after its room in the list", () => {
    const d = device("d");
    const ns = run([room("r"), note("a", 0, { parentId: "r" }), d], ["a"], "back");
    expect(ns.map((n) => n.id)).toEqual(["r", "d", "a"]);
    expect(ns[1]).toBe(d);
    // Pasted rooms come late in the list: the note goes behind the cables instead of before its room.
    const pasted = [note("b"), room("r"), note("a", 0, { parentId: "r" })];
    for (const s of ["backward", "back"] as const) {
      const ids = run(pasted, ["a"], s).map((n) => n.id);
      expect(ids.indexOf("a")).toBeGreaterThan(ids.indexOf("r"));
    }
  });
});

describe("withNoteLayers", () => {
  const zOf = (nodes: SchematicNode[], id: string) => withNoteLayers(nodes).find((n) => n.id === id)?.style?.zIndex;

  it("leaves a schematic with no layered notes exactly as it was", () => {
    const nodes = [room("r"), note("a", 0, { parentId: "r" }), note("b")];
    expect(withNoteLayers(nodes)).toBe(nodes);
  });

  it("puts a back note at its room's own level, whatever the nesting", () => {
    const back = { layer: "back" };
    const nodes = [
      room("r"), room("sub", { parentId: "r" }), room("deep", { parentId: "sub" }),
      note("top", 0, {}, back), note("in", 0, { parentId: "r" }, back),
      note("inSub", 0, { parentId: "sub" }, back), note("inDeep", 0, { parentId: "deep" }, back),
    ];
    // React Flow: rooms -1, 0, 1; cables between their devices 0, 1, 2.
    expect(["top", "in", "inSub", "inDeep"].map((id) => zOf(nodes, id))).toEqual([-1, -1, 0, 1]);
  });

  it("puts a front note above stub tags, and drops a stale z-index", () => {
    expect(zOf([note("a", 0, {}, { layer: "front" })], "a")).toBe(101);
    expect(zOf([note("a", 0, { style: { width: 200, height: 100, zIndex: -1 } })], "a")).toBeUndefined();
  });

  it("returns the same object for an unchanged note", () => {
    const nodes = [note("a", 0, {}, { layer: "back" })];
    expect(withNoteLayers([...nodes])[0]).toBe(withNoteLayers(nodes)[0]);
  });
});

describe("moveNotesInLayers in the store", () => {
  const layers = () => Object.fromEntries(useSchematicStore.getState().nodes.map((n) => [n.id, (n.data as NoteData).layer]));
  beforeEach(() => {
    useSchematicStore.getState().newSchematic();
    useSchematicStore.setState({ nodes: [note("note-1"), note("note-2")], edges: [] });
  });

  it("is one undo step, and none when nothing changes", () => {
    const s = useSchematicStore.getState();
    const size = s.undoSize;
    s.moveNotesInLayers(["note-1", "note-2"], "back");
    expect(layers()).toEqual({ "note-1": "back", "note-2": "back" });
    s.moveNotesInLayers(["note-1", "note-2"], "back");
    expect(useSchematicStore.getState().undoSize).toBe(size + 1);
    s.undo();
    expect(layers()).toEqual({ "note-1": undefined, "note-2": undefined });
    s.redo();
    expect(layers()).toEqual({ "note-1": "back", "note-2": "back" });
  });

  it("survives save and open", () => {
    const s = useSchematicStore.getState();
    s.moveNotesInLayers(["note-1"], "front");
    s.moveNotesInLayers(["note-2"], "back");
    const file = JSON.parse(JSON.stringify(s.exportToJSON())) as SchematicFile;
    s.newSchematic();
    s.importFromJSON(file);
    expect(layers()).toEqual({ "note-2": "back", "note-1": "front" });
  });
});
