/** Replacing a library device by import can also update the ones on the open schematic. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeviceData, DeviceTemplate } from "../types";

type Store = typeof import("../store")["useSchematicStore"];
let store: Store;
const port = (id: string, label: string, direction = "output") => ({ id, label, signalType: "hdmi", connectorType: "hdmi", direction });
const box = (extra: object = {}) => ({
  id: "custom-1", label: "Test Box", deviceType: "converter", version: 1, unitCost: 10,
  ports: [port("out", "OUT"), port("in", "IN", "input")], ...extra,
}) as unknown as DeviceTemplate;
const S = () => store.getState();
const devices = () => S().nodes.filter((n) => n.type === "device").map((n) => ({ id: n.id, ...(n.data as DeviceData) }));
const names = () => devices().map((d) => d.label).sort();
const replaceWith = (...t: DeviceTemplate[]) => S().importCustomTemplates(t, undefined, true);

beforeEach(async () => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k), clear: () => stored.clear(), key: () => null, length: 0,
  });
  vi.resetModules();
  store = (await import("../store")).useSchematicStore;
  S().newSchematic();
  S().addCustomTemplate(box());
  S().addDevice(box(), { x: 0, y: 0 });
});

describe("after replacing a library device that is on the schematic", () => {
  it("changes nothing on the schematic until told to", () => {
    const before = S().nodes;
    replaceWith(box({ label: "Test Box v2" }));
    expect(S().pendingPlacedUpdate?.count).toBe(1);
    expect(S().nodes).toBe(before);
    S().dismissPlacedUpdate();
    expect(names()).toEqual(["Test Box"]);
    expect(S().pendingPlacedUpdate).toBeNull();
  });

  it("gives the new name to devices that had the old one, numbers included, and to reports", () => {
    S().addDevice(box(), { x: 0, y: 400 });
    expect(names()).toEqual(["Test Box 1", "Test Box 2"]);
    replaceWith(box({ label: "Test Box v2" }));
    expect(S().confirmPlacedUpdate().updated).toBe(2);
    expect(names()).toEqual(["Test Box v2 1", "Test Box v2 2"]);
    expect(devices().map((d) => d.model)).toEqual(["Test Box v2", "Test Box v2"]);
  });

  it("keeps a name and a cost the user set on the device", () => {
    const [d] = devices();
    S().updateDeviceLabel(d.id, "Producer");
    S().patchDeviceData(d.id, { unitCost: 99 });
    replaceWith(box({ label: "Test Box v2", unitCost: 20 }));
    S().confirmPlacedUpdate();
    expect(devices()[0]).toMatchObject({ label: "Producer", model: "Test Box v2", unitCost: 99, templateVersion: 2 });
  });

  it("updates ports, keeps the cable on, and comes back with one undo", () => {
    S().addDevice(box(), { x: 600, y: 0 });
    const [a, b] = devices();
    S().onConnect({ source: a.id, sourceHandle: a.ports[0].id, target: b.id, targetHandle: b.ports[1].id });
    expect(S().edges).toHaveLength(1);
    const edges = JSON.stringify(S().edges.map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle]));
    const before = JSON.stringify(devices());
    replaceWith(box({ label: "Test Box v2", unitCost: 20, ports: [port("out", "MAIN OUT"), port("in", "IN", "input"), port("x", "EXTRA")] }));
    S().confirmPlacedUpdate();
    expect(devices().map((d) => d.ports.map((p) => p.label))).toEqual([["MAIN OUT", "IN", "EXTRA"], ["MAIN OUT", "IN", "EXTRA"]]);
    expect(devices().map((d) => d.unitCost)).toEqual([20, 20]);
    expect(JSON.stringify(S().edges.map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle]))).toBe(edges);
    S().undo();
    expect(JSON.stringify(devices())).toBe(before);
    S().redo();
    expect(names()).toEqual(["Test Box v2 1", "Test Box v2 2"]);
  });

  it("updates several replaced devices in one undo step and leaves others alone", () => {
    const other = box({ id: "custom-2", label: "Other" }), third = box({ id: "custom-3", label: "Third" });
    S().addCustomTemplate(other);
    S().addDevice(other, { x: 0, y: 400 });
    S().addDevice(third, { x: 0, y: 800 });
    replaceWith(box({ label: "Test Box v2" }), box({ id: "custom-2", label: "Other v2" }));
    expect(S().confirmPlacedUpdate().updated).toBe(2);
    expect(names()).toEqual(["Other v2", "Test Box v2", "Third"]);
    S().undo();
    expect(names()).toEqual(["Other", "Test Box", "Third"]);
  });

  it("left as it is, the device is offered the update in the device editor", async () => {
    const { getTemplateDrift } = await import("../templateSync");
    expect(getTemplateDrift(devices()[0], S().customTemplates)).toBeNull();
    replaceWith(box({ unitCost: 20 }));
    S().dismissPlacedUpdate();
    expect(getTemplateDrift(devices()[0], S().customTemplates)).toMatchObject({ deviceVersion: 1, currentVersion: 2 });
  });

  it("keeps cables on their ports when the file gives no port ids", async () => {
    const { parseJsonImport } = await import("../import/parseJson");
    const read = (unitCost: number) => parseJsonImport(JSON.stringify({
      id: "my-box", label: "My Box", deviceType: "converter", manufacturer: "Generic", unitCost,
      ports: [{ label: "OUT", signalType: "hdmi", direction: "output" }, { label: "IN", signalType: "hdmi", direction: "input" }],
    })).templates[0].template;
    S().newSchematic();
    S().importCustomTemplates([read(10)]);
    const mine = () => S().customTemplates.find((t) => t.id === "my-box")!;
    S().addDevice(mine(), { x: 0, y: 0 });
    S().addDevice(mine(), { x: 600, y: 0 });
    const [a, b] = devices();
    S().onConnect({ source: a.id, sourceHandle: a.ports[0].id, target: b.id, targetHandle: b.ports[1].id });
    expect(S().edges).toHaveLength(1);
    const ids = devices().map((d) => d.ports.map((p) => p.id));
    replaceWith(read(20));
    const { kept } = S().confirmPlacedUpdate();
    expect(kept).toEqual([]);
    expect(devices().map((d) => d.ports.map((p) => p.id))).toEqual(ids);
    expect(devices().map((d) => d.unitCost)).toEqual([20, 20]);
  });

  it("catches up a device that missed an earlier replacement, and says what it couldn't settle", async () => {
    const { getTemplateDrift } = await import("../templateSync");
    replaceWith(box({ label: "Test Box v2", unitCost: 20 }));
    S().dismissPlacedUpdate();
    replaceWith(box({ label: "Test Box v3", unitCost: 30 }));
    expect(S().confirmPlacedUpdate()).toMatchObject({ updated: 1, toReview: 1 });
    // The name is certain. Whether the cost of 10 was the template's or the user's isn't.
    expect(devices()[0]).toMatchObject({ label: "Test Box v3", model: "Test Box v3", unitCost: 10 });
    expect(getTemplateDrift(devices()[0], S().customTemplates)).not.toBeNull();
    S().syncDeviceFromTemplate(devices()[0].id);
    expect(devices()[0]).toMatchObject({ unitCost: 30, templateVersion: 3 });
  });

  it("catches up the name alone without leaving anything to review", () => {
    replaceWith(box({ label: "Test Box v2" }));
    S().dismissPlacedUpdate();
    replaceWith(box({ label: "Test Box v3" }));
    expect(S().confirmPlacedUpdate()).toMatchObject({ updated: 1, toReview: 0 });
    expect(devices()[0]).toMatchObject({ label: "Test Box v3", templateVersion: 3 });
  });

  it("doesn't ask when the update would change nothing on the device", () => {
    replaceWith(box({ color: "#123456" }));
    expect(S().customTemplates[0].color).toBe("#123456");
    expect(S().pendingPlacedUpdate).toBeNull();
  });

  it("leaves built-in devices alone when the user's device has the same id", async () => {
    const { DEVICE_TEMPLATES } = await import("../deviceLibrary");
    const builtIn = DEVICE_TEMPLATES.find((t) => t.id && t.ports.length > 1)!;
    S().addCustomTemplate(box({ id: builtIn.id }));
    S().addDevice(builtIn, { x: 0, y: 600 });
    replaceWith(box({ id: builtIn.id, label: "Mine v2" }));
    expect(S().pendingPlacedUpdate).toBeNull();
  });

  it("doesn't see the same file as different again because the version went up", () => {
    replaceWith(box({ label: "Test Box v2" }));
    expect(S().previewTemplateImport([box({ label: "Test Box v2" })])).toEqual({ added: 0, changed: 0, unchanged: 1 });
  });

  it("doesn't ask when none are on the schematic, or act on another one opened meanwhile", () => {
    replaceWith(box({ label: "Test Box v2" }));
    S().newSchematic();
    S().addDevice(box(), { x: 0, y: 0 });
    expect(S().confirmPlacedUpdate().updated).toBe(0);
    expect(names()).toEqual(["Test Box"]);
    S().newSchematic();
    replaceWith(box({ label: "Test Box v3" }));
    expect(S().pendingPlacedUpdate).toBeNull();
  });
});
