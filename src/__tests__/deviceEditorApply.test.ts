/**
 * What the device editor writes back to the store: Apply must not drop anything the form
 * doesn't own (#450), Revert to Template / Preset must restore ports exactly (#443), and
 * Cancel after Save as User Template must still take a just-created device back off (#444).
 * Store-level, the way the editor drives it: load the form with `deviceEditorFields` /
 * `portToDraft`, then Apply through `buildEditorDeviceData` + `updateDevice`.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { buildTestSchematic } from "../testSchematic/build";
import { DEVICE_TEMPLATES } from "../deviceLibrary";
import { deviceEditorFields } from "../deviceEditorDirty";
import {
  buildEditorDeviceData,
  FORM_OWNED_FIELDS,
  portsMatchPreset,
  portsMatchTemplate,
  revertToPreset,
  revertToTemplatePorts,
  templatePortsToDrafts,
} from "../deviceEditorApply";
import {
  buildCommunityDraft,
  buildDeviceTemplate,
  buildTemplatePreset,
  portToDraft,
  relinkPortsToTemplate,
  templatePortLinks,
  type PortDraft,
  type TemplateFormValues,
} from "../deviceTemplateBuild";
import { templateIdentityPatch } from "../inventoryKey";
import { syncDeviceWithTemplate } from "../templateSync";
import { emptyHistory, recordEntry, relinkHistory, type EditorHistoryEntry } from "../deviceEditorHistory";
import type { DeviceData, DeviceTemplate, Port } from "../types";

class MemStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  key() { return null; }
  get length() { return this.m.size; }
}

let useSchematicStore: typeof import("../store")["useSchematicStore"];

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  ({ useSchematicStore } = await import("../store"));
});

beforeEach(() => {
  // New, not import: also empties canvas undo, which #444's checks count.
  useSchematicStore.getState().newSchematic(buildTestSchematic());
});

const device = (id: string) =>
  useSchematicStore.getState().nodes.find((n) => n.id === id)!.data as DeviceData;

/** Open the editor on a device, let `edit` change the form, and Apply. */
function editAndApply(
  id: string,
  edit: (f: ReturnType<typeof deviceEditorFields>) => void = () => {},
): DeviceData {
  const existing = device(id);
  const fields = deviceEditorFields(existing);
  edit(fields);
  const data = buildEditorDeviceData(existing, fields, existing.ports.map(portToDraft), existing.hiddenPorts ?? []);
  useSchematicStore.getState().updateDevice(id, data);
  return device(id);
}

// Every declared DeviceData field, so adding one to the type without deciding whether the
// editor owns it fails to compile here.
type KnownKeys<T> = keyof { [K in keyof T as string extends K ? never : K]: T[K] };

const FORM_OWNED = new Set<string>(FORM_OWNED_FIELDS);

describe("device editor Apply keeps what the form doesn't own (#450)", () => {
  it("the form-owned list matches the form", () => {
    const formKeys = Object.keys(deviceEditorFields(device("device-6")))
      .map((k) => (k === "searchTermsRaw" ? "searchTerms" : k));
    expect(new Set([...formKeys, "ports", "hiddenPorts"])).toEqual(FORM_OWNED);
  });

  it("every non-form field on a device survives an Apply", () => {
    const base = device("device-6");
    const portIds = base.ports.map((p) => p.id);
    const every: Required<Pick<DeviceData, KnownKeys<DeviceData>>> = {
      label: "Amp Rack A", shortName: "Amp", useShortName: true, wrapLabel: false, hostname: "amp-a",
      deviceType: base.deviceType, ports: base.ports, offCanvas: true, patchFlipped: true, color: "#336699",
      headerColor: "#112233", baseLabel: "Amp Rack A", model: "Amp Rack", templateId: "tpl-amp",
      templateVersion: 3, manufacturer: "Yamaha", modelNumber: "PC-D", referenceUrl: "https://example.com",
      category: "audio", showAllPorts: true, hiddenPorts: [portIds[0]], showOnlyConnectedPorts: true,
      fitWidth: true, dhcpServer: { enabled: true }, isCableAccessory: true, integratedWithCable: true,
      slots: [{ slotId: "slot-a", label: "Slot 1", slotFamily: "yamaha-my", portIds: [] }],
      powerDrawW: 400, powerCapacityW: 2000, voltage: "230V", thermalBtuh: 1365, poeBudgetW: 30,
      poeDrawW: 12, unitCost: 4999, serialNumber: "SN-1", note: "Rack 2", isSpare: true,
      procurementSource: "stock", isVenueProvided: true, heightMm: 88, widthMm: 482, depthMm: 400,
      weightKg: 12, rackForm: "full", adapterVisibility: "force-show",
      auxiliaryData: [{ text: "{{modelNumber}}", position: "footer" }], searchTerms: ["amp"],
      facePlateLayout: { positions: { [portIds[0]]: { x: 10, y: 20 } }, labels: [{ id: "l1", text: "A", x: 5, y: 5 }] },
    };
    const id = "device-6";
    useSchematicStore.getState().patchDeviceData(id, { ...every, slotFamily: "amp-frame", futureField: { kept: 1 } });
    const before = device(id);

    // Change something on the form, as a user would before Apply.
    const after = editAndApply(id, (f) => { f.note = "Rack 3"; });

    expect(after.note).toBe("Rack 3");
    for (const key of [...Object.keys(every), "slotFamily", "futureField"]) {
      if (FORM_OWNED.has(key) || key === "note") continue;
      expect.soft(after[key], key).toEqual(before[key]);
    }
    expect(after.showOnlyConnectedPorts).toBe(true);
    expect(after.facePlateLayout).toEqual(every.facePlateLayout);
    expect(after.offCanvas).toBe(true);
  });

  it("form-owned fields the user empties are still cleared", () => {
    const id = "device-6";
    useSchematicStore.getState().patchDeviceData(id, {
      shortName: "Amp", hostname: "amp-a", serialNumber: "SN-1", isSpare: true, powerCapacityW: 2000,
      hiddenPorts: ["no-such-port"], auxiliaryData: [{ text: "" }], searchTerms: ["amp"],
    });
    const after = editAndApply(id, (f) => {
      f.shortName = " ";
      f.hostname = "";
      f.serialNumber = "";
      f.isSpare = false;
      f.searchTermsRaw = "";
      f.deviceType = "amplifier";
    });
    for (const key of ["shortName", "hostname", "serialNumber", "isSpare", "hiddenPorts", "auxiliaryData", "searchTerms", "powerCapacityW"]) {
      expect.soft(key in after, key).toBe(false);
    }
  });

  it("every port field survives an Apply, including ones the form has no control for", () => {
    const id = "device-6";
    const ports = device(id).ports;
    const extra: Partial<Port>[] = [
      { templatePortId: "tpl-port-0", activeConfig: { resolution: "1920x1080", frameRate: 59.94 } },
      { normalledTo: ports[0].id, normalling: "half" },
    ];
    useSchematicStore.getState().patchDeviceData(id, {
      // The first two are passthrough circuits: a normal only holds between those.
      ports: ports.map((p, i) => ({ ...p, ...(i < 2 ? { direction: "passthrough" as const } : {}), ...(extra[i] ?? {}) })),
    });
    const before = device(id).ports;
    const after = editAndApply(id).ports;
    expect(after).toEqual(before);
  });
});

