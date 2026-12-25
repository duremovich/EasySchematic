import { beforeEach, describe, expect, it, vi } from "vitest";
import { putImagesIn, takeImagesOut, useCanvasImages } from "../canvasImages";
import { withNoteLayers } from "../noteLayers";
import { buildObstacles } from "../pathfinding";
import { enforceMinSpacing } from "../snapUtils";
import { findBestEnclosingRoom, useSchematicStore } from "../store";
import type { SchematicFile, SchematicNode } from "../types";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const image = (id: string, x: number, y: number, w: number, h: number, data: object = {}, extra: object = {}) =>
  ({ id, type: "image", position: { x, y }, data: { imageId: "p", ...data }, measured: { width: w, height: h }, style: { width: w, height: h }, ...extra }) as unknown as SchematicNode;
const room = (id: string, x: number, y: number, w: number, h: number) =>
  ({ id, type: "room", position: { x, y }, zIndex: -1, data: { label: id }, measured: { width: w, height: h }, style: { width: w, height: h } }) as unknown as SchematicNode;
const srcOf = (n: SchematicNode) => (n.data as { src?: string }).src;

beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  useCanvasImages.setState({ srcs: {} });
});

describe("canvas images", () => {
  it("keeps the picture out of the open drawing and puts it back when saving", () => {
    const store = useSchematicStore.getState();
    store.newSchematic();
    store.importFromJSON({ version: 1, name: "x", nodes: [image("i", 0, 0, 100, 50, { src: PNG })], edges: [] } as unknown as SchematicFile);
    const [open] = useSchematicStore.getState().nodes;
    expect(JSON.stringify(open)).not.toContain("base64");
    const saved = useSchematicStore.getState().exportToJSON();
    expect(srcOf(saved.nodes[0])).toBe(PNG);
    // The same picture under the same id, so opening the file again doesn't store it twice.
    expect(takeImagesOut(saved.nodes)[0].data).toEqual(open.data);
  });

  it("takes only pictures held in the file, never a link or a drawing with scripts", () => {
    for (const src of ["https://example.com/a.png", "data:image/svg+xml;base64,AAAA", "javascript:alert(1)", 5]) {
      const [n] = takeImagesOut([image("i", 0, 0, 10, 10, { src })]);
      expect(srcOf(n)).toBeUndefined();
      expect(srcOf(putImagesIn([n])[0])).toBeUndefined();
    }
  });

  it("belongs to a room only when all of it is inside", () => {
    const parentOf = (n: SchematicNode) => {
      const nodes = [room("r", 0, 0, 400, 300), n];
      const c = { x: n.position.x + n.measured!.width! / 2, y: n.position.y + n.measured!.height! / 2 };
      return findBestEnclosingRoom(n.id, false, c.x, c.y, nodes, new Map(nodes.map((m) => [m.id, m])))?.id;
    };
    expect(parentOf(image("small", 50, 50, 200, 100))).toBe("r");
    expect(parentOf(image("floorplan", -500, -500, 1400, 1300))).toBeUndefined();
  });

  it("paints behind rooms, or just above the room it is in", () => {
    const nodes = [room("r", 0, 0, 400, 300), image("plan", -500, -500, 1400, 1300), image("in", 10, 10, 50, 50, {}, { parentId: "r" })];
    const z = Object.fromEntries(withNoteLayers(nodes).map((n) => [n.id, n.style?.zIndex]));
    expect(z.plan).toBeLessThan(-1);
    expect(z.in).toBe(-1);
  });

  it("is no obstacle to cables or devices", () => {
    const plan = image("plan", 0, 0, 800, 600);
    expect(buildObstacles([plan], [], (n) => n.position).rects).toEqual([]);
    const device = { id: "d", type: "device", position: { x: 96, y: 96 }, data: { label: "d", deviceType: "x", ports: [] }, measured: { width: 144, height: 48 } } as unknown as SchematicNode;
    expect(enforceMinSpacing(device, [plan, device])).toBeNull();
    expect(enforceMinSpacing(plan, [plan, device])).toBeNull();
  });

  it("locks, and comes back locked", () => {
    const store = useSchematicStore.getState();
    store.newSchematic();
    store.addImage({ src: PNG, width: 100, height: 50 }, { x: 0, y: 0 });
    const id = useSchematicStore.getState().nodes[0].id;
    store.patchImage(id, { locked: true });
    expect(useSchematicStore.getState().nodes[0]).toMatchObject({ draggable: false, selectable: false, selected: false });
    const file = JSON.parse(JSON.stringify(store.exportToJSON()));
    store.importFromJSON(file);
    expect(useSchematicStore.getState().nodes[0]).toMatchObject({ draggable: false, selectable: false, data: { locked: true } });
  });
});
