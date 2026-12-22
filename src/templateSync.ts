import type {
  DeviceData,
  DeviceTemplate,
  Port,
  ConnectionEdge,
} from "./types";
import { getTemplateById } from "./templateApi";
import { findPortByHandle } from "./portHandles";
import { NORMALLING_LABELS, normalLinks, unlinked, type NormalLink, type Normalling } from "./normalling";

export interface TemplateDrift {
  template: DeviceTemplate;
  deviceVersion: number;
  currentVersion: number;
}

/** Returns drift info if the device is on a stale template version, else null. */
export function getTemplateDrift(
  device: DeviceData,
  extras?: DeviceTemplate[],
): TemplateDrift | null {
  if (!device.templateId || device.templateVersion == null) return null;
  const template = getTemplateById(device.templateId, extras);
  if (!template || template.version == null) return null;
  if (template.version <= device.templateVersion) return null;
  return {
    template,
    deviceVersion: device.templateVersion,
    currentVersion: template.version,
  };
}

export interface FactualChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface SyncPreview {
  factualChanges: FactualChange[];
  portsAdded: Port[];
  portsRemovedSafe: Port[];
  portsOrphanedWithEdges: Port[];
  /** Circuits whose normal the sync sets, changes or removes, one readable line each. */
  normallingChanges: string[];
  /** True when the device keeps normalling of its own that differs from the template's. */
  normallingKept: boolean;
}

export interface SyncResult {
  updatedData: DeviceData;
  preview: SyncPreview;
}

/** Factual fields overwritten from template. Everything else on DeviceData is preserved. */
const FACTUAL_FIELDS = [
  "manufacturer",
  "modelNumber",
  "model",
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
  "isCableAccessory",
  "integratedWithCable",
] as const;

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
    (p) => !linkOf(p) && p.label === templatePort.label && !used.has(p.id),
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

function nextPortId(deviceId: string): string {
  return `${deviceId}-sync-${Math.random().toString(36).slice(2, 8)}`;
}

function mergePort(templatePort: Port, devicePort: Port): Port {
  // Overwrite structural fields from template; preserve user overrides on per-port knobs.
  const merged: Port = {
    ...templatePort,
    id: devicePort.id,                       // keep device-side ID so edges stay attached
    templatePortId: templatePort.id,         // (re-)stamp the link
    label: devicePort.label,                 // users often rename ports meaningfully — preserve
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
 * links an older Apply stripped be matched by id, so a rename doesn't lose them, and — for a
 * device on that very version — lets normals the user set be told from inherited ones.
 */
export function syncDeviceWithTemplate(
  device: DeviceData,
  template: DeviceTemplate,
  deviceNodeId: string,
  edges: ConnectionEdge[],
  previousTemplate?: DeviceTemplate,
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
  const recovered = recoverLinks(basePorts, previousTemplate);
  const linkOf = (p: Port) => recovered.get(p.id) ?? p.templatePortId;

  const deviceIdFor = new Map<string, string>(); // template port id → this device's port id
  for (const tp of template.ports) {
    const match = findTemplatePortMatch(tp, basePorts, usedDevicePortIds, linkOf);
    if (match) {
      usedDevicePortIds.add(match.id);
      deviceIdFor.set(tp.id, match.id);
      newBasePorts.push(mergePort(tp, match));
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
  for (const dp of basePorts) {
    if (usedDevicePortIds.has(dp.id)) continue;
    if (portHasEdge(dp.id, device, deviceNodeId, edges)) {
      portsOrphanedWithEdges.push(dp);
      newBasePorts.push(dp); // keep the orphan with its edges; user cleans up manually
    } else {
      portsRemovedSafe.push(dp);
    }
  }

  // The previous template tells inherited normals from the user's only if the device is on
  // that version: an older copy may simply never have received what it is missing.
  let previousPairs: NormalPair[] | undefined;
  if (previousTemplate && (previousTemplate.version || 0) === (device.templateVersion || 0)) {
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

  // Build factual-change preview before mutating the device.
  const factualChanges: FactualChange[] = [];
  for (const field of FACTUAL_FIELDS) {
    const before = (device as Record<string, unknown>)[field];
    const after = (template as unknown as Record<string, unknown>)[field];
    if (before !== after) {
      factualChanges.push({ field, before, after });
    }
  }

  // Apply factual overwrites.
  const updatedData: DeviceData = { ...device, ports: updatedPorts };
  for (const field of FACTUAL_FIELDS) {
    const value = (template as unknown as Record<string, unknown>)[field];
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
      portsRemovedSafe,
      portsOrphanedWithEdges,
      normallingChanges: describeNormalChanges(device.ports, updatedPorts),
      normallingKept: chassisPairs.length !== templatePairs.length || chassisPairs.some((p) => !hasPair(templatePairs, p)),
    },
  };
}
