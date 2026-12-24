/**
 * Template updates on a schematic saved by the pre-batch app (#463, on the #450 change).
 *
 * The fixture is REAL 496c8ce output (see its _comment): ports of a copy that the old
 * Apply touched carry no `templatePortId`, so template sync could only match them by
 * label. A rename broke that match, and a cabled patch-panel port was then dropped as
 * "removed safe" because the edge check didn't know the `-rear` / `-front` handles: its
 * cable was left pointing at a handle that no longer existed.
 *
 * Driven the way the device editor drives it: the form's rows become the new template
 * (buildDeviceTemplate), the edited device is Applied, then the other copies are
 * synced with the template as it was before the edit, in one undo step (updateDeviceAndInstances).
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import old from "./fixtures/oldfile-496c8ce.json";
import { DEVICE_TEMPLATES } from "../deviceLibrary";
import { deviceEditorFields } from "../deviceEditorDirty";
import { buildEditorDeviceData } from "../deviceEditorApply";
import { buildDeviceTemplate, portToDraft, relinkPortsToTemplate, templatePortLinks, updatedTemplateLabel, type PortDraft } from "../deviceTemplateBuild";
import { findPortByHandle } from "../portHandles";
import { getTemplateDrift, keptPortsMessage } from "../templateSync";
import type { DeviceData, DeviceTemplate, SchematicFile } from "../types";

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

const OLD_A = "custom-1796838839447";
const LIB_PANEL = "c0a80101-00ed-4000-8000-000000000313"; // bundled XLR Patch Panel 12-Port
const A_ORIGIN = "device-86", A_STRIPPED = "device-87", A_LINKED = "device-88";
const D_EDITED = "device-90", D_STRIPPED = "device-91", D_LINKED = "device-92";

const st = () => useSchematicStore.getState();
const device = (id: string) => st().nodes.find((n) => n.id === id)!.data as DeviceData;
const edge = (id: string) => st().edges.find((e) => e.id === id)!;
const oldA = () => structuredClone(old.customTemplates[0]) as unknown as DeviceTemplate;

beforeEach(() => {
  st().importFromJSON(structuredClone(old.file) as unknown as SchematicFile);
  useSchematicStore.setState({ customTemplates: [oldA()] });
});

/** No connection may point at a handle its device doesn't have. */
function expectEveryHandleResolves() {
  const s = st();
  for (const e of s.edges) {
    for (const [nodeId, handle] of [[e.source, e.sourceHandle], [e.target, e.targetHandle]] as const) {
      const n = s.nodes.find((x) => x.id === nodeId);
      if (n?.type !== "device") continue;
      expect(findPortByHandle(n.data as DeviceData, handle ?? ""), `${e.id}: ${nodeId} ${handle}`).toBeDefined();
    }
  }
}

/** The editor's Update User Template (fork=false) / Update as Custom (fork=true) from `editedId`
 *  with `rows` as the form, then the "update N other instances" propagation. */
let lastResult: ReturnType<ReturnType<typeof st>["updateDeviceAndInstances"]>;
function updateFrom(editedId: string, rows: PortDraft[], fork: boolean): DeviceTemplate {
  const d = device(editedId);
  const sourceId = d.templateId!;
  const previous = fork
    ? DEVICE_TEMPLATES.find((t) => t.id === sourceId)!
    : st().customTemplates.find((t) => t.id === sourceId)!;
  const form = {
    ...deviceEditorFields(d), ports: rows, existing: d, sourcePorts: previous.ports,
    headerColor: { deviceHeaderColor: undefined, edited: false, savedHeaderColor: undefined, projectDefault: undefined, appDefault: undefined },
  };
  const tpl = fork
    ? buildDeviceTemplate(form, { id: "custom-fork", version: 1, label: "Panel (Custom)" })
    : buildDeviceTemplate(form, {
      id: sourceId, version: (previous.version ?? 0) + 1,
      label: updatedTemplateLabel(previous.label, form.label, d.label),
    });
  if (fork) st().addCustomTemplate(tpl); else st().updateCustomTemplate(sourceId, tpl);
  const relinked = relinkPortsToTemplate(rows, templatePortLinks(rows, d, tpl), d);
  lastResult = st().updateDeviceAndInstances(editedId,
    buildEditorDeviceData(d, deviceEditorFields(d), relinked, d.hiddenPorts ?? [], { templateId: tpl.id, templateVersion: tpl.version }),
    sourceId, tpl, previous);
  return tpl;
}

