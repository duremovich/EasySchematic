import type { DeviceData, Port, TemplatePreset } from "./types";
import type { DeviceEditorFields } from "./deviceEditorDirty";
import { portToDraft, type PortDraft } from "./deviceTemplateBuild";
import { autoNamePorts } from "./portNaming";
import { pruneNormals, remapNormals } from "./normalling";
import { trimTrailingEmpty } from "./auxiliaryData";
import { carriesPowerCapacity } from "./deviceTypeCategories";
import { dropBakedCardPorts, slotOwnedPortIds } from "./slotDefinitions";
import { editorPortsMatch, type ComparedPortFields } from "./deviceEditorActions";

/**
 * The DeviceData fields the editor form shows and Apply rewrites. Apply leaves out the ones
 * the form has emptied, so they are cleared; every other field on the device is kept as is.
 */
export const FORM_OWNED_FIELDS = [
  "label", "shortName", "useShortName", "wrapLabel", "hostname", "deviceType", "ports",
  "manufacturer", "modelNumber", "referenceUrl", "category", "color", "headerColor",
  "showAllPorts", "hiddenPorts", "dhcpServer", "powerDrawW", "powerCapacityW", "voltage",
  "thermalBtuh", "poeBudgetW", "poeDrawW", "unitCost", "serialNumber", "note", "isSpare",
  "procurementSource", "heightMm", "widthMm", "depthMm", "weightKg", "rackForm",
  "isCableAccessory", "integratedWithCable", "isVenueProvided", "adapterVisibility",
  "auxiliaryData", "searchTerms",
] as const satisfies readonly (keyof DeviceData)[];

/**
 * Build the DeviceData the device editor's Apply writes: the device as it is in the store,
 * with the form's fields laid over it. Starting from the device rather than from the form
 * keeps whatever the form has no control for — the per-device Show Only Connected Ports
 * toggle, fit width, face-plate layout, off-canvas, template identity, slots (#450).
 * `overrides` let the template-update flows re-point templateId / bump templateVersion (#127).
 */