// ── Revert to Template / Preset (#443) ────────────────────────────────────────────────

function placeFromLibrary(tpl: DeviceTemplate): string {
  useSchematicStore.getState().addDevice(tpl, { x: 2000, y: 2000 });
  const nodes = useSchematicStore.getState().nodes;
  return nodes[nodes.length - 1].id;
}

/** Ports as the template defines them — the device keeps its own ids and links back by templatePortId. */
function asTemplatePorts(devicePorts: Port[]): Port[] {
  return devicePorts.map(({ id: _id, templatePortId, ...rest }) => ({ ...rest, id: templatePortId! }));
}

const patchPanel = DEVICE_TEMPLATES.find((t) =>
  t.deviceType === "patch-panel" && t.ports.some((p) => p.rearConnectorType && p.frontConnectorType && p.rearGender))!;
const snake = DEVICE_TEMPLATES.find((t) => /snake/i.test(t.label) && t.ports.some((p) => p.isMulticable && p.channelCount))!;
// No library template has a signal-inheriting passthrough (the shape #424's editor builds), so
// it is built by hand, as a user template would be.
const inheritingPanel: DeviceTemplate = {
  id: "custom-tie-panel",
  deviceType: "patch-panel",
  label: "Tie Line Panel 4-Port",
  ports: [1, 2, 3, 4].map((n) => ({
    id: `tpl-${n - 1}`,
    label: `Tie ${n}`,
    signalType: "custom" as const,
    direction: "passthrough" as const,
    inheritsSignal: true,
    rearConnectorType: "xlr-3" as const,
    rearGender: "male" as const,
    frontConnectorType: "rj45" as const,
  })),
};

describe("Revert to Template restores the template's ports exactly (#443)", () => {
  const cases = [
    ["patch panel", patchPanel],
    ["snake (multicable)", snake],
    ["passthrough with inherited signal", inheritingPanel],
  ] as const;

  it("the library has the shapes under test", () => {
    expect(patchPanel).toBeDefined();
    expect(snake).toBeDefined();
  });

  for (const [name, tpl] of cases) {
    it(`${name}: ${tpl.label}`, () => {
      const id = placeFromLibrary(tpl);
      // Mangle the device's ports the way a user could in the editor, and Apply.
      editAndApply(id);
      const mangled = device(id).ports.map((p) => ({
        id: p.id, templatePortId: p.templatePortId, label: `${p.label} x`, signalType: "custom" as const, direction: p.direction,
      }));
      useSchematicStore.getState().patchDeviceData(id, { ports: mangled });

      const existing = device(id);
      const reverted = templatePortsToDrafts(tpl.ports, existing.ports);
      const data = buildEditorDeviceData(existing, deviceEditorFields(existing), reverted, []);
      useSchematicStore.getState().updateDevice(id, data);

      const after = device(id).ports;
      // Same device-side ids, so connections to them stay attached.
      expect(after.map((p) => p.id)).toEqual(existing.ports.map((p) => p.id));
      expect(asTemplatePorts(after)).toEqual(tpl.ports);
    });
  }
});

describe("Revert to Preset restores the preset's ports exactly (#443)", () => {
  for (const [name, tpl] of [["patch panel", patchPanel], ["snake (multicable)", snake]] as const) {
    it(name, () => {
      const id = placeFromLibrary(tpl);
      const placed = device(id);
      const preset = buildTemplatePreset({
        ports: placed.ports.map(portToDraft),
        hiddenPorts: [],
        color: undefined,
        headerColor: { deviceHeaderColor: undefined, edited: false, savedHeaderColor: undefined, projectDefault: undefined, appDefault: undefined },
      });
      expect(preset.ports.every((p, i) => p.templatePortId === tpl.ports[i].id)).toBe(true);

      const reverted = preset.ports.map(portToDraft);
      expect(reverted).toEqual(preset.ports);
      const data = buildEditorDeviceData(placed, deviceEditorFields(placed), reverted, []);
      expect(data.ports).toEqual(preset.ports);
    });
  }
});

/** A chassis with installed cards: HELIOS / VX 4+ place with their SFP and VFC slots filled.
 *  Card ports belong to the slots, not the template, so a revert must leave them, their ids
 *  and their connections alone, and they must not make an untouched device read as changed. */