const renamed = (id: string, from: string, to: string) =>
  device(id).ports.map((p) => (p.label === from ? { ...portToDraft(p), label: to } : portToDraft(p)));

describe("Update User Template on old-app data (#463)", () => {
  it("a rename keeps the stripped copy's port, its id and its cable, and links it", () => {
    const strippedBefore = device(A_STRIPPED).ports;
    const linkedBefore = device(A_LINKED);
    const tpl = updateFrom(A_ORIGIN, renamed(A_ORIGIN, "Port 9", "Port 9 RENAMED"), false);
    expect(tpl.ports[8]).toMatchObject({ id: "tpl-8", label: "Port 9 RENAMED" });

    const after = device(A_STRIPPED).ports;
    expect(after.map((p) => p.id)).toEqual(strippedBefore.map((p) => p.id));
    const port9 = after.find((p) => p.id === "p1796838841629-2-8")!;
    expect(port9.templatePortId).toBe("tpl-8");
    // Every port is now linked, so the next sync goes by id.
    expect(after.every((p) => p.templatePortId === `tpl-${after.indexOf(p)}`)).toBe(true);
    expect(edge("edge-90").targetHandle).toBe("p1796838841629-2-8-rear");

    // Neither copy had renamed the port, so both take the new name (#473); the linked copy's
    // ports are otherwise untouched.
    expect(port9.label).toBe("Port 9 RENAMED");
    expect(device(A_LINKED).ports).toEqual(
      linkedBefore.ports.map((p) => (p.label === "Port 9" ? { ...p, label: "Port 9 RENAMED" } : p)));
    expectEveryHandleResolves();
  });

  it("delete a middle port together with the rename: exactly that port goes, the renamed one stays", () => {
    const strippedBefore = device(A_STRIPPED).ports;
    const rows = renamed(A_ORIGIN, "Port 9", "Port 9 RENAMED").filter((r) => r.label !== "Port 6");
    updateFrom(A_ORIGIN, rows, false);
    const expected = strippedBefore.filter((p) => p.label !== "Port 6").map((p) => p.id);
    expect(device(A_STRIPPED).ports.map((p) => p.id)).toEqual(expected);
    expect(device(A_LINKED).ports.map((p) => p.templatePortId)).not.toContain("tpl-5");
    expect(device(A_LINKED).ports).toHaveLength(11);
    expectEveryHandleResolves();
  });

  it("a wired pass-through port whose template port is deleted stays as an orphan with its cable", () => {
    // Port 9 is cabled on the stripped copy (edge-90), Port 3 on the linked one (edge-91).
    const rows = device(A_ORIGIN).ports.map(portToDraft).filter((r) => r.label !== "Port 9" && r.label !== "Port 3");
    updateFrom(A_ORIGIN, rows, false);
    expect(device(A_STRIPPED).ports.some((p) => p.id === "p1796838841629-2-8")).toBe(true);
    expect(device(A_LINKED).ports.some((p) => p.id === "p1796838843363-3-2")).toBe(true);
    // Unwired ports of the deleted template ports do go.
    expect(device(A_STRIPPED).ports.some((p) => p.id === "p1796838841629-2-2")).toBe(false);
    expect(edge("edge-90").targetHandle).toBe("p1796838841629-2-8-rear");
    expect(edge("edge-91").targetHandle).toBe("p1796838843363-3-2-rear");
    expectEveryHandleResolves();
  });

  it("a copy still carrying library links (old Save as User Template + Cancel) keeps every port", () => {
    // device-92 links to the bundled panel (port-4102…), but is re-pointed at OLD-A, as an
    // old-app copy saved as a user template and then cancelled is. Cabled on Ports 3/5/7.
    st().patchDeviceData(D_LINKED, { templateId: OLD_A });
    const before = device(D_LINKED).ports.map((p) => p.id);
    updateFrom(A_ORIGIN, renamed(A_ORIGIN, "Port 9", "Port 9 RENAMED"), false);
    expect(device(D_LINKED).ports.map((p) => p.id)).toEqual(before);
    expect(device(D_LINKED).ports.every((p) => p.templatePortId?.startsWith("tpl-"))).toBe(true);
    for (const id of ["edge-97", "edge-98", "edge-99"]) expect(edge(id).target).toBe(D_LINKED);
    expectEveryHandleResolves();
  });

  it("duplicate labels in the previous template: no guess — the cabled port is kept, not linked to either", () => {
    // Previous template: tpl-8 and tpl-11 both "Port 9". New: tpl-8 renamed, tpl-11 "Port 12".
    const previous = oldA();
    previous.ports[11] = { ...previous.ports[11], label: "Port 9" };
    const next: DeviceTemplate = {
      ...oldA(), version: 1,
      ports: oldA().ports.map((p) => (p.id === "tpl-8" ? { ...p, label: "Port 9 RENAMED" } : p)),
    };
    useSchematicStore.setState({ customTemplates: [next] });
    st().propagateTemplateToInstances(OLD_A, next, A_ORIGIN, previous);
    const port9 = device(A_STRIPPED).ports.find((p) => p.id === "p1796838841629-2-8");
    expect(port9).toBeDefined();
    expect(port9!.templatePortId).toBeUndefined();
    expect(edge("edge-90").targetHandle).toBe("p1796838841629-2-8-rear");
    expectEveryHandleResolves();
  });
});

