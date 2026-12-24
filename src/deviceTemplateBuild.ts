/**
 * The objects the device editor's template-family save actions write: a `DeviceTemplate` for
 * Save as User Template / Update User Template / Update as Custom, and a `TemplatePreset` for
 * Save as Preset.
 *
 * Kept out of the component and pure so the shape of what gets saved — in particular which
 * header color rides along (#354) — is unit-testable. The editor holds the form state and
 * hands it over; everything below is a plain function of that state.
 */

import type { AuxRow, DeviceData, DeviceTemplate, Port, TemplatePreset } from "./types";
import { trimTrailingEmpty } from "./auxiliaryData";
import { remapNormals } from "./normalling";
import { carriesPowerCapacity } from "./deviceTypeCategories";
import { capturedHeaderColorField, type HeaderColorCapture } from "./deviceHeaderColor";
import { installedSlotsToDefinitions, slotOwnedPortIds } from "./slotDefinitions";
import { resolveUnversionedLinks, sameKind } from "./templateSync";

/** One row of the device editor's port table, before it is normalized into a `Port`. */
export type PortDraft = Port;

/**
 * A stored port as an editor row. Every field rides along (#443): the editor opens, reverts
 * and re-syncs ports through this, and anything left out here is dropped by the next Apply.
 */
export function portToDraft(p: Port): PortDraft {
  const draft: PortDraft = { ...p };
  if (p.networkConfig) draft.networkConfig = { ...p.networkConfig };
  if (p.capabilities) draft.capabilities = { ...p.capabilities };
  if (p.activeConfig) draft.activeConfig = { ...p.activeConfig };
  return draft;
}

/**
 * A port as a template (or a submission to the library) may hold it. The fields dropped here
 * describe one placed device, not the hardware: its link back to the template it came from
 * and its live operating config. Same rule as the template importer (parseJson). Normalling
 * stays — it is how the bay is wired — but names port ids, so re-id it with `remapNormals`.
 */
export function toTemplatePort(p: Port): Port {
  const { templatePortId: _t, activeConfig: _a, ...rest } = p;
  return rest;
}

/** Drop unlabeled rows and renumber the rest onto stable ids. */
function finalizePorts(ports: PortDraft[], idPrefix: string): Port[] {
  const rows = ports.filter((p) => p.label.trim());
  return remapNormals(
    rows.map((p, i) => ({ ...toTemplatePort(p), id: `${idPrefix}-${i}`, label: p.label.trim() })),
    new Map(rows.map((p, i) => [p.id, `${idPrefix}-${i}`])),
  );
}

/**
 * The editor rows a template saved from this device is made of, in order. Ports an installed
 * card brought with it belong to the card, not the chassis: the card is saved as the slot's
 * default and re-installs them on placement. Keeping them here too put every card port on a
 * placed copy twice (#422). Same split templateSync uses.
 */
function templateSourcePorts(ports: PortDraft[], existing: DeviceData | undefined): PortDraft[] {
  const cardPortIds = slotOwnedPortIds(existing?.slots);
  return ports.filter((p) => !cardPortIds.has(p.id));
}

let freshIdSeq = 0;

/**
 * Template port ids for the rows a template is built from. Ids are stable: a row keeps the id
 * of the template port it links to, so every other placed copy — in this schematic or another
 * one — still matches it after Update User Template or Update as Custom. A row without a link
 * (placed before links were kept, or that lost it) is matched by label to an unclaimed port of
 * the template the device came from, as template sync would. Anything else — a new row, a
 * second row claiming the same port — gets a fresh id unlike any id a template has used
 * before (old templates are numbered `tpl-0…`), so no copy can latch onto it by accident.
 *
 * On a device with no template version the links may name other ports by now, so they go
 * through the rule template sync uses for the other copies; both then mean the same ports.
 */
