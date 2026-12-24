/**
 * Specs set on one copy (a U height from the rack, a cost, a power draw) through a template
 * update: the rule port names follow (#473), and what the user is told when a height the
 * template raises no longer fits in the rack.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "../testSchematic/schematic.json";
import { useSchematicStore } from "../store";
import { getTemplateDrift, syncDeviceWithTemplate } from "../templateSync";
import { rackClashMessage } from "../rackLink";
import type { DeviceData, DeviceTemplate, RackElevationPage, SchematicFile } from "../types";

vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(), key: () => null, get length() { return m.size; },
  };
});

const OLD = {
  manufacturer: "Acme", modelNumber: "A1", heightMm: 88.9, widthMm: 482.6, depthMm: 400, weightKg: 9,
  powerDrawW: 100, powerCapacityW: 500, voltage: "120V", thermalBtuh: 341, poeBudgetW: 60, poeDrawW: 12, unitCost: 900,
};
type Specs = Partial<Record<keyof typeof OLD, string | number>>;
const FIELDS = Object.keys(OLD) as (keyof typeof OLD)[];
const other = (f: keyof typeof OLD, n: number) => (typeof OLD[f] === "number" ? (OLD[f] as number) + n : `${OLD[f]} ${n}`);
const tpl = (version: number, specs: Specs): DeviceTemplate =>
  ({ id: "user-amp", label: "User Amp", deviceType: "amplifier", version, ports: [], ...specs }) as DeviceTemplate;
const copy = (specs: Specs, templateVersion: number | undefined = 1): DeviceData =>
  ({ label: "Amp", deviceType: "amplifier", ports: [], templateId: "user-amp", templateVersion, ...specs }) as DeviceData;
const without = (f: keyof typeof OLD): Specs => { const { [f]: _f, ...rest } = OLD; return rest; };

describe("specs, previous template known (Update User Template, Update as Custom)", () => {
  const update = (device: Specs, next: Specs, version: number | undefined = 1, previous: Specs = OLD) =>
    syncDeviceWithTemplate(copy(device, version), tpl(3, next), "n", [], tpl(1, previous), true);
  const get = (r: ReturnType<typeof update>, f: string) => (r.updatedData as unknown as Record<string, unknown>)[f];

  it.each(FIELDS)("%s", (f) => {
    const mine = other(f, 1), changed = other(f, 2);
    // Set on this copy: stays, whether or not the template changed it.
    for (const next of [OLD, { ...OLD, [f]: changed }, without(f)]) {
      const r = update({ ...OLD, [f]: mine }, next);
      expect(get(r, f)).toBe(mine);
      expect(r.preview.specsKept).toEqual([{ field: f, value: mine }]);
      expect(r.preview.factualChanges).toEqual([]);
    }
    // Not touched on this copy: follows the template, also when the template drops it.
    expect(get(update(OLD, { ...OLD, [f]: changed }), f)).toBe(changed);
    expect(get(update(OLD, without(f)), f)).toBeUndefined();
    // Blank on this copy, whatever its version: filled in, as it may never have had the value.
    expect(get(update(without(f), OLD), f)).toBe(OLD[f]);
    expect(get(update(without(f), OLD, 0), f)).toBe(OLD[f]);
    expect(get(update({ ...OLD, [f]: mine }, OLD, 0), f)).toBe(mine);
    // First stated by this update: only a copy without a value takes it.
    expect(get(update(without(f), OLD, 1, without(f)), f)).toBe(OLD[f]);
    expect(get(update({ ...OLD, [f]: mine }, OLD, 1, without(f)), f)).toBe(mine);
  });

  it("a value set on the copy that the template now has too is not reported as kept", () => {
    const r = update({ ...OLD, heightMm: 44.45 }, { ...OLD, heightMm: 44.45 });
    expect(r.updatedData.heightMm).toBe(44.45);
    expect(r.preview).toMatchObject({ specsKept: [], factualChanges: [] });
  });
});

describe("specs, previous template not known", () => {
  it.each(FIELDS)("the notice lists the change to %s before Update", (f) => {
    const { preview } = syncDeviceWithTemplate(copy({ ...OLD, [f]: other(f, 1) }), tpl(2, OLD), "n", []);
    expect(preview.factualChanges).toEqual([{ field: f, before: other(f, 1), after: OLD[f] }]);
  });

  it.each(FIELDS)("%s stays when no preview is shown (Update as Custom after the template was deleted)", (f) => {
    const r = syncDeviceWithTemplate(copy({ ...OLD, [f]: other(f, 1) }), tpl(2, OLD), "n", [], undefined, true);
    expect((r.updatedData as unknown as Record<string, unknown>)[f]).toBe(other(f, 1));
    expect(r.preview.specsKept).toEqual([{ field: f, value: other(f, 1) }]);
  });
});

describe("U heights set in the rack", () => {
  const PAGE = "rackpage-1";
  const st = () => useSchematicStore.getState();
  const data = (id: string) => st().nodes.find((n) => n.id === id)!.data as DeviceData;
  const page = () => st().pages.find((p) => p.id === PAGE) as RackElevationPage;
  const amp = (version: number, heightMm: number, outs = 0): DeviceTemplate => ({
    id: "user-amp", label: "User Amp", deviceType: "amplifier", heightMm, version,
    ports: Array.from({ length: 1 + outs }, (_, i) => (
      { id: `p${i}`, label: `P${i}`, signalType: "analog-audio", direction: i ? "output" : "input", connectorType: "xlr-3" })),
  }) as DeviceTemplate;

  function place(t: DeviceTemplate, u?: number): string {
    const ids = new Set(st().nodes.map((n) => n.id));
    st().addDevice(t, { x: 0, y: 2000 });
    const id = st().nodes.find((n) => !ids.has(n.id))!.id;
    if (u) st().addPlacementSmart(PAGE, page().racks[0].id, id, u, "front");
    return id;
  }
  const placement = (id: string) => page().placements.find((p) => p.deviceNodeId === id)!;
  /** Update User Template from `id`, as the editor saves it. */
  function updateTemplate(id: string, prev: DeviceTemplate, next: DeviceTemplate) {
    st().updateCustomTemplate("user-amp", next);
    return st().updateDeviceAndInstances(id, { ...data(id), heightMm: next.heightMm, templateVersion: next.version }, "user-amp", next, prev);
  }

  /** The reviewer's case: a third copy is edited; A and B were set to 1U at U14 and U15. */
  function twoAmpsAt1U(v1: DeviceTemplate) {
    st().addCustomTemplate(v1);
    const edited = place(v1), a = place(v1, 14), b = place(v1, 20);
    expect(st().setRackedDeviceHeight(PAGE, placement(a).id, 1)).toEqual({ ok: true });
    expect(st().setRackedDeviceHeight(PAGE, placement(b).id, 1)).toEqual({ ok: true });
    st().updateRackPlacement(PAGE, placement(b).id, { uPosition: 15 });
    expect([placement(a).uPosition, placement(b).uPosition]).toEqual([14, 15]);
    return { edited, a, b };
  }

  beforeEach(() => { localStorage.clear(); st().importFromJSON(structuredClone(fixture) as unknown as SchematicFile); });

  it("a port added to the template leaves both at 1U; one undo takes the update back", () => {
    const v1 = amp(1, 88.9), v2 = amp(2, 88.9, 1);
    const { edited, a, b } = twoAmpsAt1U(v1);
    const undoSize = st().undoSize;
    expect(updateTemplate(edited, v1, v2)).toMatchObject({ updated: 2, rackClashes: [] });
    for (const id of [a, b]) {
      expect(data(id)).toMatchObject({ heightMm: 44.45, templateVersion: 2 });
      expect(data(id).ports).toHaveLength(2);
    }
    expect(st().undoSize).toBe(undoSize + 1);
    st().undo();
    for (const id of [a, b]) {
      expect(data(id)).toMatchObject({ heightMm: 44.45, templateVersion: 1 });
      expect(data(id).ports).toHaveLength(1);
    }
  });

  it("a height the template raises is applied, the clash is named and nothing moves; one undo reverts it", () => {
    const v1 = amp(1, 44.45), v2 = amp(2, 88.9);
    st().addCustomTemplate(v1);
    const edited = place(v1), a = place(v1, 14), b = place(v1, 15), top = place(v1, page().racks[0].heightU);
    const before = structuredClone(page().placements);
    const { rackClashes } = updateTemplate(edited, v1, v2);
    const rack = page().racks[0];
    expect(rackClashes).toEqual([
      `${data(a).label} at 2U needs U15 in ${rack.label}, which is taken`,
      `${data(top).label} at 2U goes past the top of ${rack.label}`,
    ]);
    expect([a, b, top].map((id) => data(id).heightMm)).toEqual([88.9, 88.9, 88.9]);
    expect(page().placements).toEqual(before);
    st().undo();
    expect([a, b, top].map((id) => data(id).heightMm)).toEqual([44.45, 44.45, 44.45]);
  });

  it("the edited device is checked too, and a device that fits raises nothing", () => {
    const v1 = amp(1, 44.45), v2 = amp(2, 88.9);
    st().addCustomTemplate(v1);
    const edited = place(v1, 14), b = place(v1, 15);
    expect(updateTemplate(edited, v1, v2).rackClashes).toHaveLength(1);
    st().undo();
    st().updateRackPlacement(PAGE, placement(b).id, { uPosition: 17 });
    expect(updateTemplate(edited, v1, v2).rackClashes).toEqual([]);
  });

  it("the notice: the height is a listed change, and Update is one undo step", () => {
    const v1 = amp(1, 88.9), v2 = amp(2, 88.9, 1);
    const { a } = twoAmpsAt1U(v1);
    st().updateCustomTemplate("user-amp", v2);
    expect(getTemplateDrift(data(a), st().customTemplates)).not.toBeNull();
    const undoSize = st().undoSize;
    expect(st().syncDeviceFromTemplate(a)!.preview.factualChanges).toEqual([{ field: "heightMm", before: 44.45, after: 88.9 }]);
    expect(st().undoSize).toBe(undoSize + 1);
    st().undo();
    expect(data(a).heightMm).toBe(44.45);
  });

  it("the message names at most three devices", () => {
    expect(rackClashMessage([])).toBeNull();
    expect(rackClashMessage(["a", "b", "c", "d"])).toBe("The new height doesn't fit in the rack, and nothing was moved: a; b; c; and 1 more");
  });
});