describe("Update as Custom on a bundled template, old-app data (#463)", () => {
  it("a rename keeps the stripped copy's port, its id and its cable, and links it", () => {
    const bundled = DEVICE_TEMPLATES.find((t) => t.id === LIB_PANEL)!;
    const strippedBefore = device(D_STRIPPED).ports;
    const linkedBefore = device(D_LINKED).ports;
    const fork = updateFrom(D_EDITED, renamed(D_EDITED, "Port 4", "Port 4 RENAMED"), true);
    expect(fork.ports.map((p) => p.id)).toEqual(bundled.ports.map((p) => p.id));

    const after = device(D_STRIPPED);
    expect(after.templateId).toBe(fork.id);
    expect(after.ports.map((p) => p.id)).toEqual(strippedBefore.map((p) => p.id));
    expect(after.ports.find((p) => p.id === "p1796838850016-6-3")!.templatePortId).toBe(bundled.ports[3].id);
    expect(edge("edge-95").targetHandle).toBe("p1796838850016-6-3-rear");
    expect(device(D_LINKED).ports.map((p) => p.id)).toEqual(linkedBefore.map((p) => p.id));
    expectEveryHandleResolves();
  });
});

describe("syncDeviceWithTemplate keeps any cabled port the template dropped, whatever the face", () => {
  it("bare, -in/-out and -rear/-front handles all count as cabled", async () => {
    const { syncDeviceWithTemplate } = await import("../templateSync");
    const dev = {
      label: "Panel", deviceType: "patch-panel",
      ports: [
        { id: "keep", label: "Keep", signalType: "analog-audio", direction: "passthrough", templatePortId: "t-keep" },
        { id: "pf", label: "Front", signalType: "analog-audio", direction: "passthrough", templatePortId: "t-pf" },
        { id: "bi", label: "Bi", signalType: "ethernet", direction: "bidirectional", templatePortId: "t-bi" },
        { id: "out", label: "Out", signalType: "analog-audio", direction: "output", templatePortId: "t-out" },
        { id: "free", label: "Free", signalType: "analog-audio", direction: "passthrough", templatePortId: "t-free" },
      ],
    } as unknown as DeviceData;
    const tpl = { id: "t", label: "Panel", deviceType: "patch-panel", ports: [{ id: "t-keep", label: "Keep", signalType: "analog-audio", direction: "passthrough" }] } as unknown as DeviceTemplate;
    const edges = [
      { id: "e1", source: "x", sourceHandle: "o", target: "dev", targetHandle: "pf-front" },
      { id: "e2", source: "dev", sourceHandle: "bi-out", target: "x", targetHandle: "i" },
      { id: "e3", source: "dev", sourceHandle: "out", target: "x", targetHandle: "i2" },
    ] as never;
    const { updatedData, preview } = syncDeviceWithTemplate(dev, tpl, "dev", edges);
    expect(preview.portsOrphanedWithEdges.map((p) => p.id).sort()).toEqual(["bi", "out", "pf"]);
    expect(preview.portsRemovedSafe.map((p) => p.id)).toEqual(["free"]);
    for (const e of edges as { source: string; sourceHandle: string; target: string; targetHandle: string }[]) {
      const h = e.source === "dev" ? e.sourceHandle : e.targetHandle;
      expect(findPortByHandle(updatedData, h), h).toBeDefined();
    }
  });
});