function templatePortIds(rows: PortDraft[], sourcePorts: Port[] | undefined, existing: DeviceData | undefined): string[] {
  const fresh = `tpl-${Date.now().toString(36)}${(freshIdSeq++).toString(36)}`;
  const sourceIds = sourcePorts && new Set(sourcePorts.map((sp) => sp.id));
  // A link only counts if it names a port of the template the device is an instance of — a
  // device saved as a template before links were re-pointed still carries its library links.
  const validLink = (r: PortDraft) =>
    r.templatePortId && (!sourceIds || sourceIds.has(r.templatePortId)) ? r.templatePortId : undefined;
  const linked = new Set(rows.map(validLink).filter(Boolean));
  const claimed = new Set<string>();
  // Recover by the port as it was at its last Apply, so an edit in this session still matches.
  const stored = new Map((existing?.ports ?? []).map((p) => [p.id, p]));
  const asStored = (r: PortDraft): Port => {
    const before = stored.get(r.id);
    // Revert to Template puts the template's ports in the rows; those are right as they are.
    const reverted = sourcePorts?.some((sp) => sp.id === r.templatePortId
      && sp.label.trim() === r.label.trim() && sameKind(sp, r));
    return !before || reverted || before.templatePortId !== r.templatePortId ? r : before;
  };
  const checked = existing && !existing.templateVersion && sourcePorts
    ? resolveUnversionedLinks(rows.map(asStored), { id: existing.templateId, ports: sourcePorts }, false)
    : undefined;
  return rows.map((r, i) => {
    const label = stored.get(r.id)?.label.trim() ?? r.label.trim();
    const id = checked ? checked.get(r.id) : validLink(r) ?? sourcePorts?.find((sp) =>
      sp.label.trim() === label && !linked.has(sp.id) && !claimed.has(sp.id))?.id;
    if (id && !claimed.has(id)) {
      claimed.add(id);
      return id;
    }
    return `${fresh}-${i}`;
  });
}

/**
 * Which port of `template` (built from these rows by `buildDeviceTemplate`) each row became:
 * row id → template port id.
 */
export function templatePortLinks(
  ports: PortDraft[],
  existing: DeviceData | undefined,
  template: DeviceTemplate,
): Map<string, string> {
  const rows = templateSourcePorts(ports, existing).filter((p) => p.label.trim());
  if (rows.length !== template.ports.length) throw new Error("template was not built from these port rows");
  return new Map(rows.map((p, i) => [p.id, template.ports[i].id]));
}

/**
 * Point a device's ports at the template just built from it. Most rows already link to the id
 * they kept (see templatePortIds); this stamps the ones that got a recovered or fresh id, so
 * revert / template sync / swap — which match on the link first — keep their connections.
 * Ports the new template has no row for lose the link (they fall back to label matching); card
 * ports keep theirs, which point at the card's template.
 */
export function relinkPortsToTemplate<T extends Port>(
  ports: T[],
  links: Map<string, string>,
  existing: DeviceData | undefined,
): T[] {
  const cardPortIds = slotOwnedPortIds(existing?.slots);
  return ports.map((p) => {
    if (cardPortIds.has(p.id)) return p;
    const link = links.get(p.id);
    if (link) return { ...p, templatePortId: link };
    const { templatePortId: _t, ...rest } = p;
    return rest as T;
  });
}

/** Everything the template builder reads out of the device editor's form. */
export interface TemplateFormValues {
  ports: PortDraft[];
  label: string;
  shortName: string;
  deviceType: string;
  color: string | undefined;
  /** How the saved header color is decided — see `capturedHeaderColorField`. */
  headerColor: HeaderColorCapture;
  category: string;
  manufacturer: string;
  modelNumber: string;
  referenceUrl: string;
  hostname: string;
  powerDrawW: number | undefined;
  powerCapacityW: number | undefined;
  voltage: string | undefined;
  thermalBtuh: number | undefined;
  poeBudgetW: number | undefined;
  poeDrawW: number | undefined;
  unitCost: number | undefined;
  heightMm: number | undefined;
  widthMm: number | undefined;
  depthMm: number | undefined;
  weightKg: number | undefined;
  rackForm: DeviceData["rackForm"];
  isVenueProvided: boolean;
  auxiliaryData: AuxRow[];
  searchTermsRaw: string;
  /** The device being saved, for the fields a template inherits from the placed instance. */
  existing: DeviceData | undefined;
  /** Ports of the template the device was placed from, to recover links by label. */
  sourcePorts?: Port[];
}

/**
 * The name Update User Template saves. A device's name is its own (often just numbered, "Amp 1"),
 * so the template keeps the name it has (#474) — unless the user typed a new name in this very
 * editing session: the editor is the only place a template can be renamed.
 */
export function updatedTemplateLabel(templateLabel: string, formLabel: string, deviceLabel: string): string {
  const typed = formLabel.trim();
  return typed && typed !== deviceLabel.trim() ? typed : templateLabel;
}

function parseSearchTerms(raw: string): string[] {
  return raw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 20);
}

/**
 * Build the template written by Save as User Template, Update User Template and Update as
 * Custom. `overrides` carries the id (always) and, for updates and forks, the version and a
 * renamed label.
 */