describe("Revert on a device with installed cards keeps the cards' ports (#443 review)", () => {
  const slotted = ["Megapixel HELIOS", "Disguise VX 4+"].map((label) => DEVICE_TEMPLATES.find((t) => t.label === label)!);

  function placeWired(tpl: DeviceTemplate) {
    const id = placeFromLibrary(tpl);
    const d = device(id);
    const cardIds = new Set(d.slots!.flatMap((s) => s.portIds));
    const card = d.ports.find((p) => cardIds.has(p.id))!;
    // A connection on a card port (state injected; the rules aren't under test here).
    const s = useSchematicStore.getState();
    useSchematicStore.setState({
      edges: [...s.edges, {
        id: "edge-card", source: id, sourceHandle: card.direction === "bidirectional" ? `${card.id}-out` : card.id,
        target: "device-6", targetHandle: "amp-xlr-in-2", data: { signalType: card.signalType },
      }] as typeof s.edges,
    });
    return { id, cardIds, chassisCount: tpl.ports.length };
  }

  function expectCardsIntact(id: string, before: DeviceData, cardIds: Set<string>) {
    const after = device(id);
    expect(after.ports.filter((p) => cardIds.has(p.id))).toEqual(before.ports.filter((p) => cardIds.has(p.id)));
    expect(after.slots).toEqual(before.slots);
    const ids = new Set(after.ports.map((p) => p.id));
    expect(after.slots!.flatMap((sl) => sl.portIds).every((pid) => ids.has(pid))).toBe(true);
    expect(useSchematicStore.getState().edges.some((e) => e.id === "edge-card")).toBe(true);
  }

  it("the library places them with cards installed", () => {
    for (const tpl of slotted) {
      expect(tpl, "template").toBeDefined();
      const d = device(placeFromLibrary(tpl));
      expect(d.ports.length).toBeGreaterThan(tpl.ports.length);
    }
  });

  for (const tpl of slotted) {
    it(`${tpl.label}: untouched is not dirty vs its template`, () => {
      const { id } = placeWired(tpl);
      const d = device(id);
      expect(portsMatchTemplate(d.ports.map(portToDraft), d, tpl.ports)).toBe(true);
    });

    it(`${tpl.label}: edit a chassis port, Revert to Template, Apply — chassis = template, cards untouched`, () => {
      const { id, cardIds, chassisCount } = placeWired(tpl);
      const before = device(id);
      const rows = before.ports.map(portToDraft);
      rows[0] = { ...rows[0], label: "Renamed" };
      expect(portsMatchTemplate(rows, before, tpl.ports)).toBe(false);

      const reverted = revertToTemplatePorts(tpl.ports, before);
      expect(portsMatchTemplate(reverted, before, tpl.ports)).toBe(true);
      const data = buildEditorDeviceData(before, deviceEditorFields(before), reverted, []);
      useSchematicStore.getState().updateDevice(id, data);

      const after = device(id);
      expect(asTemplatePorts(after.ports.slice(0, chassisCount))).toEqual(tpl.ports);
      expect(after.ports.map((p) => p.id)).toEqual(before.ports.map((p) => p.id));
      expectCardsIntact(id, before, cardIds);
    });

    it(`${tpl.label}: Revert to Preset keeps the cards too, and an untouched device isn't dirty vs the preset`, () => {
      const { id, cardIds } = placeWired(tpl);
      const before = device(id);
      // Save as Preset from the fitted device: the form rows include the card ports.
      const preset = buildTemplatePreset({ ports: before.ports.map(portToDraft), hiddenPorts: [], color: undefined, headerColor: NO_HEADER_COLOR_PRESET });
      expect(portsMatchPreset(before.ports.map(portToDraft), before, preset.ports)).toBe(true);

      const rows = before.ports.map(portToDraft);
      rows[0] = { ...rows[0], label: "Renamed" };
      expect(portsMatchPreset(rows, before, preset.ports)).toBe(false);
      const reverted = revertToPreset(preset, before).ports;
      expect(portsMatchPreset(reverted, before, preset.ports)).toBe(true);
      const data = buildEditorDeviceData(before, deviceEditorFields(before), reverted, []);
      useSchematicStore.getState().updateDevice(id, data);

      const after = device(id);
      expect(after.ports.length).toBe(before.ports.length);
      expect(after.ports[0].label).toBe(before.ports[0].label);
      expectCardsIntact(id, before, cardIds);
    });
  }
});

const NO_HEADER_COLOR_PRESET = { deviceHeaderColor: undefined, edited: false, savedHeaderColor: undefined, projectDefault: undefined, appDefault: undefined };

// ── Templates and submissions built from a device (#443 review) ─────────────────────────

const NO_HEADER_COLOR = { deviceHeaderColor: undefined, edited: false, savedHeaderColor: undefined, projectDefault: undefined, appDefault: undefined };

/** The editor's template form for a device, with these port rows. */
function templateForm(d: DeviceData, rows: PortDraft[] = d.ports.map(portToDraft)): TemplateFormValues {
  const source = d.templateId
    ? [...DEVICE_TEMPLATES, ...useSchematicStore.getState().customTemplates].find((t) => t.id === d.templateId)
    : undefined;
  return { ...deviceEditorFields(d), ports: rows, existing: d, headerColor: NO_HEADER_COLOR, sourcePorts: source?.ports };
}

const INSTANCE_ONLY = ["templatePortId", "activeConfig"];

/** A placed patch panel whose ports carry every instance-only field, plus an installed card port. */
function panelWithInstanceState(): string {
  const id = placeFromLibrary(patchPanel);
  const ports = device(id).ports;
  useSchematicStore.getState().patchDeviceData(id, {
    ports: [
      ...ports.map((p, i) => i === 0
        ? { ...p, activeConfig: { resolution: "1920x1080" }, normalledTo: ports[1].id, normalling: "half" as const }
        : p),
      { id: "slot-a-card-0", label: "Card In", signalType: "dante", direction: "input", templatePortId: "card-port-0" },
    ],
    slots: [{ slotId: "slot-a", label: "Slot 1", slotFamily: "yamaha-my", cardTemplateId: "card-x", portIds: ["slot-a-card-0"] }],
  });
  return id;
}