describe("port renames reach copies that never renamed the port (#473)", () => {
  const relabel = (id: string, from: string, to: string) =>
    st().patchDeviceData(id, { ports: device(id).ports.map((p) => (p.label === from ? { ...p, label: to } : p)) });
  const labelsOf = (id: string) => device(id).ports.map((p) => p.label);

  it("Update User Template: a name changed on the copy is kept, untouched ports follow", () => {
    relabel(A_LINKED, "Port 9", "FOH Vox");
    const rows = renamed(A_ORIGIN, "Port 9", "Mic 9").map((r) => (r.label === "Port 2" ? { ...r, label: "Mic 2" } : r));
    updateFrom(A_ORIGIN, rows, false);
    expect(labelsOf(A_LINKED)[8]).toBe("FOH Vox");
    expect(labelsOf(A_LINKED)[1]).toBe("Mic 2");
    expect(labelsOf(A_STRIPPED)[8]).toBe("Mic 9");
    expectEveryHandleResolves();
  });

  it("Update as Custom: same rule, against the library template", () => {
    relabel(D_LINKED, "Port 4", "Stage 4");
    updateFrom(D_EDITED, renamed(D_EDITED, "Port 4", "Mic 4"), true);
    expect(labelsOf(D_LINKED)[3]).toBe("Stage 4");
    expect(labelsOf(D_STRIPPED)[3]).toBe("Mic 4");
    expectEveryHandleResolves();
  });

  it("two ports swapping names follow by port, with their cables", () => {
    const ids = device(A_STRIPPED).ports.map((p) => p.id);
    const rows = device(A_ORIGIN).ports.map(portToDraft);
    [rows[7].label, rows[8].label] = [rows[8].label, rows[7].label];
    updateFrom(A_ORIGIN, rows, false);
    expect(device(A_STRIPPED).ports.map((p) => p.id)).toEqual(ids);
    expect(labelsOf(A_STRIPPED).slice(7, 9)).toEqual(["Port 9", "Port 8"]);
    expect(edge("edge-90").targetHandle).toBe("p1796838841629-2-8-rear");
  });

  it("previous template unavailable: every copy keeps its names", () => {
    const next: DeviceTemplate = { ...oldA(), version: 1, ports: oldA().ports.map((p) => ({ ...p, label: `New ${p.label}` })) };
    const before = labelsOf(A_LINKED);
    st().propagateTemplateToInstances(OLD_A, next, A_ORIGIN);
    expect(labelsOf(A_LINKED)).toEqual(before);
  });
});

describe("one update, one undo step (#474)", () => {
  for (const fork of [false, true]) {
    it(fork ? "Update as Custom" : "Update User Template", () => {
      const edited = fork ? D_EDITED : A_ORIGIN;
      const before = structuredClone({ nodes: st().nodes, edges: st().edges.map((e) => e.id) });
      const undoBefore = st().undoSize;
      updateFrom(edited, renamed(edited, "Port 4", "Mic 4").filter((r) => r.label !== "Port 6"), fork);
      expect(st().undoSize).toBe(undoBefore + 1);
      const after = structuredClone(st().nodes);
      st().undo();
      expect(st().nodes).toEqual(before.nodes);
      expect(st().edges.map((e) => e.id)).toEqual(before.edges);
      st().redo();
      expect(st().nodes).toEqual(after);
    });
  }
});

