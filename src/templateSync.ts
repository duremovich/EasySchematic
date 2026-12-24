import type {
  DeviceData,
  DeviceTemplate,
  Port,
  ConnectionEdge,
} from "./types";
import { getTemplateById } from "./templateApi";
import { findPortByHandle } from "./portHandles";
import { countPatches } from "./patchCircuits";
import { NORMALLING_LABELS, normalLinks, unlinked, type NormalLink, type Normalling } from "./normalling";

export interface TemplateDrift {
  template: DeviceTemplate;
  deviceVersion: number;
  currentVersion: number;
}

/**
 * Returns drift info if the device is on a stale template version, else null.
 *
 * A device with no version (placed by an older build, or offline from the bundled library)
 * counts as version 0 (#474). That says it MAY be behind, not that it is, so it only drifts
 * when the update would really change it, and never against a library template still on
 * version 1. Version 1 rows have been corrected in place now and then, but a device stamped
 * version 1 isn't told of that either, and against them nearly every difference on an old
 * device is the user's own edit, which the update would take away.
 *
 * Port names never count: the template's previous version isn't stored, so nothing says
 * whether a name that differs is the template's rename or the user's, and the update this
 * offers keeps the device's (#473).
 */
export function getTemplateDrift(
  device: DeviceData,
  extras?: DeviceTemplate[],
): TemplateDrift | null {
  if (!device.templateId) return null;
  const template = getTemplateById(device.templateId, extras);
  if (!template || template.version == null) return null;
  const deviceVersion = device.templateVersion ?? 0;
  if (template.version <= deviceVersion) return null;
  if (deviceVersion === 0) {
    const inLibrary = getTemplateById(device.templateId) !== undefined;
    if (inLibrary && template.version === 1) return null;
    // Connections only decide whether a dropped port is kept, so none are needed here.
    if (!syncChangesDevice(syncDeviceWithTemplate(device, template, "", []).preview)) return null;
  }
  return { template, deviceVersion, currentVersion: template.version };
}

export interface FactualChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface SyncPreview {
  factualChanges: FactualChange[];
  portsAdded: Port[];
  /** Kept ports whose own properties (connector, signal, name, …) the sync changes. */
  portsUpdated: Port[];
  portsRemovedSafe: Port[];
  portsOrphanedWithEdges: Port[];
  /** Kept like the above, but only patches made on the Patch Bay use them. */
  portsOrphanedWithPatches: Port[];
  /** Circuits whose normal the sync sets, changes or removes, one readable line each. */
  normallingChanges: string[];
  /** Specs set on this device that the sync leaves alone: ones the template doesn't state, and,
   *  with a previous template or an unseen update, ones that differ from it. */
  specsKept: { field: string; value: unknown }[];
  /** Ports that keep a name on this device other than the template's. */
  portNamesKept: { name: string; templateName: string }[];
  /** True when the device keeps normalling of its own that differs from the template's. */
  normallingKept: boolean;
}

export interface SyncResult {
  updatedData: DeviceData;
  preview: SyncPreview;
}

/** Whether applying this sync does anything beyond recording the new version. */
export function syncChangesDevice(preview: SyncPreview): boolean {
  return [
    preview.factualChanges, preview.portsAdded, preview.portsUpdated,
    preview.portsRemovedSafe, preview.portsOrphanedWithEdges, preview.portsOrphanedWithPatches, preview.normallingChanges,
  ].some((changes) => changes.length > 0);
}

/** The ports one device kept, though its template doesn't have them, because they are cabled
 *  or patched. */
export interface KeptPorts {
  deviceLabel: string;
  portLabels: string[];
  /** The ones only a patch uses. */
  patchedLabels?: string[];
}

/** One line naming the ports an update kept because they are still in use; null if none. */
export function keptPortsMessage(kept: KeptPorts[]): string | null {
  if (kept.length === 0) return null;
  const ports = (k: KeptPorts) => [
    ...(k.portLabels.length ? [k.portLabels.join(", ")] : []),
    ...(k.patchedLabels?.length ? [`patched: ${k.patchedLabels.join(", ")}`] : []),
  ].join("; ");
  const list = kept.slice(0, 3).map((k) => `${k.deviceLabel} (${ports(k)})`).join(", ");
  const more = kept.length > 3 ? ` and ${kept.length - 3} more device${kept.length === 4 ? "" : "s"}` : "";
  const use = [
    ...(kept.some((k) => k.portLabels.length) ? ["connected"] : []),
    ...(kept.some((k) => k.patchedLabels?.length) ? ["patched"] : []),
  ].join(" or ");
  return `Kept ports that aren't in the template because they are still ${use}: ${list}${more}`;
}

