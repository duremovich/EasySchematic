import type {
  DeviceData,
  DeviceTemplate,
  Port,
  ConnectionEdge,
} from "./types";
import { getTemplateById } from "./templateApi";
import { findPortByHandle } from "./portHandles";
import { remapNormals } from "./normalling";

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
  // A programmable bay's normals are set per device; keep them over the template's.
  if (devicePort.normalledTo) {
    merged.normalledTo = devicePort.normalledTo;
    merged.normalling = devicePort.normalling;
  }
  return merged;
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
 * links an older Apply stripped be matched by id, so a rename doesn't lose them.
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

  for (const tp of template.ports) {
    const match = findTemplatePortMatch(tp, basePorts, usedDevicePortIds, linkOf);
    if (match) {
      usedDevicePortIds.add(match.id);
      newBasePorts.push(mergePort(tp, match));
    } else {
      const fresh: Port = {
        ...tp,
        id: nextPortId(deviceNodeId),
        templatePortId: tp.id,
      };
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

  // Normals taken from the template name its ports; point them at the device's.
  const deviceIdFor = new Map<string, string>();
  for (const p of newBasePorts) if (p.templatePortId) deviceIdFor.set(p.templatePortId, p.id);
  for (const p of newBasePorts) deviceIdFor.set(p.id, p.id);
  const updatedPorts = [...remapNormals(newBasePorts, deviceIdFor), ...slotPorts];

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
    },
  };
}