describe("instance-only port fields stay off templates, presets and submissions", () => {
  it("Save as User Template carries every hardware port field and nothing instance-only", () => {
    const d = device(panelWithInstanceState());
    const tpl = buildDeviceTemplate(templateForm(d), { id: "custom-test" });
    // Normalling is how the bay is wired, so it rides along, re-pointed at the template's ids.
    expect(tpl.ports[0]).toMatchObject({ normalledTo: tpl.ports[1].id, normalling: "half" });
    expect(tpl.ports.map(({ id: _id, normalledTo: _n, normalling: _m, ...rest }) => rest))
      .toEqual(patchPanel.ports.map(({ id: _id, ...rest }) => rest));
  });

  it("Save as Preset keeps the template link and normalling but not the live config", () => {
    const d = device(panelWithInstanceState());
    const preset = buildTemplatePreset({ ports: d.ports.map(portToDraft), hiddenPorts: [], color: undefined, headerColor: NO_HEADER_COLOR });
    expect(preset.ports[0].templatePortId).toBe(patchPanel.ports[0].id);
    expect(preset.ports[0]).toMatchObject({ normalledTo: preset.ports[1].id, normalling: "half" });
    for (const p of preset.ports) expect(p.activeConfig).toBeUndefined();
  });

  it("Submit to Community sends template-shaped ports only", () => {
    const d = device(panelWithInstanceState());
    const draft = buildCommunityDraft(templateForm(d))!;
    const ports = draft.ports as Port[];
    // Chassis ports only — the card's port belongs to the card.
    expect(ports.map((p) => p.id)).toEqual(patchPanel.ports.map((_, i) => `tpl-${i}`));
    for (const p of ports) {
      for (const key of INSTANCE_ONLY) expect.soft(p, key).not.toHaveProperty(key);
    }
    expect(ports[0]).toMatchObject({ normalledTo: ports[1].id, normalling: "half" });
    expect(ports.map(({ id: _id, normalledTo: _n, normalling: _m, ...rest }) => rest))
      .toEqual(patchPanel.ports.map(({ id: _id, ...rest }) => rest));
    expect(draft.slots).toEqual([{ id: "slot-a", label: "Slot 1", slotFamily: "yamaha-my" }]);
  });

  it("Submit to Community has nothing to send for a device with no ports or slots", () => {
    useSchematicStore.getState().addDevice({ deviceType: "custom", label: "New Device", ports: [] }, { x: 0, y: 0 });
    const nodes = useSchematicStore.getState().nodes;
    expect(buildCommunityDraft(templateForm(device(nodes[nodes.length - 1].id)))).toBeNull();
  });
});

// ── Re-pointing a device at a template built from it keeps its port links coherent ─────
// After Save as User Template / Update as Custom / Update User Template the device's ports
// must link to the new template's ports; otherwise revert, template sync and swap (which match
// on that link first) orphan or misattach every connection.

function apply(id: string, rows: PortDraft[], overrides?: Partial<DeviceData>) {
  const d = device(id);
  useSchematicStore.getState().updateDevice(id, buildEditorDeviceData(d, deviceEditorFields(d), rows, d.hiddenPorts ?? [], overrides));
}

/** Wire a fixture device to the given ports of `id`, one connection each. */
function connect(id: string, portIds: string[]) {
  const s = useSchematicStore.getState();
  useSchematicStore.setState({
    edges: [
      ...s.edges,
      ...portIds.map((pid, i) => ({
        id: `edge-relink-${i}`, source: "device-15", sourceHandle: "foh-xlr-out-l",
        target: id, targetHandle: `${pid}-rear`, data: { signalType: "analog-audio" },
      })),
    ] as typeof s.edges,
  });
}

const connectedPorts = (id: string) =>
  useSchematicStore.getState().edges.filter((e) => e.target === id).map((e) => e.targetHandle!.replace(/-rear$/, ""));

/** Revert to Template, then Apply; returns the device's ports before the revert. */
function revertAndApply(id: string, tpl: DeviceTemplate): Port[] {
  const before = device(id).ports;
  apply(id, revertToTemplatePorts(tpl.ports, device(id)));
  return before;
}

function expectLinkedTo(id: string, tpl: DeviceTemplate) {
  const d = device(id);
  // Template sync sees nothing to add or orphan…
  const sync = syncDeviceWithTemplate(d, tpl, id, useSchematicStore.getState().edges);
  expect(sync.preview.portsAdded).toEqual([]);
  expect(sync.preview.portsOrphanedWithEdges).toEqual([]);
  expect(sync.preview.portsRemovedSafe).toEqual([]);
  // …and Revert to Template keeps every port (by id and label) and every connection.
  const edgesBefore = connectedPorts(id);
  const before = revertAndApply(id, tpl);
  const after = device(id).ports;
  expect(after.map((p) => p.id)).toEqual(before.map((p) => p.id));
  expect(after.map((p) => p.label)).toEqual(before.map((p) => p.label));
  expect(connectedPorts(id)).toEqual(edgesBefore);
}

