import { beforeEach, describe, expect, it, vi } from "vitest";
import { importSummary, mergeTemplates, replacePrompt } from "../templateMerge";
import { parseJsonImport } from "../import/parseJson";
import type { DeviceTemplate } from "../types";

const tpl = (id: string | undefined, label: string, extra: object = {}) =>
  ({ id, label, deviceType: "converter", ports: [{ id: "p1", label: "In" }], ...extra }) as unknown as DeviceTemplate;
const labels = (ts: DeviceTemplate[]) => ts.map((t) => t.label);

describe("mergeTemplates", () => {
  const mine = [tpl("a", "A"), tpl("b", "B"), tpl("c", "C")];

  it("leaves existing devices alone unless told to replace, but counts the ones that differ", () => {
    const { merged, counts } = mergeTemplates(mine, [tpl("b", "B edited"), tpl("c", "C"), tpl("d", "D")], false);
    expect(labels(merged)).toEqual(["A", "B", "C", "D"]);
    expect(counts).toEqual({ added: 1, changed: 1, unchanged: 1 });
  });

  it("replaces in place, so the library keeps its order", () => {
    const { merged } = mergeTemplates(mine, [tpl("d", "D"), tpl("b", "B edited")], true);
    expect(labels(merged)).toEqual(["A", "B edited", "C", "D"]);
  });

  it("doesn't call a device changed over key order or an undefined field", () => {
    const same = { ports: [{ label: "In", id: "p1" }], deviceType: "converter", label: "A", id: "a", notes: undefined } as unknown as DeviceTemplate;
    expect(mergeTemplates(mine, [same], true).counts).toEqual({ added: 0, changed: 0, unchanged: 1 });
  });

  it("sees a change inside a port and in the order of ports", () => {
    const two = tpl("a", "A", { ports: [{ id: "1" }, { id: "2" }] });
    expect(mergeTemplates([two], [tpl("a", "A", { ports: [{ id: "2" }, { id: "1" }] })], false).counts.changed).toBe(1);
  });

  it("adds an id once when the import has it twice, using the later one", () => {
    const { merged, counts } = mergeTemplates([], [tpl("x", "old"), tpl("x", "new")], false);
    expect(labels(merged)).toEqual(["new"]);
    expect(counts.added).toBe(1);
  });

  it("keeps devices without an id apart, though they share a device type", () => {
    const file = [tpl(undefined, "One"), tpl(undefined, "Two"), tpl(undefined, "Three")];
    const library = mergeTemplates([], file, false).merged;
    expect(labels(library)).toEqual(["One", "Two", "Three"]);
    expect(new Set(library.map((t) => t.id)).size).toBe(3);

    const again = mergeTemplates(library, file, true);
    expect(again.counts).toEqual({ added: 0, changed: 0, unchanged: 3 });
    expect(again.merged).toEqual(library);
    const four = mergeTemplates(library, [...file, tpl(undefined, "Four")], true);
    expect(four.counts).toEqual({ added: 1, changed: 0, unchanged: 3 });
    expect(labels(four.merged)).toEqual(["One", "Two", "Three", "Four"]);
  });

  it("never replaces library devices that have no id themselves", () => {
    const library = [tpl(undefined, "One"), tpl(undefined, "Two")];
    expect(labels(mergeTemplates(library, [tpl(undefined, "Two edited")], true).merged)).toEqual(["One", "Two", "Two edited"]);
  });

  it("matches an old archive that has the id in the device type", () => {
    const old = tpl(undefined, "Edited", { deviceType: "custom-1" });
    const { merged, counts } = mergeTemplates([tpl("custom-1", "Mine", { deviceType: "custom-1" })], [old], true);
    expect(counts).toEqual({ added: 0, changed: 1, unchanged: 0 });
    expect(merged).toEqual([{ ...old, id: "custom-1", version: 1 }]);
  });

  it("doesn't see a change in ids the importer makes up on every read", () => {
    const text = JSON.stringify({ id: "mine", label: "Box", deviceType: "converter", ports: [{ label: "IN", signalType: "hdmi", direction: "input" }], slots: [{ label: "S", slotFamily: "f" }] });
    const read = () => parseJsonImport(text).templates[0].template;
    expect(read().ports[0].id).not.toBe(read().ports[0].id);
    expect(mergeTemplates([read()], [read()], false).counts).toEqual({ added: 0, changed: 0, unchanged: 1 });
  });
});

it("says what happened", () => {
  expect(importSummary({ added: 2, changed: 0, unchanged: 0 }, false)).toBe("Added 2 devices");
  expect(importSummary({ added: 1, changed: 3, unchanged: 4 }, true)).toBe("Added 1 device, replaced 3, 4 already up to date");
  expect(importSummary({ added: 0, changed: 1, unchanged: 0 }, false)).toBe("Kept your version of 1");
  expect(replacePrompt({ added: 1, changed: 1, unchanged: 0 }).message).toContain("The new device is added with either choice.");
});

describe("importing into the library", () => {
  let stored: Map<string, string>;
  beforeEach(() => {
    stored = new Map([["easyschematic-custom-templates", JSON.stringify([tpl("a", "A"), tpl("b", "B")])]]);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v),
      removeItem: (k: string) => void stored.delete(k), clear: () => stored.clear(), key: () => null, length: 0,
    });
    vi.resetModules();
  });
  const saved = () => labels(JSON.parse(stored.get("easyschematic-custom-templates")!) as DeviceTemplate[]);

  it("saves replacements even when nothing is new, and the preview changes nothing", async () => {
    const { useSchematicStore } = await import("../store");
    const s = useSchematicStore.getState();
    expect(s.previewTemplateImport([tpl("a", "A2")])).toEqual({ added: 0, changed: 1, unchanged: 0 });
    s.importCustomTemplates([tpl("a", "A2")]);
    expect(saved()).toEqual(["A", "B"]);
    s.importCustomTemplates([tpl("a", "A2")], undefined, true);
    expect(saved()).toEqual(["A2", "B"]);
    expect(labels(useSchematicStore.getState().customTemplates)).toEqual(["A2", "B"]);
    expect(useSchematicStore.getState().customTemplateOrder).toEqual(["a", "b"]);
  });
});