export function buildDeviceTemplate(
  form: TemplateFormValues,
  overrides: Partial<DeviceTemplate> & Pick<DeviceTemplate, "id">,
): DeviceTemplate {
  const existing = form.existing;
  const rows = templateSourcePorts(form.ports, existing).filter((p) => p.label.trim());
  const ids = templatePortIds(rows, form.sourcePorts, existing);
  const finalPorts = remapNormals(
    rows.map((p, i) => ({ ...toTemplatePort(p), id: ids[i], label: p.label.trim() })),
    new Map(rows.map((p, i) => [p.id, ids[i]])),
  );
  const trimmedAux = trimTrailingEmpty(form.auxiliaryData);
  const slots = installedSlotsToDefinitions(existing?.slots, { includeNested: true });
  const searchTerms = parseSearchTerms(form.searchTermsRaw);
  return {
    deviceType: form.deviceType.trim() || "custom",
    label: form.label.trim() || "Custom Device",
    ...(form.shortName.trim() ? { shortName: form.shortName.trim() } : {}),
    ports: finalPorts,
    ...(form.color ? { color: form.color } : {}),
    // Save the device's header color with the template, so every device placed from it comes
    // out that color regardless of the two default settings (#354).
    ...capturedHeaderColorField(form.headerColor),
    ...(form.category.trim() ? { category: form.category.trim() } : {}),
    ...(form.manufacturer.trim() ? { manufacturer: form.manufacturer.trim() } : {}),
    ...(form.modelNumber.trim() ? { modelNumber: form.modelNumber.trim() } : {}),
    ...(form.referenceUrl.trim() ? { referenceUrl: form.referenceUrl.trim() } : {}),
    ...(form.hostname.trim() ? { hostname: form.hostname.trim() } : {}),
    ...(form.powerDrawW != null ? { powerDrawW: form.powerDrawW } : {}),
    ...(form.powerCapacityW != null && carriesPowerCapacity(form.deviceType) ? { powerCapacityW: form.powerCapacityW } : {}),
    ...(form.voltage ? { voltage: form.voltage } : {}),
    ...(form.thermalBtuh != null ? { thermalBtuh: form.thermalBtuh } : {}),
    ...(form.poeBudgetW != null ? { poeBudgetW: form.poeBudgetW } : {}),
    ...(form.poeDrawW != null ? { poeDrawW: form.poeDrawW } : {}),
    ...(form.unitCost != null ? { unitCost: form.unitCost } : {}),
    ...(form.heightMm != null ? { heightMm: form.heightMm } : {}),
    ...(form.widthMm != null ? { widthMm: form.widthMm } : {}),
    ...(form.depthMm != null ? { depthMm: form.depthMm } : {}),
    ...(form.weightKg != null ? { weightKg: form.weightKg } : {}),
    ...(form.rackForm ? { rackForm: form.rackForm } : {}),
    ...(form.isVenueProvided ? { isVenueProvided: true } : {}),
    // Convert InstalledSlot[] back to the blueprint SlotDefinition[] that DeviceTemplate
    // expects: the chassis' own slots with their installed cards as defaults, plus a
    // `parent/child` override per nested slot recording the card it held. Placement applies
    // those overrides where the parent card re-creates the sub-slot, so each slot is placed
    // once with the card it was saved with (#422) — see slotDefinitions.ts.
    ...(slots.length > 0 ? { slots } : {}),
    ...(existing?.slotFamily ? { slotFamily: existing.slotFamily as string } : {}),
    ...(trimmedAux.some((r) => r.text.trim()) ? { auxiliaryData: trimmedAux } : {}),
    ...(searchTerms.length > 0 ? { searchTerms } : {}),
    ...overrides,
  };
}

/**
 * The draft Submit to Community sends to the library: the hardware, not this placement of it.
 * `null` when there is nothing to submit (no labeled chassis port and no expansion slot).
 */