describe("port links after a template is built from the device", () => {
  it("Save as User Template", () => {
    const id = placeFromLibrary(patchPanel);
    connect(id, [device(id).ports[0].id, device(id).ports[5].id]);
    const d = device(id);
    // handleSaveAsTemplate
    let rows = d.ports.map(portToDraft);
    const tpl = buildDeviceTemplate(templateForm(d, rows), { id: "custom-saved" });
    useSchematicStore.getState().addCustomTemplate(tpl);
    const links = templatePortLinks(rows, d, tpl);
    rows = relinkPortsToTemplate(rows, links, d);
    useSchematicStore.getState().patchDeviceData(id, { ...templateIdentityPatch(tpl), ports: relinkPortsToTemplate(d.ports, links, d) });
    expect(device(id).ports.map((p) => p.templatePortId)).toEqual(tpl.ports.map((p) => p.id));
    // …then Apply.
    apply(id, rows);
    expectLinkedTo(id, tpl);
  });

  it("Update as Custom (fork of a library device)", () => {
    const id = placeFromLibrary(patchPanel);
    connect(id, [device(id).ports[0].id, device(id).ports[5].id]);
    const d = device(id);
    const rows = d.ports.map(portToDraft);
    // handleForkBuiltInToCustom
    const tpl = buildDeviceTemplate(templateForm(d, rows), { id: "custom-fork", version: 1, label: "Panel (Custom)" });
    useSchematicStore.getState().addCustomTemplate(tpl);
    apply(id, relinkPortsToTemplate(rows, templatePortLinks(rows, d, tpl), d), { templateId: tpl.id, templateVersion: 1 });
    expectLinkedTo(id, tpl);
  });

  it("Update User Template after deleting a port", () => {
    const v1 = buildDeviceTemplate(templateForm(device(placeFromLibrary(patchPanel))), { id: "custom-v", version: 1 });
    useSchematicStore.getState().addCustomTemplate(v1);
    const id = placeFromLibrary(v1);
    const placed = device(id).ports;
    connect(id, [placed[1].id, placed[placed.length - 1].id]);
    const d = device(id);
    // Delete Port 1 in the editor, then Update User Template.
    const rows = d.ports.slice(1).map(portToDraft);
    const v2 = buildDeviceTemplate(templateForm(d, rows), { id: v1.id!, version: 2 });
    useSchematicStore.getState().updateCustomTemplate(v1.id!, v2);
    apply(id, relinkPortsToTemplate(rows, templatePortLinks(rows, d, v2), d), { templateVersion: 2 });
    expect(device(id).ports.map((p) => p.label)).toEqual(v2.ports.map((p) => p.label));
    expectLinkedTo(id, v2);
  });

  it("card ports keep their link to the card; ports left out of the template lose theirs", () => {
    const d = device(panelWithInstanceState());
    const rows = d.ports.map(portToDraft);
    rows[2] = { ...rows[2], label: " " };
    const tpl = buildDeviceTemplate(templateForm(d, rows), { id: "custom-cardcheck" });
    const relinked = relinkPortsToTemplate(rows, templatePortLinks(rows, d, tpl), d);
    expect(relinked.find((p) => p.id === "slot-a-card-0")!.templatePortId).toBe("card-port-0");
    expect(relinked[2].templatePortId).toBeUndefined();
    expect(relinked[3].templatePortId).toBe(rows[3].templatePortId);
    expect(tpl.ports.map((p) => p.id)).not.toContain("card-port-0");
  });
});

// ── Template port ids are stable, so every placed copy keeps matching (#443 review r2) ───
// Update as Custom / Update User Template reconcile every other placed copy — on this
// schematic (propagate) and on others (drift banner) — by its port links. A template that
// renumbered its ports broke those links.

/** The editor's Update User Template / Update as Custom on `editedId`, with `rows` as the form. */
function updateTemplateFrom(editedId: string, rows: PortDraft[], overrides: Partial<DeviceTemplate> & Pick<DeviceTemplate, "id">, fork: boolean): DeviceTemplate {
  const d = device(editedId);
  const tpl = buildDeviceTemplate(templateForm(d, rows), overrides);
  if (fork) useSchematicStore.getState().addCustomTemplate(tpl);
  else useSchematicStore.getState().updateCustomTemplate(tpl.id!, tpl);
  apply(editedId, relinkPortsToTemplate(rows, templatePortLinks(rows, d, tpl), d), {
    templateId: tpl.id, templateVersion: tpl.version,
  });
  return tpl;
}

/** A sibling placed from `tpl`, wired on its 2nd, 4th and 9th ports; Applied once in the editor if asked. */
function sibling(tpl: DeviceTemplate, appliedOnce: boolean) {
  const id = placeFromLibrary(tpl);
  const ports = device(id).ports;
  connect(id, [ports[1].id, ports[3].id, ports[8].id]);
  if (appliedOnce) editAndApply(id, (f) => { f.note = "checked"; });
  return { id, before: device(id).ports, wired: [ports[1], ports[3], ports[8]] };
}

/** Ports of a user template saved the way templates used to be: numbered `tpl-0…`. */
function legacyUserTemplate(id: string): DeviceTemplate {
  return {
    ...patchPanel, id, version: 1, label: "Legacy Panel",
    ports: patchPanel.ports.map((p, i) => ({ ...p, id: `tpl-${i}` })),
  };
}