/** Factual fields overwritten from template. Everything else on DeviceData is preserved,
 *  including what placement derives and no template carries: `model` (the name reports use)
 *  and the cable-accessory flags. */
const FACTUAL_FIELDS = [
  "manufacturer",
  "modelNumber",
  "heightMm",
  "widthMm",
  "depthMm",
  "weightKg",
  "powerDrawW",
  "powerCapacityW",
  "voltage",
  "thermalBtuh",
  "poeBudgetW",
  "poeDrawW",
  "unitCost",
] as const;

/** Unset, however it is spelled: placement and Apply leave blank fields off the device. */
const isBlank = (v: unknown) => v == null || v === "" || v === false;
const sameValue = (a: unknown, b: unknown) => a === b || (isBlank(a) && isBlank(b));

/** Port fields that aren't the port's own properties: its ids and links. Normals are
 *  reported separately. */
const PORT_LINK_FIELDS = new Set(["id", "templatePortId", "normalledTo", "normalling"]);

function stableJson(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x) ?? "";
}

function samePortProperties(a: Port, b: Port): boolean {
  const x = a as unknown as Record<string, unknown>, y = b as unknown as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every(
    (k) => PORT_LINK_FIELDS.has(k) || sameValue(x[k], y[k]) || stableJson(x[k]) === stableJson(y[k]),
  );
}

function findTemplatePortMatch(
  templatePort: Port,
  devicePorts: Port[],
  used: Set<string>,
  linkOf: (p: Port) => string | undefined,
): Port | undefined {
  // Prefer templatePortId linkage (stable across renames).
  const byId = devicePorts.find(
    (p) => linkOf(p) === templatePort.id && !used.has(p.id),
  );
  if (byId) return byId;
  // Fall back to label match for devices placed before templatePortId stamping.
  return devicePorts.find(
    (p) => linkOf(p) === undefined && p.label === templatePort.label && !used.has(p.id),
  );
}

/**
 * Links for device ports that lost theirs (an older Apply stripped `templatePortId`),
 * recovered from the template as it was BEFORE this update. Template port ids are stable
 * across edits, so a port whose label matches exactly one port of the previous template
 * is that port: it follows the id into the new template even if the update renamed it.
 * Matching the new template by label alone lost such a port on a rename (#463).
 * A link naming no port of the previous template is stale and counts as no link here.
 * Never guesses: a label shared by two previous-template ports, or by two unlinked device
 * ports, or an id another device port already links to, recovers nothing.
 */
function recoverLinks(basePorts: Port[], previousTemplate: DeviceTemplate | undefined): Map<string, string> {
  const recovered = new Map<string, string>();
  if (!previousTemplate) return recovered;
  const prevIdsByLabel = new Map<string, string[]>();
  for (const tp of previousTemplate.ports) {
    prevIdsByLabel.set(tp.label, [...(prevIdsByLabel.get(tp.label) ?? []), tp.id]);
  }
  // A link that names no port of the previous template is stale (e.g. a device saved as a
  // template by an older build still links to the library): treat it as no link.
  const prevIds = new Set(previousTemplate.ports.map((tp) => tp.id));
  const unlinked = basePorts.filter((p) => !p.templatePortId || !prevIds.has(p.templatePortId));
  const linkedIds = new Set(basePorts.map((p) => p.templatePortId).filter((id) => id && prevIds.has(id)));
  for (const dp of unlinked) {
    const ids = prevIdsByLabel.get(dp.label);
    if (ids?.length !== 1 || linkedIds.has(ids[0])) continue;
    if (unlinked.filter((p) => p.label === dp.label).length !== 1) continue;
    recovered.set(dp.id, ids[0]);
  }
  return recovered;
}

/** Ids a library or template numbered in order, which another version may have given to other
 *  ports. Any other id was made for one port and still means it. */
const isNumberedId = (id: string) => /^[a-z]+-\d+$/i.test(id);

/** Ports a cable can't tell apart: same direction, signal and connector. */
export const sameKind = (a: Port, b: Port) =>
  a.direction === b.direction && a.signalType === b.signalType && sameValue(a.connectorType, b.connectorType);