export function buildCommunityDraft(form: TemplateFormValues): Record<string, unknown> | null {
  const existing = form.existing;
  // A card installed in one of this device's slots is not part of the hardware being
  // submitted: its ports stay out of the chassis' port list (the library card carries them).
  const finalPorts = finalizePorts(templateSourcePorts(form.ports, existing), "tpl");
  // The API takes slot definitions ({ id, label, slotFamily }), not this device's installed
  // slots ({ slotId, portIds, … }) — sending those failed with "slots[0].id must be a
  // string" (#427). Only the chassis' own slots, and no default cards: the card you fitted
  // is your configuration, not what the hardware ships with.
  const slotDefs = installedSlotsToDefinitions(existing?.slots, { keepCard: () => false });
  // A modular frame whose only ports come from its cards is still a valid submission — its
  // slots are the point.
  if (finalPorts.length === 0 && slotDefs.length === 0) return null;

  let dt = form.deviceType.trim() || "custom";
  if (dt.startsWith("custom-")) dt = "";
  const trimmedAux = trimTrailingEmpty(form.auxiliaryData);
  const searchTerms = parseSearchTerms(form.searchTermsRaw);
  return {
    label: form.label.trim() || "Custom Device",
    ...(form.shortName.trim() ? { shortName: form.shortName.trim() } : {}),
    deviceType: dt,
    ports: finalPorts,
    ...(form.color ? { color: form.color } : {}),
    ...(form.manufacturer.trim() ? { manufacturer: form.manufacturer.trim() } : {}),
    ...(form.modelNumber.trim() ? { modelNumber: form.modelNumber.trim() } : {}),
    ...(form.referenceUrl.trim() ? { referenceUrl: form.referenceUrl.trim() } : {}),
    ...(form.category.trim() ? { category: form.category.trim() } : {}),
    ...(slotDefs.length > 0 ? { slots: slotDefs } : {}),
    ...(existing?.slotFamily ? { slotFamily: existing.slotFamily } : {}),
    ...(form.hostname.trim() ? { hostname: form.hostname.trim() } : {}),
    ...(form.powerDrawW != null ? { powerDrawW: form.powerDrawW } : {}),
    ...(form.powerCapacityW != null && carriesPowerCapacity(dt) ? { powerCapacityW: form.powerCapacityW } : {}),
    ...(form.voltage ? { voltage: form.voltage } : {}),
    ...(form.thermalBtuh != null ? { thermalBtuh: form.thermalBtuh } : {}),
    ...(form.poeBudgetW != null ? { poeBudgetW: form.poeBudgetW } : {}),
    ...(form.poeDrawW != null ? { poeDrawW: form.poeDrawW } : {}),
    ...(form.unitCost != null ? { unitCost: form.unitCost } : {}),
    ...(form.heightMm != null ? { heightMm: form.heightMm } : {}),
    ...(form.widthMm != null ? { widthMm: form.widthMm } : {}),
    ...(form.depthMm != null ? { depthMm: form.depthMm } : {}),
    ...(form.weightKg != null ? { weightKg: form.weightKg } : {}),
    ...(form.rackForm ? { rackForm: form.rackForm } : {}),
    ...(form.isVenueProvided ? { isVenueProvided: true } : {}),
    ...(trimmedAux.some((r) => r.text.trim()) ? { auxiliaryData: trimmedAux } : {}),
    ...(searchTerms.length > 0 ? { searchTerms } : {}),
  };
}

/** Everything the preset builder reads out of the device editor's form. */
export interface PresetFormValues {
  ports: PortDraft[];
  hiddenPorts: string[];
  color: string | undefined;
  /** How the saved header color is decided — see `capturedHeaderColorField`. */
  headerColor: HeaderColorCapture;
}

/** Build the project preset written by Save as Preset. */
export function buildTemplatePreset(form: PresetFormValues): TemplatePreset {
  // Normalize ports to stable preset IDs. A preset belongs to the device's own template, so
  // unlike a new template it keeps each port's link to it — placement carries that over.
  const labeled = form.ports.filter((p) => p.label.trim());
  const presetPorts = finalizePorts(labeled, "preset").map((p, i) =>
    labeled[i].templatePortId ? { ...p, templatePortId: labeled[i].templatePortId } : p);

  // Remap hiddenPorts through old→new mapping
  const idMap = new Map<string, string>();
  form.ports.filter((p) => p.label.trim()).forEach((p, i) => { idMap.set(p.id, `preset-${i}`); });
  const presetHidden = form.hiddenPorts
    .map((id) => idMap.get(id) ?? id)
    .filter((id) => presetPorts.some((p) => p.id === id));

  return {
    ports: presetPorts,
    ...(presetHidden.length > 0 ? { hiddenPorts: presetHidden } : {}),
    ...(form.color ? { color: form.color } : {}),
    // The header color rides along with the preset, so every later device placed from this
    // template comes out that color ahead of the project and app defaults (#354).
    ...capturedHeaderColorField(form.headerColor),
  };
}
