/**
 * #474 — devices saved without a template version count as version 0, which must not put a
 * "Template updated" notice on every device of an old schematic.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { DEVICE_TEMPLATES, CARD_TEMPLATES } from "../deviceLibrary";
import { getBundledTemplates } from "../templateApi";
import { getTemplateDrift, syncDeviceWithTemplate } from "../templateSync";
import { buildDeviceTemplate, portToDraft, type PortDraft } from "../deviceTemplateBuild";
import { deviceEditorFields } from "../deviceEditorDirty";
import { revertToTemplatePorts } from "../deviceEditorApply";
import type { ConnectionEdge, DeviceData, DeviceNode, DeviceTemplate, Port } from "../types";

let useSchematicStore: typeof import("../store")["useSchematicStore"];
beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: () => null, setItem() {}, removeItem() {}, clear() {}, key: () => null, length: 0,
  };
  ({ useSchematicStore } = await import("../store"));
});
beforeEach(() => useSchematicStore.setState({ nodes: [], edges: [], customTemplates: [] }));

/** A device placed from `t`, as an older build saved it. */
function placedOld(t: DeviceTemplate, stripLinks = false): DeviceData {
  useSchematicStore.setState({ nodes: [], edges: [] });
  useSchematicStore.getState().addDevice(t, { x: 0, y: 0 });
  const { templateVersion: _v, ...d } = (useSchematicStore.getState().nodes[0] as DeviceNode).data;
  return (stripLinks ? { ...d, ports: d.ports.map(({ templatePortId: _t, ...p }) => p) } : d) as DeviceData;
}

const VERSIONED = { id: "custom-x", version: 3 };

const base: DeviceTemplate = {
  ...VERSIONED, deviceType: "switcher", label: "Sw", powerDrawW: 40,
  ports: [
    { id: "t-1", label: "In", signalType: "sdi", direction: "input", connectorType: "bnc" },
    { id: "t-2", label: "Out", signalType: "sdi", direction: "output", connectorType: "bnc" },
  ],
};

describe("no version on the device", () => {
  for (const stripLinks of [false, true]) {
    it(`no notice on any library device that matches its template${stripLinks ? ", port links stripped" : ""}`, () => {
      const flagged = [...DEVICE_TEMPLATES, ...CARD_TEMPLATES].filter((t) => {
        const updated = { ...t, ...VERSIONED };
        return getTemplateDrift(placedOld(updated, stripLinks), [updated]) !== null;
      });
      expect(flagged.map((t) => t.label)).toEqual([]);
    });
  }

  it("a changed spec or an added port is a notice; a version on the device still decides alone", () => {
    const d = placedOld(base);
    expect(getTemplateDrift(d, [{ ...base, powerDrawW: 55 }])).toMatchObject({ deviceVersion: 0, currentVersion: 3 });
    expect(getTemplateDrift(d, [{ ...base, ports: [...base.ports, { ...base.ports[0], id: "t-3", label: "In 2" }] }])).not.toBeNull();
    expect(getTemplateDrift({ ...d, templateVersion: 3 }, [{ ...base, powerDrawW: 55 }])).toBeNull();
    expect(getTemplateDrift({ ...d, templateVersion: 2 }, [base])).not.toBeNull();
  });

  it("a user's edit is no notice against a library template that was never updated", () => {
    const lib = getBundledTemplates()[0];
    const edited = { ...placedOld(lib), powerDrawW: 12345 };
    try {
      lib.version = 1; // what the live library calls a template nobody has edited since
      expect(getTemplateDrift(edited)).toBeNull();
      lib.version = 2;
      expect(getTemplateDrift(edited)).not.toBeNull();
    } finally {
      delete lib.version;
    }
  });

  it("links to another numbering of the same ports are recovered by name, cables included", () => {
    const d = placedOld({ ...base, ports: base.ports.map((p) => ({ ...p, id: `offline-${p.id}` })) });
    expect(getTemplateDrift(d, [base])).toBeNull();
    const cable = { id: "e", source: "dev", sourceHandle: d.ports[1].id, target: "x", targetHandle: "i" } as ConnectionEdge;
    const { updatedData } = syncDeviceWithTemplate(d, base, "dev", [cable]);
    expect(updatedData.ports.map((p) => p.id)).toEqual(d.ports.map((p) => p.id));
    expect(updatedData.ports.map((p) => p.templatePortId)).toEqual(["t-1", "t-2"]);
  });

  it("a sync keeps the name reports use and the cable-accessory flags, which no template carries", () => {
    const snake = DEVICE_TEMPLATES.find((t) => t.deviceType === "cable-accessory" && t.ports.some((p) => p.isMulticable && p.connectorType === "none"))
      ?? DEVICE_TEMPLATES.find((t) => t.deviceType === "cable-accessory")!;
    const d = placedOld(snake);
    expect(d.isCableAccessory).toBe(true);
    const { updatedData, preview } = syncDeviceWithTemplate(d, { ...snake, version: 9 }, "dev", []);
    expect(updatedData).toMatchObject({ model: snake.label, isCableAccessory: true });
    expect(updatedData.integratedWithCable).toBe(d.integratedWithCable);
    expect(preview.factualChanges).toEqual([]);
  });
});