export function buildEditorDeviceData(
  existing: DeviceData | undefined,
  f: DeviceEditorFields,
  ports: PortDraft[],
  hiddenPorts: string[],
  overrides?: Partial<DeviceData>,
): DeviceData {
  // Build old→new ID map for draft ports. Unnamed ports are auto-named (not
  // dropped) so a row you added never silently vanishes on Apply.
  const stamp = Date.now();
  const idMap = new Map<string, string>();
  const finalPorts: Port[] = autoNamePorts(ports)
    .map((p, i) => {
      const newId = p.id.startsWith("draft-") ? `p${stamp}-${i}` : p.id;
      if (newId !== p.id) idMap.set(p.id, newId);
      return { ...p, id: newId, label: p.label.trim() };
    });

  // Remap and prune stale IDs from hiddenPorts
  const finalPortIds = new Set(finalPorts.map((p) => p.id));
  const finalHiddenPorts = hiddenPorts
    .map((id) => idMap.get(id) ?? id)
    .filter((id) => finalPortIds.has(id));

  const kept: Record<string, unknown> = { ...existing };
  for (const key of FORM_OWNED_FIELDS) delete kept[key];

  const trimmedAux = trimTrailingEmpty(f.auxiliaryData);
  const searchTerms = f.searchTermsRaw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 20);
  const data: DeviceData = {
    ...kept,
    label: f.label.trim() || "Untitled",
    ...(f.shortName.trim() ? { shortName: f.shortName.trim() } : {}),
    ...(f.useShortName !== undefined ? { useShortName: f.useShortName } : {}),
    ...(f.wrapLabel !== undefined ? { wrapLabel: f.wrapLabel } : {}),
    ...(f.hostname.trim() ? { hostname: f.hostname.trim() } : {}),
    deviceType: f.deviceType.trim() || "custom",
    ports: pruneNormals(finalPorts),
    ...(f.manufacturer.trim() ? { manufacturer: f.manufacturer.trim() } : {}),
    ...(f.modelNumber.trim() ? { modelNumber: f.modelNumber.trim() } : {}),
    ...(f.referenceUrl.trim() ? { referenceUrl: f.referenceUrl.trim() } : {}),
    ...(f.category.trim() ? { category: f.category.trim() } : {}),
    ...(f.color ? { color: f.color } : {}),
    ...(f.headerColor ? { headerColor: f.headerColor } : {}),
    ...(f.showAllPorts ? { showAllPorts: true } : {}),
    ...(finalHiddenPorts.length > 0 ? { hiddenPorts: finalHiddenPorts } : {}),
    // Always persist dhcpServer if set (preserves range config when toggling off)
    ...(f.dhcpServer ? { dhcpServer: f.dhcpServer } : {}),
    ...(f.powerDrawW != null ? { powerDrawW: f.powerDrawW } : {}),
    ...(f.powerCapacityW != null && carriesPowerCapacity(f.deviceType) ? { powerCapacityW: f.powerCapacityW } : {}),
    ...(f.poeBudgetW != null ? { poeBudgetW: f.poeBudgetW } : {}),
    ...(f.poeDrawW != null ? { poeDrawW: f.poeDrawW } : {}),
    ...(f.voltage ? { voltage: f.voltage } : {}),
    ...(f.thermalBtuh != null ? { thermalBtuh: f.thermalBtuh } : {}),
    ...(f.unitCost != null ? { unitCost: f.unitCost } : {}),
    ...(f.serialNumber.trim() ? { serialNumber: f.serialNumber.trim() } : {}),
    ...(f.note.trim() ? { note: f.note.trim() } : {}),
    ...(f.isSpare ? { isSpare: true } : {}),
    ...(f.procurementSource ? { procurementSource: f.procurementSource } : {}),
    ...(f.heightMm != null ? { heightMm: f.heightMm } : {}),
    ...(f.widthMm != null ? { widthMm: f.widthMm } : {}),
    ...(f.depthMm != null ? { depthMm: f.depthMm } : {}),
    ...(f.weightKg != null ? { weightKg: f.weightKg } : {}),
    ...(f.rackForm ? { rackForm: f.rackForm } : {}),
    ...(f.isCableAccessory ? { isCableAccessory: true } : {}),
    ...(f.integratedWithCable ? { integratedWithCable: true } : {}),
    ...(f.isVenueProvided ? { isVenueProvided: true } : {}),
    ...(f.adapterVisibility !== "default" ? { adapterVisibility: f.adapterVisibility } : {}),
    ...(trimmedAux.some((r) => r.text.trim()) ? { auxiliaryData: trimmedAux } : {}),
    ...(searchTerms.length > 0 ? { searchTerms } : {}),
  };
  return overrides ? { ...data, ...overrides } : data;
}

/**
 * Revert to Template's port rows. Each template port reuses the id of the device port it
 * still matches (by templatePortId, else label), so connections to surviving ports stay
 * attached — connections reference device-side handles, and adopting the template's ids
 * wholesale would orphan every one. Ports the template no longer has are dropped along with
 * their connections (revert is a reset to template).
 */
export function templatePortsToDrafts(templatePorts: Port[], devicePorts: Port[]): PortDraft[] {
  const usedDeviceIds = new Set<string>();
  const matchDeviceId = (tp: Port): string | undefined => {
    const byId = devicePorts.find((dp) => dp.templatePortId === tp.id && !usedDeviceIds.has(dp.id));
    if (byId) return byId.id;
    const byLabel = devicePorts.find((dp) => !dp.templatePortId && dp.label === tp.label && !usedDeviceIds.has(dp.id));
    return byLabel?.id;
  };
  const idMap = new Map<string, string>();
  const rows = templatePorts.map((p) => {
    const deviceId = matchDeviceId(p);
    if (deviceId) usedDeviceIds.add(deviceId);
    idMap.set(p.id, deviceId ?? p.id);
    return { ...portToDraft(p), id: deviceId ?? p.id, templatePortId: p.id };
  });
  return remapNormals(rows, idMap);
}

/** The editor rows that belong to the chassis — every row but the ports an installed card
 *  brought with it. Card ports belong to their slot, not to the template or preset. */
export function chassisRows<T extends { id: string }>(rows: T[], device: Pick<DeviceData, "slots">): T[] {
  const cardIds = slotOwnedPortIds(device.slots);
  return cardIds.size === 0 ? rows : rows.filter((r) => !cardIds.has(r.id));
}