describe("Update User Template and the template's name (#474)", () => {
  it("updating from the numbered device OLD-A 1 leaves the template called OLD-A", () => {
    expect(device(A_ORIGIN).label).toBe("OLD-A 1");
    expect(updateFrom(A_ORIGIN, renamed(A_ORIGIN, "Port 9", "Mic 9"), false).label).toBe("OLD-A");
  });

  it("only a name typed in this editing session renames it", () => {
    expect(updatedTemplateLabel("OLD-A", "Stage Left", "Stage Left")).toBe("OLD-A"); // named earlier
    expect(updatedTemplateLabel("OLD-A", " Panel 12 ", "OLD-A 1")).toBe("Panel 12");
    expect(updatedTemplateLabel("OLD-A", "  ", "OLD-A 1")).toBe("OLD-A");
  });
});

describe("ports kept because they are cabled are reported (#474)", () => {
  it("names the device and the port", () => {
    updateFrom(A_ORIGIN, device(A_ORIGIN).ports.map(portToDraft).filter((r) => r.label !== "Port 9"), false);
    expect(lastResult.kept).toEqual([{ deviceLabel: "OLD-A copy2", portLabels: ["Port 9"] }]);
    expect(keptPortsMessage(lastResult.kept)).toBe(
      "Kept ports that aren't in the template because they are still connected: OLD-A copy2 (Port 9)");
  });

  it("is silent when nothing was kept, and short when a lot was", () => {
    expect(keptPortsMessage([])).toBeNull();
    const many = Array.from({ length: 5 }, (_, i) => ({ deviceLabel: `D${i}`, portLabels: ["In"] }));
    expect(keptPortsMessage(many)).toMatch(/D0 \(In\), D1 \(In\), D2 \(In\) and 2 more devices$/);
  });
});

describe("the notice on devices with no template version (#474)", () => {
  /** The template updated while another schematic was open: nothing here was synced. */
  const updatedElsewhere = (ports: DeviceTemplate["ports"]) =>
    useSchematicStore.setState({ customTemplates: [{ ...oldA(), version: 1, ports }] });
  const drift = (id: string) => getTemplateDrift(device(id), st().customTemplates);

  it("appears when the template really changed, as version 0, for linked and stripped copies", () => {
    updatedElsewhere(oldA().ports.filter((p) => p.id !== "tpl-8"));
    expect(drift(A_LINKED)).toMatchObject({ deviceVersion: 0, currentVersion: 1 });
    expect(drift(A_STRIPPED)).toMatchObject({ deviceVersion: 0, currentVersion: 1 });
    // Applying it keeps the cabled Port 9, and the notice is gone.
    st().syncDeviceFromTemplate(A_STRIPPED);
    expect(drift(A_STRIPPED)).toBeNull();
    expect(device(A_STRIPPED).ports.some((p) => p.id === "p1796838841629-2-8")).toBe(true);
    expectEveryHandleResolves();
  });

  it("a connector change alone counts, and the update names the port", () => {
    updatedElsewhere(oldA().ports.map((p, i) => (i === 0 ? { ...p, frontConnectorType: "bnc" as const } : p)));
    expect(drift(A_LINKED)).not.toBeNull();
    expect(st().syncDeviceFromTemplate(A_LINKED)!.preview.portsUpdated.map((p) => p.label)).toEqual(["Port 1"]);
  });

  it("stays away when the template was updated without a real difference, or never updated", () => {
    expect(drift(A_LINKED)).toBeNull();
    updatedElsewhere(oldA().ports);
    expect(drift(A_LINKED)).toBeNull();
    expect(drift(A_STRIPPED)).toBeNull();
  });

  it("a template port rename alone is no notice: Apply would keep the name (#473)", () => {
    updatedElsewhere(oldA().ports.map((p) => (p.id === "tpl-8" ? { ...p, label: "Mic 9" } : p)));
    expect(drift(A_LINKED)).toBeNull();
  });
});
