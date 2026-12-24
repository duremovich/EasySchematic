import { beforeEach, describe, expect, it, vi } from "vitest";
import { annotationSize, parseShapeSize } from "../annotationSize";
import { useSchematicStore } from "../store";
import type { AnnotationNode, SchematicFile, SchematicNode } from "../types";

/** The store clears its preference keys when it opens a file. */
const memory = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, v),
  removeItem: (k: string) => void memory.delete(k),
});

const shape = (extra: object = {}) =>
  ({ id: "annotation-1", type: "annotation", position: { x: 40, y: 56 }, style: { width: 200, height: 100 }, data: { shape: "rectangle" }, ...extra }) as unknown as AnnotationNode;

describe("parseShapeSize (#496)", () => {
  it("reads whole and decimal pixels", () => {
    expect(parseShapeSize("480", " 270.5 ")).toEqual({ width: 480, height: 270.5 });
  });
  it.each([["", "100"], ["abc", "100"], ["0", "100"], ["-300", "100"], ["59", "100"], ["200", "39"], ["1e9", "100"], ["Infinity", "100"]])(
    "refuses %j × %j",
    (w, h) => expect(parseShapeSize(w, h)).toHaveProperty("error"),
  );
});

describe("annotationSize", () => {
  it("shows the size on the canvas: a drag-resize wins over the created size", () => {
    expect(annotationSize(shape())).toEqual({ width: 200, height: 100 });
    expect(annotationSize(shape({ width: 320.456, height: 90 }))).toEqual({ width: 320.46, height: 90 });
  });
});

describe("updateAnnotation with a size", () => {
  const current = () => useSchematicStore.getState().nodes[0] as AnnotationNode;
  beforeEach(() => {
    useSchematicStore.getState().newSchematic();
    useSchematicStore.setState({ nodes: [shape({ width: 210, height: 110 }) as SchematicNode], edges: [] });
  });

  it("resizes from the top-left corner in one undo step", () => {
    const s = useSchematicStore.getState();
    const undoSize = s.undoSize;
    s.updateAnnotation("annotation-1", { label: "LED wall" }, { width: 500, height: 280 });
    expect(annotationSize(current())).toEqual({ width: 500, height: 280 });
    expect(current().position).toEqual({ x: 40, y: 56 });
    expect(useSchematicStore.getState().undoSize).toBe(undoSize + 1);
    s.undo();
    expect(annotationSize(current())).toEqual({ width: 210, height: 110 });
    expect(current().data.label).toBeUndefined();
  });

  it("leaves the size alone without one, and saves it", () => {
    const s = useSchematicStore.getState();
    s.updateAnnotation("annotation-1", { label: "x" });
    expect(annotationSize(current())).toEqual({ width: 210, height: 110 });
    s.updateAnnotation("annotation-1", {}, { width: 500, height: 280 });
    const file = JSON.parse(JSON.stringify(s.exportToJSON())) as SchematicFile;
    s.newSchematic();
    s.importFromJSON(file);
    expect(annotationSize(current())).toEqual({ width: 500, height: 280 });
  });
});