/** The device's installed cards' ports, in the order the device lists them. */
function cardPortsOf(device: Pick<DeviceData, "ports" | "slots">): Port[] {
  const cardIds = slotOwnedPortIds(device.slots);
  return device.ports.filter((p) => cardIds.has(p.id));
}

/**
 * Revert to Template's rows for a placed device: the template's ports (matched to the
 * device's chassis ports as templatePortsToDrafts does), followed by the installed cards'
 * ports exactly as the device has them. A revert resets the chassis; the cards stay in their
 * slots, so their ports, ids and connections stay too — dropping them left the slots naming
 * ports that no longer existed.
 */
export function revertToTemplatePorts(templatePorts: Port[], device: Pick<DeviceData, "ports" | "slots">): PortDraft[] {
  return [
    ...templatePortsToDrafts(templatePorts, chassisRows(device.ports, device)),
    ...cardPortsOf(device).map(portToDraft),
  ];
}

/** A preset's own (chassis) ports. A preset saved from a fitted device also lists the
 *  installed cards' ports; those copies are recognised the way placement recognises them (#422). */
function presetChassisPorts(presetPorts: Port[], device: Pick<DeviceData, "ports" | "slots">): Port[] {
  return dropBakedCardPorts(presetPorts, cardPortsOf(device)).kept;
}

/**
 * Revert to Preset's rows and hidden ports for a placed device: the preset's chassis ports,
 * then the installed cards' ports as the device has them. As in Revert to Template, a port the
 * device still has keeps the device's id, so its connections stay attached (#472): the port
 * linked to the same template port, else — either side may lack a link or carry a stale one —
 * one of the same name and direction that no link claims. A preset port the device doesn't
 * have gets a draft id, so Apply gives it a new one: preset ids (`preset-N`) may already be in
 * use on a device an older build reverted.
 */
export function revertToPreset(
  preset: Pick<TemplatePreset, "ports" | "hiddenPorts">,
  device: Pick<DeviceData, "ports" | "slots">,
): { ports: PortDraft[]; hiddenPorts: string[] } {
  const cardPorts = cardPortsOf(device);
  const { kept, replacedBy } = dropBakedCardPorts(preset.ports, cardPorts);
  const unclaimed = [...chassisRows(device.ports, device)];
  const idMap = new Map([...replacedBy].map(([id, cardPort]) => [id, cardPort.id]));
  const claim = (matches: (presetPort: Port, devicePort: Port) => boolean) => {
    for (const p of kept) {
      if (idMap.has(p.id)) continue;
      const i = unclaimed.findIndex((dp) => matches(p, dp));
      if (i >= 0) idMap.set(p.id, unclaimed.splice(i, 1)[0].id);
    }
  };
  claim((p, dp) => !!p.templatePortId && dp.templatePortId === p.templatePortId);
  claim((p, dp) => dp.label === p.label && dp.direction === p.direction);
  for (const p of kept) if (!idMap.has(p.id)) idMap.set(p.id, `draft-${p.id}`);
  return {
    ports: [
      ...remapNormals(kept.map((p) => ({ ...portToDraft(p), id: idMap.get(p.id)! })), idMap),
      ...cardPorts.map(portToDraft),
    ],
    hiddenPorts: (preset.hiddenPorts ?? []).flatMap((id) => idMap.get(id) ?? []),
  };
}

/** The ports half of the editor's dirty-vs-template check: card rows aren't the template's, so
 *  an untouched device with installed cards doesn't read as changed. */
export function portsMatchTemplate(
  rows: (ComparedPortFields & { id: string })[],
  device: Pick<DeviceData, "slots">,
  templatePorts: readonly ComparedPortFields[],
): boolean {
  return editorPortsMatch(chassisRows(rows, device), templatePorts);
}

/** The ports half of the editor's dirty-vs-preset check, card rows left out on both sides. */
export function portsMatchPreset(
  rows: (ComparedPortFields & { id: string })[],
  device: Pick<DeviceData, "ports" | "slots">,
  presetPorts: Port[],
): boolean {
  return editorPortsMatch(chassisRows(rows, device), presetChassisPorts(presetPorts, device));
}