/**
 * What each port of a device with no template version is linked to in `reference`: a port id
 * of it, or `null` for a port whose link can't be believed. A port with no link and no
 * match is left out.
 *
 * A link into a user template is believed: nothing renumbers those, except that older builds
 * numbered their ports `tpl-0, tpl-1…` afresh on every update. The library's counter ids did
 * shift between releases (`port-101` was "Out 1" then and is "In 6" now), so there, and for
 * `tpl-N`, a link naming an existing port proves nothing by itself. It counts when
 *  - it leads to a port of the same kind and name, and only one has that name; or
 *  - it leads to a port of the same kind OR name (a rename, or a changed connector), no link
 *    on the device hints at a renumbering (its port's name belonging to another port of that
 *    kind), and either every link still resolves or a later port's link is confirmed.
 * Ports left over are paired in order by name and kind. Everything else is left alone: a
 * cabled port then stays as an extra, with its cable.
 *
 * So a doubtful link never puts a cable on a port of another kind. At worst, when ports were
 * renumbered AND renamed, it leads to a neighbour of the same kind; the port keeps its name
 * and cable.
 *
 * Two ports that link to each other's names are a swap by the user, not a hint: a renumbering
 * keeps the order of the ids, so it can't exchange two of them.
 *
 * `isPrevious`: `reference` is the template before this update, not the one being applied. A
 * port with no link and a name several ports share is then left out, for the new template to
 * settle by name.
 */
export function resolveUnversionedLinks(basePorts: Port[], reference: Pick<DeviceTemplate, "id" | "ports">, isPrevious: boolean): Map<string, string | null> {
  const nameKey = (p: Port) => `${p.direction}\u0000${p.label.trim()}`;
  const byId = new Map(reference.ports.map((p, index) => [p.id, { port: p, index }]));
  const byName = new Map<string, Port[]>();
  for (const p of reference.ports) byName.set(nameKey(p), [...(byName.get(nameKey(p)) ?? []), p]);
  const target = (p: Port) => (p.templatePortId ? byId.get(p.templatePortId) : undefined);
  const inLibrary = !!reference.id && getTemplateById(reference.id) !== undefined;
  const mayBeRenumbered = (id: string) => isNumberedId(id) && (inLibrary || id.startsWith("tpl-"));

  const links = new Map<string, string | null>();
  const claimed = new Set<string>();
  const claim = (p: Port, id: string) => {
    if (claimed.has(id)) return;
    claimed.add(id);
    links.set(p.id, id);
  };
  const onlyOneNamed = (p: Port) => basePorts.filter((q) => nameKey(q) === nameKey(p)).length === 1;
  /** The one port of the reference with this port's name, if the name is unique on both sides. */
  const soleNamesake = (p: Port) => {
    const namesakes = byName.get(nameKey(p)) ?? [];
    return namesakes.length === 1 && onlyOneNamed(p) ? namesakes[0] : undefined;
  };
  const swappedByUser = (p: Port) => {
    const own = soleNamesake(p), linked = target(p)?.port;
    return !!own && !!linked && sameKind(linked, p) && basePorts.some((q) => q !== p && target(q)?.port === own && soleNamesake(q) === linked);
  };

  let renumbered = false;
  let lastConfirmed = -1;
  for (const p of basePorts) {
    const t = target(p);
    const namesakes = byName.get(nameKey(p)) ?? [];
    if (t && !mayBeRenumbered(t.port.id)) claim(p, t.port.id);
    else if (t && namesakes.length === 1 && namesakes[0] === t.port && sameKind(t.port, p)) {
      claim(p, t.port.id);
      lastConfirmed = Math.max(lastConfirmed, t.index);
    } else if (p.templatePortId && !(t && nameKey(t.port) === nameKey(p)) && namesakes.some((q) => sameKind(q, p)) && !swappedByUser(p)) {
      renumbered = true;
    }
  }
  const allResolve = basePorts.every((p) => !p.templatePortId || target(p));
  for (const p of basePorts) {
    const t = target(p);
    if (!t || links.has(p.id) || renumbered || !(allResolve || lastConfirmed > t.index)) continue;
    const changedKind = nameKey(t.port) === nameKey(p) && byName.get(nameKey(p))!.length === 1 && onlyOneNamed(p);
    if (sameKind(t.port, p) || changedKind) claim(p, t.port.id);
  }
  for (const p of basePorts) {
    if (links.has(p.id)) continue;
    const namesakes = byName.get(nameKey(p)) ?? [];
    if (isPrevious && !p.templatePortId && (namesakes.length > 1 || !onlyOneNamed(p))) continue;
    const free = namesakes.filter((q) => !claimed.has(q.id));
    // With no link at all the name is all there is, so it also carries a changed connector.
    const match = free.find((q) => sameKind(q, p)) ?? (!p.templatePortId && onlyOneNamed(p) ? free[0] : undefined);
    if (match) claim(p, match.id);
    else if (p.templatePortId) links.set(p.id, null);
  }
  return links;
}

