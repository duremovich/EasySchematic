import { describe, expect, it } from "vitest";
import { moveNoteToLayer, syncNoteLayers } from "../noteLayers";
import type { SchematicNode } from "../types";

const node = (id: string, type: string, parentId?: string) =>
  ({ id, type, parentId, position: { x: 0, y: 0 }, data: { html: "" }, style: { width: 200 } }) as unknown as SchematicNode;
const z = (nodes: SchematicNode[], id: string) => nodes.find((n) => n.id === id)!.style?.zIndex;
const ids = (nodes: SchematicNode[]) => nodes.map((n) => n.id);

const base = [
  node("room", "room"),
  node("inner", "room", "room"),
  node("top", "note"),
  node("dev", "device", "room"),
  node("inRoom", "note", "room"),
  node("inInner", "note", "inner"),
];

describe("note layers", () => {
  it("sends a note below the cables but not below its own room", () => {
    expect(z(moveNoteToLayer(base, "top", "back"), "top")).toBe(-1);
    expect(z(moveNoteToLayer(base, "inRoom", "back"), "inRoom")).toBe(-1);
    expect(z(moveNoteToLayer(base, "inInner", "back"), "inInner")).toBe(0);
  });

  it("orders notes on a layer and keeps rooms ahead of their children", () => {
    expect(ids(moveNoteToLayer(base, "inRoom", "back"))).toEqual(["room", "inner", "inRoom", "top", "dev", "inInner"]);
    expect(ids(moveNoteToLayer(base, "top", "front")).at(-1)).toBe("top");
  });

  it("brings a note above cables and keeps its size", () => {
    const front = moveNoteToLayer(base, "top", "front").find((n) => n.id === "top")!;
    expect(front.style).toEqual({ width: 200, zIndex: 50 });
  });

  it("follows a back note into a nested room", () => {
    const moved = moveNoteToLayer(base, "inRoom", "back").map((n) =>
      n.id === "inRoom" ? { ...n, parentId: "inner" } : n) as SchematicNode[];
    expect(z(syncNoteLayers(moved), "inRoom")).toBe(0);
  });

  it("leaves everything else alone", () => {
    expect(syncNoteLayers(base)).toBe(base);
    expect(moveNoteToLayer(base, "dev", "back")).toBe(base);
  });
});