describe("other placed copies keep their ports and connections", () => {
  for (const appliedOnce of [false, true]) {
    const which = appliedOnce ? "a copy Applied once in the editor" : "a copy never opened";

    it(`Update as Custom: ${which}`, () => {
      const edited = placeFromLibrary(patchPanel);
      const sib = sibling(patchPanel, appliedOnce);
      const fork = updateTemplateFrom(edited, device(edited).ports.map(portToDraft), { id: `custom-fork-${appliedOnce}`, version: 1, label: "Panel (Custom)" }, true);
      // The fork keeps the library's port ids, so copies placed from the library still match.
      expect(fork.ports.map((p) => p.id)).toEqual(patchPanel.ports.map((p) => p.id));
      useSchematicStore.getState().propagateTemplateToInstances(patchPanel.id!, fork, edited);

      const after = device(sib.id);
      expect(after.templateId).toBe(fork.id);
      expect(after.ports.map((p) => p.id)).toEqual(sib.before.map((p) => p.id));
      expect(connectedPorts(sib.id)).toEqual(sib.wired.map((p) => p.id));
    });

    for (const legacy of [false, true]) {
      const kind = legacy ? "a template saved with numbered ids" : "a template saved now";

      it(`Update User Template after deleting Port 1 — ${kind}, ${which}`, () => {
        const v1 = legacy
          ? legacyUserTemplate(`custom-legacy-${appliedOnce}`)
          : buildDeviceTemplate(templateForm(device(placeFromLibrary(patchPanel))), { id: `custom-new-${appliedOnce}`, version: 1 });
        useSchematicStore.getState().addCustomTemplate(v1);
        const edited = placeFromLibrary(v1);
        const sib = sibling(v1, appliedOnce);

        const v2 = updateTemplateFrom(edited, device(edited).ports.slice(1).map(portToDraft), { id: v1.id!, version: 2 }, false);
        // Surviving ports keep their ids; nothing is renumbered.
        expect(v2.ports.map((p) => p.id)).toEqual(v1.ports.slice(1).map((p) => p.id));
        useSchematicStore.getState().propagateTemplateToInstances(v1.id!, v2, edited);

        const after = device(sib.id).ports;
        expect(after.map((p) => p.id)).toEqual(sib.before.slice(1).map((p) => p.id));
        expect(after.map((p) => p.label)).toEqual(v2.ports.map((p) => p.label));
        expect(connectedPorts(sib.id)).toEqual(sib.wired.map((p) => p.id));
      });
    }

    it(`drift banner on a copy (other schematic): ${which}`, () => {
      const v1 = legacyUserTemplate(`custom-drift-${appliedOnce}`);
      useSchematicStore.getState().addCustomTemplate(v1);
      const edited = placeFromLibrary(v1);
      const sib = sibling(v1, appliedOnce);
      // Updated elsewhere: no propagation; the copy finds out through the drift banner.
      const v2 = updateTemplateFrom(edited, device(edited).ports.slice(1).map(portToDraft), { id: v1.id!, version: 2 }, false);
      useSchematicStore.getState().syncDeviceFromTemplate(sib.id);

      const after = device(sib.id).ports;
      expect(after.map((p) => p.id)).toEqual(sib.before.slice(1).map((p) => p.id));
      expect(after.map((p) => p.label)).toEqual(v2.ports.map((p) => p.label));
      expect(connectedPorts(sib.id)).toEqual(sib.wired.map((p) => p.id));
    });
  }
});

// Devices in files saved before this change: their port links can be stale (a Save as User
// Template that only re-pointed the device) or missing (stripped by an older Apply). An Update
// User Template from such a device must still keep every placed copy's ports.
describe("legacy devices: Update User Template keeps every placed copy's ports (#450 review r3)", () => {
  for (const appliedOnce of [false, true]) {
    const which = appliedOnce ? "a copy Applied once in the editor" : "a copy never opened";

    it(`device still carries library links after a pre-patch Save as User Template — ${which}`, () => {
      const v1 = legacyUserTemplate(`custom-stale-${appliedOnce}`);
      useSchematicStore.getState().addCustomTemplate(v1);
      // Saved as v1 before links were re-pointed, editor closed without Apply: the device names
      // v1, but its ports still link to the library template's ports.
      const edited = placeFromLibrary(patchPanel);
      useSchematicStore.getState().patchDeviceData(edited, templateIdentityPatch(v1));
      expect(device(edited).ports.map((p) => p.templatePortId)).toEqual(patchPanel.ports.map((p) => p.id));
      const sib = sibling(v1, appliedOnce);

      // Update User Template with no change at all.
      const v2 = updateTemplateFrom(edited, device(edited).ports.map(portToDraft), { id: v1.id!, version: 2 }, false);
      expect(v2.ports.map((p) => p.id)).toEqual(v1.ports.map((p) => p.id));
      useSchematicStore.getState().propagateTemplateToInstances(v1.id!, v2, edited);

      const after = device(sib.id).ports;
      expect(after).toHaveLength(12);
      expect(after.map((p) => p.id)).toEqual(sib.before.map((p) => p.id));
      expect(connectedPorts(sib.id)).toEqual(sib.wired.map((p) => p.id));
    });

    it(`legacy unlinked device: rename a port, then Update User Template — ${which}`, () => {
      const v1 = legacyUserTemplate(`custom-unlinked-${appliedOnce}`);
      useSchematicStore.getState().addCustomTemplate(v1);
      const edited = placeFromLibrary(v1);
      // Applied in the editor before links were kept: no links at all.
      useSchematicStore.getState().patchDeviceData(edited, {
        ports: device(edited).ports.map(({ templatePortId: _t, ...p }) => p),
      });
      const sib = sibling(v1, appliedOnce);

      // Rename Port 4 (a wired port on the copy) in this editor session, then Update User Template.
      const rows = device(edited).ports.map(portToDraft);
      rows[3] = { ...rows[3], label: "Mic 4" };
      const v2 = updateTemplateFrom(edited, rows, { id: v1.id!, version: 2 }, false);
      expect(v2.ports.map((p) => p.id)).toEqual(v1.ports.map((p) => p.id));
      expect(v2.ports[3].label).toBe("Mic 4");
      useSchematicStore.getState().propagateTemplateToInstances(v1.id!, v2, edited);

      const after = device(sib.id).ports;
      expect(after.map((p) => p.id)).toEqual(sib.before.map((p) => p.id));
      expect(connectedPorts(sib.id)).toEqual(sib.wired.map((p) => p.id));
      // Every connection still lands on a port the copy has.
      for (const pid of connectedPorts(sib.id)) expect(after.some((p) => p.id === pid)).toBe(true);
    });
  }
});