/**
 * Bundled port ids once shifted between releases, so an old device's links can name ids that
 * its template now gives to other ports. A sync may add ports or keep extras, but must never
 * turn a port with a cable on it into another port.
 */
describe("links written under an older numbering of the template", () => {
  const mk = (id: string, label: string, direction: Port["direction"]): Port =>
    ({ id, label, signalType: "sdi", direction, connectorType: "bnc" });

  /** A device whose port i links to `linkIds[i]` and is truly template port `truth[i]`, or gone (undefined). */
  function sync(ports: Port[], linkIds: string[], template: DeviceTemplate, rename: (i: number) => boolean = () => false, previous?: DeviceTemplate) {
    const device = {
      label: "Old", deviceType: "x", templateId: template.id,
      ports: ports.map((p, i) => ({ ...p, id: `d${i}`, label: rename(i) ? `Mine ${i}` : p.label, templatePortId: linkIds[i] })),
    } as DeviceData;
    const cables = device.ports.map((p, i) => ({
      id: `e${i}`, source: "dev", target: `x${i}`, targetHandle: "i",
      sourceHandle: p.direction === "bidirectional" ? `${p.id}-out` : p.direction === "passthrough" ? `${p.id}-rear` : p.id,
    }) as ConnectionEdge);
    return { device, ...syncDeviceWithTemplate(device, template, "dev", cables, previous) };
  }

  const kind = (p: Port) => `${p.direction}/${p.signalType}/${p.connectorType}`;

  /**
   * Cabled ports that were lost, or whose name or kind changed, or that became a template port
   * they never were. For a port the user renamed, a neighbour of the same kind is allowed: its
   * name says nothing, so a renumbering and a plain rename look alike, and the user sees the
   * same port, name and cable either way.
   */
  function moved(r: ReturnType<typeof sync>, truth: (string | undefined)[]): string[] {
    return r.device.ports.flatMap((before, i) => {
      const after = r.updatedData.ports.find((p) => p.id === before.id);
      if (!after) return [`${before.label} lost`];
      if (after.label !== before.label || kind(after) !== kind(before)) return [`${before.label} (${kind(before)}) is now ${after.label} (${kind(after)})`];
      const adopted = !r.preview.portsOrphanedWithEdges.some((p) => p.id === before.id);
      return adopted && !before.label.startsWith("Mine ") && after.templatePortId !== truth[i]
        ? [`${before.label} became ${after.templatePortId}, not ${truth[i]}`] : [];
    });
  }

  /** Library ids are what shifted, so these run as library templates: `t` with its own id. */
  const newer = (t: DeviceTemplate, ports: Port[] = t.ports): DeviceTemplate => ({ ...t, version: 3, ports });

  it("a router shifted by 16 of its 20 ports: the cabled Out 7 stays Out 7", () => {
    const names = [...Array.from({ length: 10 }, (_, i) => mk("", `In ${i + 1}`, "input")), ...Array.from({ length: 10 }, (_, i) => mk("", `Out ${i + 1}`, "output"))];
    const router: DeviceTemplate = { id: "zz-library-router", version: 2, deviceType: "router", label: "Router", powerDrawW: 50, ports: names.map((p, i) => ({ ...p, id: `port-${116 + i}` })) };
    const library = getBundledTemplates();
    library.push(router);
    try {
      const r = sync(names, names.map((_, i) => `port-${100 + i}`), router);
      expect(getTemplateDrift(r.device)).not.toBeNull();
      expect(r.updatedData.ports.map((p) => [p.id, p.label, p.direction])).toEqual(names.map((p, i) => [`d${i}`, p.label, p.direction]));
      expect(r.preview).toMatchObject({ portsAdded: [], portsUpdated: [], portsOrphanedWithEdges: [] });
      delete router.powerDrawW;
      expect(getTemplateDrift(r.device)).toBeNull();
    } finally {
      library.splice(library.indexOf(router), 1);
    }
  });

  // First port id each of these had in a real 2026 schematic (WeirdRoomReroute; its devices have
  // no template version and unchanged port names). The library has since moved them by 16 to 61.
  it.each([
    ["TV", 1715], ["Datapath FX4 SDI", 3423], ["BMD SDI→HDMI", 2763], ["Ethernet Switch (8-port)", 3169],
    ["Panasonic DZ13K", 3536], ["Mouse", 3644], ["TB (M) → HDMI (F) Adapter", 2836], ["PTZOptics Move SE", 29],
  ])("real file: %s, linked from port-%i on", (label, first) => {
    const t = newer(DEVICE_TEMPLATES.find((x) => x.label === label)!);
    const r = sync(t.ports, t.ports.map((_, i) => `port-${first + i}`), t);
    expect(moved(r, t.ports.map((p) => p.id))).toEqual([]);
    expect(r.preview).toMatchObject({ portsAdded: [], portsUpdated: [], portsOrphanedWithEdges: [] });
  });

  // Every bundled template, every port cabled, with no / some / late / all ports renamed by the user.
  const renames: [string, (i: number, n: number) => boolean][] = [
    ["no renames", () => false], ["every third renamed", (i) => i % 3 === 1],
    ["second half renamed", (i, n) => i >= n / 2], ["all renamed", () => true],
  ];
  const all = [...DEVICE_TEMPLATES, ...CARD_TEMPLATES].filter((t) => t.ports.length > 0);
  for (const [name, renamed] of renames) {
    it(`any small shift, all links but the outermost still in range: ${name}`, () => {
      const wrong = all.flatMap((t) => [-3, -2, -1, 1, 2, 3].flatMap((shift) => {
        const n = t.ports.length;
        const template = newer(t, t.ports.map((p, i) => ({ ...p, id: `port-${100 + i}`, normalledTo: undefined, normalling: undefined })));
        const r = sync(template.ports, template.ports.map((_, i) => `port-${100 + i + shift}`), template, (i) => renamed(i, n));
        return moved(r, template.ports.map((p) => p.id)).map((m) => `${t.label} ${shift}: ${m}`);
      }));
      expect(wrong).toEqual([]);
    });

    it(`a port inserted or removed in the middle, later ones renumbered: ${name}`, () => {
      const wrong = all.flatMap((t) => {
        const n = t.ports.length, at = n >> 1;
        const old = t.ports.map((p) => ({ ...p, normalledTo: undefined, normalling: undefined }));
        const links = old.map((_, i) => `port-${100 + i}`);
        const number = (ports: Port[]) => newer(t, ports.map((p, i) => ({ ...p, id: `port-${100 + i}` })));
        const inserted = sync(old, links, number([...old.slice(0, at), { ...old[at], label: "Brand new" }, ...old.slice(at)]), (i) => renamed(i, n));
        const removed = sync(old, links, number(old.filter((_, i) => i !== at)), (i) => renamed(i, n));
        return [
          ...moved(inserted, old.map((_, i) => `port-${100 + i + (i >= at ? 1 : 0)}`)),
          ...moved(removed, old.map((_, i) => (i === at ? undefined : `port-${100 + i - (i > at ? 1 : 0)}`))),
        ].map((m) => `${t.label}: ${m}`);
      });
      expect(wrong).toEqual([]);
    });
  }

  // Correct links: the numbering didn't change, the user did things to the copy.
  for (const [route, direct] of [["the notice", false], ["Update User Template / Update as Custom", true]] as const) {
    it(`one port deleted and all others renamed: no cabled port is duplicated, through ${route}`, () => {
      const wrong = all.flatMap((t) => [0, t.ports.length >> 1, t.ports.length - 1].flatMap((gone) => {
        const kept = t.ports.filter((_, i) => i !== gone);
        const r = sync(kept, kept.map((p) => p.id), newer(t), () => true, direct ? t : undefined);
        const extras = r.preview.portsOrphanedWithEdges.length;
        const strayed = r.device.ports.filter((p) => r.updatedData.ports.find((q) => q.id === p.id)?.templatePortId !== p.templatePortId);
        return extras || strayed.length || r.preview.portsAdded.length !== 1 ? [`${t.label} without port ${gone}: ${extras} extras, ${strayed.length} strayed`] : [];
      }));
      expect(wrong).toEqual([]);
    });
  }

  it("two ports of different kinds with their names swapped: each cable stays on its kind of port", () => {
    const wrong = all.flatMap((t) => {
      const j = t.ports.findIndex((p) => kind(p) !== kind(t.ports[0]));
      if (j < 0) return [];
      const swapped = t.ports.map((p, i) => (i === 0 ? { ...p, label: t.ports[j].label } : i === j ? { ...p, label: t.ports[0].label } : p));
      return [0, 1].flatMap((shift) => {
        const template = newer(t, t.ports.map((p, i) => ({ ...p, id: `port-${100 + i}`, normalledTo: undefined, normalling: undefined })));
        const r = sync(swapped, swapped.map((_, i) => `port-${100 + i + shift}`), template);
        return r.device.ports.flatMap((p) => {
          const after = r.updatedData.ports.find((q) => q.id === p.id);
          return !after || kind(after) !== kind(p) ? [`${t.label} ${shift}: ${p.label}`] : [];
        });
      });
    });
    expect(wrong).toEqual([]);
  });

  it.each([["the notice", false], ["Update User Template / Update as Custom", true]] as const)(
    "two same-kind names swapped and all others renamed: no cabled port is duplicated or moved, through %s", (_route, direct) => {
      let tried = 0;
      const wrong = all.flatMap((t) => {
        const unique = (p: Port) => t.ports.filter((q) => q.label === p.label).length === 1;
        const a = t.ports.findIndex((p, i) => unique(p) && t.ports.some((q, j) => j > i && unique(q) && kind(q) === kind(p)));
        if (a < 0) return [];
        const b = t.ports.findIndex((q, j) => j > a && unique(q) && kind(q) === kind(t.ports[a]));
        tried++;
        const ports = t.ports.map((p, i) => ({ ...p, label: i === a ? t.ports[b].label : i === b ? t.ports[a].label : p.label }));
        const r = sync(ports, t.ports.map((p) => p.id), newer(t), (i) => i !== a && i !== b, direct ? t : undefined);
        const strayed = r.device.ports.filter((p) => {
          const after = r.updatedData.ports.find((q) => q.id === p.id);
          return after?.templatePortId !== p.templatePortId || after?.label !== p.label;
        });
        return strayed.length || r.preview.portsAdded.length || r.preview.portsOrphanedWithEdges.length ? [t.label] : [];
      });
      expect(wrong).toEqual([]);
      expect(tried).toBeGreaterThan(200);
    });

  // Update as Custom / Update User Template on one copy, the others follow. Either may carry
  // links from an older numbering; `shift` is how far the template's ids have moved since.
  describe("a template built from one old copy, followed by another", () => {
    const NO_COLOR = { deviceHeaderColor: undefined, edited: false, savedHeaderColor: undefined, projectDefault: undefined, appDefault: undefined };
    const numbered = DEVICE_TEMPLATES.filter((t) => t.ports.length >= 3 && !t.slots?.length && t.ports.every((p) => /^port-\d+$/.test(p.id)));
    const older = (id: string, shift: number) => id.replace(/\d+$/, (n) => String(Number(n) - shift));
    const copy = (t: DeviceTemplate, prefix: string, shift: number) => ({
      label: "D", deviceType: t.deviceType, templateId: t.id,
      ports: t.ports.map((p, i) => ({ ...p, id: `${prefix}${i}`, normalledTo: undefined, normalling: undefined, templatePortId: older(p.id, shift) })),
    }) as DeviceData;
    const build = (d: DeviceData, source: DeviceTemplate, id: string, rows: PortDraft[] = d.ports.map(portToDraft)) =>
      buildDeviceTemplate({ ...deviceEditorFields(d), ports: rows, existing: d, sourcePorts: source.ports, headerColor: NO_COLOR }, { id, version: 1 });

    function follow(source: DeviceTemplate, id: string, editedShift: number, otherShift: number): string[] {
      const next = build(copy(source, "a", editedShift), source, id);
      const other = copy(source, "d", otherShift);
      const cables = other.ports.map((p, i) => ({
        id: `e${i}`, source: "dev", target: `x${i}`, targetHandle: "i",
        sourceHandle: p.direction === "bidirectional" ? `${p.id}-out` : p.direction === "passthrough" ? `${p.id}-rear` : p.id,
      }) as ConnectionEdge);
      const r = syncDeviceWithTemplate(other, next, "dev", cables, source);
      const same = r.updatedData.ports.length === other.ports.length && other.ports.every((p, i) => {
        const after = r.updatedData.ports.find((q) => q.id === p.id);
        return after?.label === p.label && kind(after) === kind(p) && after.templatePortId === source.ports[i].id;
      });
      return same && !r.preview.portsOrphanedWithEdges.length && !r.preview.portsAdded.length ? [] : [source.label];
    }

    it.each([[0, 0], [0, 2], [2, 2], [2, 0], [5, 5], [16, 16], [0, 16], [16, 0]])(
      "library ids moved by %i for the edited copy and %i for the other: every cable stays put", (edited, other) => {
        expect(numbered.length).toBeGreaterThan(300);
        expect(numbered.flatMap((t) => follow(t, "custom-9", edited, other))).toEqual([]);
      });

    it.each([1, 2])("a user template whose tpl-N ids moved by %i: every cable stays put", (shift) => {
      expect(numbered.flatMap((t) => {
        const stored = { ...t, id: "custom-55", ports: t.ports.map((p, i) => ({ ...p, id: `tpl-${i + shift}`, normalledTo: undefined, normalling: undefined })) };
        return follow(stored, "custom-55", shift, shift);
      })).toEqual([]);
    });

    it("an edit made in the same session keeps the port's id; Revert to Template first keeps the template's ids", () => {
      const wrong = numbered.flatMap((t) => {
        const d = copy(t, "a", 2);
        const ids = t.ports.map((p) => p.id);
        const edited = d.ports.map((p, i) => ({ ...portToDraft(p), ...(i === 1 ? { label: "Renamed now", connectorType: "other" as const } : {}) }));
        const reverted = revertToTemplatePorts(t.ports, d);
        return [edited, reverted].flatMap((rows, k) =>
          build(d, t, "custom-9", rows).ports.every((p, i) => p.id === ids[i]) ? [] : [`${t.label} ${k ? "reverted" : "edited"}`]);
      });
      expect(wrong).toEqual([]);
    });
  });

  it("first Update User Template on a template saved from a library device: a renamed copy with a port deleted gains only that port", () => {
    const lib = DEVICE_TEMPLATES.find((t) => t.label === "BMD SDI DA 1x8")!;
    const user: DeviceTemplate = { ...lib, id: "custom-1", version: undefined }; // keeps the library's port ids
    const kept = lib.ports.filter((_, i) => i !== 2);
    const r = sync(kept, kept.map((p) => p.id), { ...user, version: 1, powerDrawW: 12 }, () => true, user);
    expect(r.updatedData.ports).toHaveLength(lib.ports.length);
    expect(r.preview.portsAdded.map((p) => p.label)).toEqual([lib.ports[2].label]);
    expect(r.preview.portsOrphanedWithEdges).toEqual([]);
  });

  it("a user template's links are believed even when it dropped a port and every port here was renamed", () => {
    const ports = ["A", "B", "C"].map((l, i) => mk(`port-${i + 1}`, l, "input"));
    const template: DeviceTemplate = { ...base, ports: [ports[0], ports[2]] };
    const r = sync(ports, ports.map((p) => p.id), template, () => true);
    expect(r.preview.portsAdded).toEqual([]);
    expect(r.preview.portsOrphanedWithEdges.map((p) => p.label)).toEqual(["Mine 1"]);
  });

  it("fewer ports of a shared name than the template has are matched in order (real AW-UE150)", () => {
    const t = newer({ ...base, id: DEVICE_TEMPLATES[0].id }, [
      mk("port-1", "3G-SDI Out", "output"), mk("port-2", "3G-SDI Out", "output"), mk("port-3", "Sync", "input"),
    ]);
    for (const link of [undefined, "port-900"]) {
      const r = sync([t.ports[0]], [link!], t);
      expect(r.updatedData.ports.map((p) => p.label)).toEqual(["3G-SDI Out", "3G-SDI Out", "Sync"]);
      expect(r.updatedData.ports[0]).toMatchObject({ id: "d0", templatePortId: "port-1" });
      expect(r.preview.portsOrphanedWithEdges).toEqual([]);
    }
  });

  it("a port the user renamed keeps its link while a later port confirms the numbering", () => {
    const ports = ["A", "B", "C"].map((l, i) => mk(`port-${i + 1}`, l, "input"));
    const template: DeviceTemplate = { ...base, ports: [...ports, mk("port-4", "D", "input")] };
    const r = sync(ports, ports.map((p) => p.id), template, (i) => i === 1);
    expect(r.updatedData.ports.map((p) => p.label)).toEqual(["A", "Mine 1", "C", "D"]);
    expect(r.preview.portsOrphanedWithEdges).toEqual([]);
    expect(r.preview.portNamesKept).toEqual([{ name: "Mine 1", templateName: "B" }]);
  });
});

describe("specs the template doesn't state", () => {
  const bare = { ...VERSIONED, deviceType: "x", label: "Bare", ports: [] } as DeviceTemplate;
  const sized = { label: "D", deviceType: "x", ports: [], templateId: VERSIONED.id, templateVersion: 2, heightMm: 88.9, weightKg: 4 } as DeviceData;

  it("a height or weight set on the device stays, and is announced as kept, not as a change", () => {
    const { updatedData, preview } = syncDeviceWithTemplate(sized, bare, "dev", []);
    expect(updatedData).toMatchObject({ heightMm: 88.9, weightKg: 4 });
    expect(preview.factualChanges).toEqual([]);
    expect(preview.specsKept).toEqual([{ field: "heightMm", value: 88.9 }, { field: "weightKg", value: 4 }]);
  });

  it("clearing a spec in Update User Template still clears it on copies that had the template's value", () => {
    const previous = { ...bare, version: 2, heightMm: 88.9, weightKg: 9 };
    const { updatedData } = syncDeviceWithTemplate(sized, bare, "dev", [], previous);
    expect(updatedData.heightMm).toBeUndefined();
    expect(updatedData.weightKg).toBe(4);
  });
});