function nextPortId(deviceId: string): string {
  return `${deviceId}-sync-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * The name a synced port ends up with. The template's name replaces the device's only where
 * the device still has the previous template's name for that port, i.e. nobody renamed it on
 * this copy (#473). Without the previous template there is no telling, so the copy's stays.
 */
function syncedLabel(templatePort: Port, devicePort: Port, previousTemplate: DeviceTemplate | undefined): string {
  const previous = previousTemplate?.ports.find((p) => p.id === templatePort.id);
  return previous && previous.label.trim() === devicePort.label.trim() ? templatePort.label : devicePort.label;
}

function mergePort(templatePort: Port, devicePort: Port, previousTemplate: DeviceTemplate | undefined): Port {
  // Overwrite structural fields from template; preserve user overrides on per-port knobs.
  const merged: Port = {
    ...templatePort,
    id: devicePort.id,                       // keep device-side ID so edges stay attached
    templatePortId: templatePort.id,         // (re-)stamp the link
    label: syncedLabel(templatePort, devicePort, previousTemplate),
  };
  if (devicePort.flipped) merged.flipped = devicePort.flipped;
  if (devicePort.networkConfig) merged.networkConfig = devicePort.networkConfig;
  if (devicePort.notes) merged.notes = devicePort.notes;
  if (devicePort.activeConfig) merged.activeConfig = devicePort.activeConfig;
  if (devicePort.poeDrawW != null) merged.poeDrawW = devicePort.poeDrawW;
  if (devicePort.usbcPowerSourceW != null) merged.usbcPowerSourceW = devicePort.usbcPowerSourceW;
  if (devicePort.usbcPowerDrawW != null) merged.usbcPowerDrawW = devicePort.usbcPowerDrawW;
  if (devicePort.linkSpeed) merged.linkSpeed = devicePort.linkSpeed;
  if (devicePort.gender) merged.gender = devicePort.gender;
  return merged; // normals are resolved for the whole device afterwards — see resolveNormals
}

interface NormalPair { from: string; to: string; type: Normalling }

/** The pairs these ports hold, with ids translated by `idFor`; a pair with an end that
 *  doesn't translate is left out. */
function normalPairs(ports: readonly Port[], idFor: (id: string) => string | undefined): NormalPair[] {
  return [...normalLinks(ports)].flatMap(([id, link]) => {
    const from = idFor(id), to = idFor(link.partnerId);
    return link.role === "source" && from && to ? [{ from, to, type: link.type }] : [];
  });
}

const hasPair = (pairs: readonly NormalPair[], p: NormalPair) =>
  pairs.some((q) => q.from === p.from && q.to === p.to && q.type === p.type);

/**
 * The pairs a device should have after a sync; all ids are the device's own. A placed device
 * carries copies of its template's normals, so its pairs alone don't say which are the user's.
 *
 * With `previous` (the pairs of the template version the device is on) they can be told apart:
 * every circuit in a pair that was added, changed or cleared on the device is the user's and
 * stays as it is; all other circuits follow the new template, removals included.
 *
 * Without it, normalling is all or nothing: a device with any pair keeps exactly what it has,
 * and one with none takes the template's. That never loses or re-adds part of a user's work.
 */
function resolveNormals(
  current: NormalPair[],
  next: NormalPair[],
  previous: NormalPair[] | undefined,
  isCardPort: (id: string) => boolean,
): NormalPair[] {
  if (!previous) {
    // An installed card's own pairs aren't the template's business either way.
    const cardOnly = current.filter((p) => isCardPort(p.from) && isCardPort(p.to));
    return cardOnly.length < current.length ? current : [...cardOnly, ...next];
  }
  const own = current.filter((p) => !hasPair(previous, p));
  const cleared = previous.filter((p) => !hasPair(current, p));
  const userCircuits = new Set([...own, ...cleared].flatMap((p) => [p.from, p.to]));
  return [...own, ...next.filter((p) => !userCircuits.has(p.from) && !userCircuits.has(p.to))];
}

/** One line per circuit whose outgoing normal differs between two versions of a device. */
function describeNormalChanges(before: Port[], after: Port[]): string[] {
  const text = (ports: Port[], link: NormalLink | undefined) =>
    link?.role === "source"
      ? `${NORMALLING_LABELS[link.type]} to ${ports.find((p) => p.id === link.partnerId)?.label}`
      : "not normalled";
  const old = normalLinks(before), now = normalLinks(after);
  const labels = new Map([...before, ...after].map((p) => [p.id, p.label]));
  return [...labels].flatMap(([id, label]) => {
    const a = old.get(id), b = now.get(id);
    const from = a?.role === "source" ? a : undefined, to = b?.role === "source" ? b : undefined;
    return from?.partnerId === to?.partnerId && from?.type === to?.type
      ? [] : [`${label}: ${text(before, from)} → ${text(after, to)}`];
  });
}

/** Whether any connection lands on this port, by any of its handles (bare, `-in`/`-out`,
 *  `-rear`/`-front`) — resolved with the one canonical handle→port rule. Missing the
 *  pass-through faces dropped a cabled patch-panel port as "removed safe" and left its
 *  connection pointing at nothing (#463). */
function portHasEdge(portId: string, device: DeviceData, deviceNodeId: string, edges: ConnectionEdge[]): boolean {
  const lands = (handle: string | null | undefined) => !!handle && findPortByHandle(device, handle)?.id === portId;
  return edges.some(
    (e) =>
      (e.source === deviceNodeId && lands(e.sourceHandle)) ||
      (e.target === deviceNodeId && lands(e.targetHandle)),
  );
}

/**
 * Reconcile a placed device against the current template.
 * Returns both the updated DeviceData and a preview describing what changed
 * (so the caller can show a confirmation dialog before committing).
 *
 * Slot-installed card ports (identified via `device.slots[].portIds`) are
 * left untouched — card templates are synced separately.
 *
 * `previousTemplate` is the template as it was before this update, when the caller knows
 * it (the device editor's Update User Template / Update as Custom). It lets ports whose
 * links an older Apply stripped be matched by id, so a rename doesn't lose them, carries port
 * renames to ports this copy never renamed, lets specs changed on this copy stay, and — for a
 * device on that very version — lets normals the user set be told from inherited ones.
 *
 * `unseen`: nobody is shown the preview before the update is applied. Without a previous
 * template, specs that differ from the template then stay; otherwise they are listed as changes.
 */
export function syncDeviceWithTemplate(
  device: DeviceData,
  template: DeviceTemplate,
  deviceNodeId: string,
  edges: ConnectionEdge[],
  previousTemplate?: DeviceTemplate,
  unseen = false,
): SyncResult {
  // Partition device ports into base (template-owned) and slot-owned.
  const slotPortIds = new Set<string>();
  for (const slot of device.slots ?? []) {
    for (const pid of slot.portIds) slotPortIds.add(pid);
  }
  const basePorts = device.ports.filter((p) => !slotPortIds.has(p.id));
  const slotPorts = device.ports.filter((p) => slotPortIds.has(p.id));

  const usedDevicePortIds = new Set<string>();
  const newBasePorts: Port[] = [];
  const portsAdded: Port[] = [];
  const portsUpdated: Port[] = [];
  const portNamesKept: SyncPreview["portNamesKept"] = [];
  let linkOf: (p: Port) => string | undefined;
  if (device.templateVersion) {
    const recovered = recoverLinks(basePorts, previousTemplate);
    linkOf = (p) => recovered.get(p.id) ?? p.templatePortId;
  } else {
    const links = resolveUnversionedLinks(basePorts, previousTemplate ?? template, previousTemplate !== undefined);
    // "" links to nothing; undefined may still match a port of the new template by name,
    // which was already settled above when that is the reference.
    linkOf = (p) => links.get(p.id) ?? (previousTemplate && !links.has(p.id) ? undefined : "");
  }

  const deviceIdFor = new Map<string, string>(); // template port id → this device's port id
  for (const tp of template.ports) {
    const match = findTemplatePortMatch(tp, basePorts, usedDevicePortIds, linkOf);
    if (match) {
      usedDevicePortIds.add(match.id);
      deviceIdFor.set(tp.id, match.id);
      const merged = mergePort(tp, match, previousTemplate);
      newBasePorts.push(merged);
      if (!samePortProperties(match, merged)) portsUpdated.push(merged);
      if (merged.label.trim() !== tp.label.trim()) portNamesKept.push({ name: merged.label, templateName: tp.label });
    } else {
      const fresh: Port = {
        ...tp,
        id: nextPortId(deviceNodeId),
        templatePortId: tp.id,
      };
      deviceIdFor.set(tp.id, fresh.id);
      newBasePorts.push(fresh);
      portsAdded.push(fresh);
    }
  }

  const portsRemovedSafe: Port[] = [];
  const portsOrphanedWithEdges: Port[] = [];
  const portsOrphanedWithPatches: Port[] = [];
  for (const dp of basePorts) {
    if (usedDevicePortIds.has(dp.id)) continue;
    if (portHasEdge(dp.id, device, deviceNodeId, edges)) {
      portsOrphanedWithEdges.push(dp);
      newBasePorts.push(dp); // keep the orphan with its edges; user cleans up manually
    } else if (countPatches(edges, deviceNodeId, new Set([dp.id])) > 0) {
      portsOrphanedWithPatches.push(dp);
      newBasePorts.push(dp); // likewise with its patches
    } else {
      portsRemovedSafe.push(dp);
    }
  }

  // The previous template tells inherited normals from the user's only if the device is on
  // that version: an older copy may simply never have received what it is missing.
  const onPrevious = previousTemplate !== undefined && (previousTemplate.version || 0) === (device.templateVersion || 0);
  let previousPairs: NormalPair[] | undefined;
  if (onPrevious) {
    const used = new Set<string>();
    const previousIdFor = new Map<string, string>();
    for (const tp of previousTemplate.ports) {
      const match = findTemplatePortMatch(tp, basePorts, used, linkOf);
      if (!match) continue;
      used.add(match.id);
      previousIdFor.set(tp.id, match.id);
    }
    previousPairs = normalPairs(previousTemplate.ports, (id) => previousIdFor.get(id));
  }

  const syncedPorts = [...newBasePorts, ...slotPorts];
  const circuits = new Set(syncedPorts.filter((p) => p.direction === "passthrough").map((p) => p.id));
  const templatePairs = normalPairs(template.ports, (id) => deviceIdFor.get(id));
  const pairs = resolveNormals(
    normalPairs(device.ports, (id) => id), templatePairs, previousPairs, (id) => slotPortIds.has(id),
  ).filter((p) => circuits.has(p.from) && circuits.has(p.to));
  const pairFrom = new Map(pairs.map((p) => [p.from, p]));
  const updatedPorts = syncedPorts.map((p) => {
    const pair = pairFrom.get(p.id);
    if (pair) return { ...p, normalledTo: pair.to, normalling: pair.type };
    return p.normalledTo || p.normalling ? unlinked(p) : p;
  });
  const chassisPairs = pairs.filter((p) => !slotPortIds.has(p.from) || !slotPortIds.has(p.to));

  // Factual overwrites, and the preview of what they change. Specs follow the rule port names do
  // (#473): the template's value replaces the device's only where the device still has the
  // previous template's, so one set on this copy (a height from the rack, a cost) stays. A blank
  // is always filled in: many placed devices never received the value, and nothing tells that
  // apart from one the user cleared.
  const factualChanges: FactualChange[] = [];
  const specsKept: SyncPreview["specsKept"] = [];
  const updatedData: DeviceData = { ...device, ports: updatedPorts };
  for (const field of FACTUAL_FIELDS) {
    const before = (device as Record<string, unknown>)[field];
    const value = (template as unknown as Record<string, unknown>)[field];
    const inherited = (previousTemplate as unknown as Record<string, unknown> | undefined)?.[field];
    const own = previousTemplate
      ? !sameValue(before, inherited) && !isBlank(before)
      : !isBlank(before) && (isBlank(value) || unseen);
    if (own && !sameValue(before, value)) {
      specsKept.push({ field, value: before });
      continue;
    }
    if (!sameValue(before, value)) factualChanges.push({ field, before, after: value });
    if (value == null) {
      delete (updatedData as Record<string, unknown>)[field];
    } else {
      (updatedData as Record<string, unknown>)[field] = value;
    }
  }
  if (template.version != null) {
    updatedData.templateVersion = template.version;
  }

  return {
    updatedData,
    preview: {
      factualChanges,
      portsAdded,
      portsUpdated,
      portsRemovedSafe,
      portsOrphanedWithEdges,
      portsOrphanedWithPatches,
      specsKept,
      portNamesKept,
      normallingChanges: describeNormalChanges(device.ports, updatedPorts),
      normallingKept: chassisPairs.length !== templatePairs.length || chassisPairs.some((p) => !hasPair(templatePairs, p)),
    },
  };
}