describe("template port ids", () => {
  function edit(rowsOf: (rows: PortDraft[]) => PortDraft[], legacyLinks = false) {
    const v1 = legacyUserTemplate(`custom-ids-${Math.random().toString(36).slice(2)}`);
    useSchematicStore.getState().addCustomTemplate(v1);
    const edited = placeFromLibrary(v1);
    if (legacyLinks) {
      // Applied in the editor before links were kept: no links at all.
      useSchematicStore.getState().patchDeviceData(edited, {
        ports: device(edited).ports.map(({ templatePortId: _t, ...p }) => p),
      });
    }
    const rows = rowsOf(device(edited).ports.map(portToDraft));
    const v2 = buildDeviceTemplate(templateForm(device(edited), rows), { id: v1.id!, version: 2 });
    return { v1, v2, rows };
  }

  it("a reorder keeps each port's id", () => {
    const { v1, v2 } = edit((r) => [r[1], r[0], ...r.slice(2)]);
    expect(v2.ports.map((p) => p.id)).toEqual([v1.ports[1].id, v1.ports[0].id, ...v1.ports.slice(2).map((p) => p.id)]);
  });

  it("an added port gets an id no earlier version used", () => {
    const { v1, v2 } = edit((r) => [...r, { id: "draft-1", label: "Port 13", signalType: "analog-audio", direction: "passthrough" }]);
    const added = v2.ports[v2.ports.length - 1].id;
    expect(v2.ports.slice(0, -1).map((p) => p.id)).toEqual(v1.ports.map((p) => p.id));
    expect(added).not.toMatch(/^tpl-\d+$/);
    expect(v1.ports.map((p) => p.id)).not.toContain(added);
  });

  it("two rows claiming the same template port: the first keeps it, the other gets a fresh id", () => {
    const { v1, v2 } = edit((r) => [...r, { ...r[0], id: "draft-copy", label: "Port 1 copy" }]);
    expect(v2.ports[0].id).toBe(v1.ports[0].id);
    expect(v2.ports.filter((p) => p.id === v1.ports[0].id)).toHaveLength(1);
  });

  it("a device whose ports lost their links recovers them by label from the template it came from", () => {
    const { v1, v2 } = edit((r) => r.slice(1), true);
    expect(v2.ports.map((p) => p.id)).toEqual(v1.ports.slice(1).map((p) => p.id));
  });

  it("a device from Start Blank gets fresh ids", () => {
    const tpl = buildDeviceTemplate(templateForm(device("device-6")), { id: "custom-blank" });
    expect(new Set(tpl.ports.map((p) => p.id)).size).toBe(tpl.ports.length);
    for (const p of tpl.ports) expect(p.id).toMatch(/^tpl-[a-z0-9]+-\d+$/);
  });
});

describe("editor undo after Save as User Template", () => {
  it("restored port rows link to the new template, not the one the device came from", () => {
    const d = device(placeFromLibrary(patchPanel));
    const start = d.ports.map(portToDraft);
    // A new row, then a deleted one, each recorded on the editor's undo stack.
    const added = [...start, { id: "draft-new", label: "Port 13", signalType: "analog-audio" as const, direction: "passthrough" as const }];
    let history = recordEntry(emptyHistory<EditorHistoryEntry>(), { kind: "ports", ports: start });
    history = recordEntry(history, { kind: "ports", ports: added });
    const rows = added.filter((p) => p.id !== start[4].id);

    const tpl = buildDeviceTemplate(templateForm(d, rows), { id: "custom-undo" });
    const links = templatePortLinks(rows, d, tpl);
    history = relinkHistory(history, links, d);

    // The kept rows' links were already right (stable ids); the new row now has one.
    const latest = history.past[history.past.length - 1] as { kind: "ports"; ports: PortDraft[] };
    expect(latest.ports.find((p) => p.id === "draft-new")!.templatePortId).toBe(links.get("draft-new"));
    // The deleted row is no longer in the template: restored, it falls back to label matching.
    expect(latest.ports.find((p) => p.id === start[4].id)!.templatePortId).toBeUndefined();
    // Every link on the stack names a port of the new template.
    const ids = new Set(tpl.ports.map((p) => p.id));
    for (const e of history.past) for (const p of (e as { ports: PortDraft[] }).ports) {
      if (p.templatePortId) expect(ids.has(p.templatePortId)).toBe(true);
    }
  });
});

// ── Save as User Template, then Cancel, on a just-created device (#444) ─────────────────

describe("Save as User Template then Cancel on a new device (#444)", () => {
  /** What handleSaveAsTemplate does: store the template, re-identify the device as an instance of it. */
  function saveAsUserTemplate(id: string): DeviceTemplate {
    const d = device(id);
    const tpl = buildDeviceTemplate(templateForm(d), { id: `custom-${Date.now()}` });
    useSchematicStore.getState().addCustomTemplate(tpl);
    const links = templatePortLinks(d.ports.map(portToDraft), d, tpl);
    useSchematicStore.getState().patchDeviceData(id, { ...templateIdentityPatch(tpl), ports: relinkPortsToTemplate(d.ports, links, d) });
    return tpl;
  }

  /** What the editor's close() does when the device was never applied. */
  function cancel(id: string) {
    const { creatingNodeId } = useSchematicStore.getState();
    expect(creatingNodeId).toBe(id);
    useSchematicStore.getState().discardProvisionalDevice(id);
    useSchematicStore.getState().setCreatingNodeId(null);
    useSchematicStore.getState().setEditingNodeId(null);
  }

  const blank: DeviceTemplate = { deviceType: "custom", label: "New Device", ports: [] };
  // DeviceCreatorPicker's copy of a library device: id dropped, ports cloned.
  const copyOfLibrary: DeviceTemplate = { ...snake, id: undefined, ports: snake.ports.map((p) => ({ ...p })) };

  for (const [name, source] of [["Start Blank", blank], ["copy of a library device", copyOfLibrary]] as const) {
    it(name, () => {
      // An unrelated step on the canvas first, so we can see what Ctrl+Z reaches afterwards.
      useSchematicStore.getState().addDevice(patchPanel, { x: 0, y: 3000 });
      const before = useSchematicStore.getState();
      const priorDeviceId = before.nodes[before.nodes.length - 1].id;

      useSchematicStore.getState().createAndEditDevice(source, { x: 400, y: 3000 });
      const id = useSchematicStore.getState().creatingNodeId!;
      const tpl = saveAsUserTemplate(id);
      expect(device(id).templateId).toBe(tpl.id);
      cancel(id);

      const s = useSchematicStore.getState();
      expect(s.nodes.some((n) => n.id === id)).toBe(false);
      expect(s.nodes.map((n) => n.id)).toEqual(before.nodes.map((n) => n.id));
      expect(s.undoSize).toBe(before.undoSize);
      expect(s.redoSize).toBe(0);
      // The template is kept: saving it was the point.
      expect(s.customTemplates.some((t) => t.id === tpl.id)).toBe(true);

      // One Ctrl+Z takes back the step before the editor session — not the cancelled device.
      useSchematicStore.getState().undo();
      const u = useSchematicStore.getState();
      expect(u.nodes.some((n) => n.id === id)).toBe(false);
      expect(u.nodes.some((n) => n.id === priorDeviceId)).toBe(false);
      expect(u.customTemplates.some((t) => t.id === tpl.id)).toBe(true);
    });
  }
});

describe("Revert to Preset keeps the device's ports and connections (#472)", () => {
  const presetFrom = (d: DeviceData, hidden: string[] = [], edit: (rows: PortDraft[]) => PortDraft[] = (r) => r) =>
    buildTemplatePreset({ ports: edit(d.ports.map(portToDraft)), hiddenPorts: hidden, color: undefined, headerColor: NO_HEADER_COLOR });
  const unlink = (id: string) =>
    useSchematicStore.getState().patchDeviceData(id, { ports: device(id).ports.map(({ templatePortId: _t, ...p }) => p) });

  function revertPreset(id: string, preset: ReturnType<typeof presetFrom>) {
    const d = device(id);
    const { ports, hiddenPorts } = revertToPreset(preset, d);
    useSchematicStore.getState().updateDevice(id, buildEditorDeviceData(d, deviceEditorFields(d), ports, hiddenPorts));
  }

  for (const [name, stripDevice, stripPreset] of [
    ["linked", false, false], ["device unlinked", true, false], ["preset unlinked", false, true], ["both unlinked", true, true],
  ] as const) {
    it(`wired chassis ports survive: ${name}`, () => {
      const source = placeFromLibrary(patchPanel);
      if (stripPreset) unlink(source);
      const preset = presetFrom(device(source), [device(source).ports[3].id], (r) => r.map((p, i) => (i === 1 ? { ...p, notes: "preset" } : p)));
      const id = placeFromLibrary(patchPanel);
      if (stripDevice) unlink(id);
      const before = device(id).ports.map((p) => p.id);
      connect(id, [before[0], before[1], before[11]]);

      revertPreset(id, preset);
      expect(device(id).ports.map((p) => p.id)).toEqual(before);
      expect(device(id).ports[1].notes).toBe("preset");
      expect(device(id).hiddenPorts).toEqual([before[3]]);
      expect(connectedPorts(id)).toEqual([before[0], before[1], before[11]]);
    });
  }

  it("a renamed port is matched by its link and takes the preset's name", () => {
    const id = placeFromLibrary(patchPanel);
    const preset = presetFrom(device(id));
    const before = device(id).ports.map((p) => p.id);
    connect(id, [before[2]]);
    // Port 3 and Port 4 swapped names: links decide, not names.
    apply(id, device(id).ports.map((p, i) => ({ ...portToDraft(p), label: i === 2 ? "Port 4" : i === 3 ? "Port 3" : p.label })));
    revertPreset(id, preset);
    expect(device(id).ports.map((p) => p.id)).toEqual(before);
    expect(device(id).ports.map((p) => p.label)).toEqual(preset.ports.map((p) => p.label));
    expect(connectedPorts(id)).toEqual([before[2]]);
  });

  it("a port the preset lacks goes; one the device lacks comes back under an id nothing uses", () => {
    const id = placeFromLibrary(patchPanel);
    const preset = presetFrom(device(id), [], (r) => r.slice(0, 11));
    // An older build's revert left preset ids on the device, and Port 1 was deleted since.
    useSchematicStore.getState().patchDeviceData(id, {
      ports: device(id).ports.map((p, i) => ({ ...p, id: `preset-${(i + 11) % 12}` })).slice(1),
    });
    const [port2, , , , , , , , , , port12] = device(id).ports;
    connect(id, [port2.id, port12.id]);
    revertPreset(id, preset);
    const after = device(id).ports;
    expect(after).toHaveLength(11);
    expect(new Set(after.map((p) => p.id)).size).toBe(11);
    expect(after[1].id).toBe(port2.id);
    expect(after[0].id).not.toMatch(/^(preset|draft)-/);
    expect(connectedPorts(id)).toEqual([port2.id]);
  });

  it("a chassis with cards in nested slots: chassis and card connections both stay", () => {
    // The Ultrix IPX card brings four QSFP sub-slots, each with its transceiver.
    const id = placeFromLibrary({
      ...patchPanel, id: "custom-frame",
      slots: [{ id: "s1", label: "Slot 1", slotFamily: "ross-ultrix", defaultCardId: "ross-ultrix-ipx-io" }],
    });
    const before = device(id);
    const card = before.ports.find((p) => p.id === before.slots!.find((s) => s.parentSlotId && s.portIds.length > 0)!.portIds[0])!;
    const preset = presetFrom(before, [before.ports[0].id, card.id]);
    connect(id, [before.ports[0].id, card.id]);
    expect(revertToPreset(preset, before).hiddenPorts.sort()).toEqual([before.ports[0].id, card.id].sort());
    revertPreset(id, preset);
    expect(device(id).ports.map((p) => p.id)).toEqual(before.ports.map((p) => p.id));
    expect(device(id).slots).toEqual(before.slots);
    // The QSFP is two-way, so its cable is put on the in side, where it can be drawn.
    expect(card.direction).toBe("bidirectional");
    expect(connectedPorts(id)).toEqual([before.ports[0].id, `${card.id}-in`]);
  });
});
