import type {
  ConnectionEdge,
  ConnectorType,
  DeviceData,
  DeviceTemplate,
  Port,
  PortDirection,
  SchematicNode,
  SignalType,
  SlotDefinition,
} from "./types";
import { areConnectorsCompatible } from "./connectorTypes";
import { isPatchPoint, jackFaceConnector, panelFaces, resolvableHops, segmentsForEdge } from "./patchCircuits";
import { getCardsByFamily, getTemplateById } from "./templateApi";
import { applySlotOverride, dropBakedCardPorts, splitSlotOverrides } from "./slotDefinitions";

export type HandleSuffix = "" | "-in" | "-out" | "-rear" | "-front";

export type MatchSource =
  | "templatePortId"
  | "label"
  | "signal+connector+dir"
  | "signal+dir"
  | "carried-card"
  | "auto-installed-card"
  | "manual"
  | "none";

export type PortConflict =
  | { kind: "directionMismatch"; old: PortDirection; nw: PortDirection }
  | { kind: "signalMismatch"; old: SignalType; nw: SignalType }
  | { kind: "connectorMismatch"; old: ConnectorType | undefined; nw: ConnectorType | undefined }
  | { kind: "capacityExceeded" };

/** Stable reference to a port on the new device — resolved by the store at apply time. */
export type NewPortRef =
  | { kind: "base"; templatePortId: string }
  | { kind: "card"; slotId: string; cardTemplatePortId: string };

export interface PortMapping {
  oldPort: Port;                       // the port that owns oldHandle
  oldHandle: string;                   // exact React Flow handle id (with suffix)
  oldHandleSuffix: HandleSuffix;
  oldEndpoint: "source" | "target";    // which end of each edge equals the device
  edges: ConnectionEdge[];             // edges currently using this exact handle
  newPortRef: NewPortRef | null;       // null = drop these edges
  newPortPreview: Port | null;         // hydrated for UI display only
  conflict: PortConflict | null;
  matchSource: MatchSource;
}

/** What one patched cable meets on its other end, for checking a new jack still mates. */
interface PatchNeighbor {
  side: "in" | "out";
  connector: ConnectorType | undefined;
  /** "Console Out 1" */
  label: string;
  /** Set when the other end is another jack of the panel being swapped. */
  samePanelPortId?: string;
  /** It already didn't mate before the swap, so the swap isn't what breaks it. */
  misfitBefore: boolean;
}

export type PatchLoss =
  | { kind: "notPanel" }
  | { kind: "noJack" }
  | { kind: "taken" }
  | { kind: "misfit"; panelConnector: ConnectorType; otherConnector: ConnectorType; otherLabel: string };

/** A patched jack of the old panel (edge.data.patchHops) and the jack its patch moves to. */
export interface PatchMapping {
  oldPort: Port;
  /** Place on the old panel, from 1, as the Patch Bay numbers its jacks. */
  position: number;
  /** See numberJacks. */
  jackNumber: number | null;
  numbersRepeat: boolean;
  numbersInOrder: boolean;
  labelIsUnique: boolean;
  oldTemplateId: string | undefined;
  edges: ConnectionEdge[];
  neighbors: PatchNeighbor[];
  newPortRef: NewPortRef | null;       // null = the patch is lost
  newPortPreview: Port | null;
  matchSource: "template" | "label" | "number" | "position" | "manual" | "none";
  /** Why the patch is lost; null when it is kept, or when the user chose to drop it. */
  loss: PatchLoss | null;
}

export interface AutoInstalledCard {
  slotId: string;                      // new-template slot id (full path for nested)
  slotLabel: string;
  slotFamily: string;
  cardTemplateId: string;
  cardLabel: string;
  source: "carried-over" | "auto-installed";
  /** UI checkbox enables/disables. Defaults true on creation. */
  enabled: boolean;
  /** Old-port handles whose edges this card currently satisfies (for the dialog summary). */
  satisfiedHandles: string[];
}

export interface FactualChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface SwapPlan {
  oldNodeId: string;
  newTemplate: DeviceTemplate;
  /** Extra templates the planner is allowed to consult (e.g. customTemplates). */
  customTemplates: DeviceTemplate[];
  mappings: PortMapping[];
  /** Patches made on the Patch Bay through this panel, one per jack. */
  patches: PatchMapping[];
  /** The old panel is flipped, and the new device will be too if it is a patch point. */
  patchFlipped: boolean;
  /** Cards installed in the new device — carry-overs and auto-installs together. */
  installedCards: AutoInstalledCard[];
  /** Old-device installed cards that couldn't be carried over. */
  cardsLost: { slotLabel: string; cardLabel: string }[];
  factualChanges: FactualChange[];
  /** Cached pool of new ports (base + enabled-card ports) for the UI dropdowns. */
  newPortPool: Port[];
}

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

// ─────────────────────────────────────────────────────────────────────────────
// Handle parsing — mirrors store.ts:getPortFromHandle so we stay in lockstep.
// ─────────────────────────────────────────────────────────────────────────────

function parseHandle(handle: string): { basePortId: string; suffix: HandleSuffix } {
  const m = handle.match(/^(.*)-(in|out|rear|front)$/);
  if (m) return { basePortId: m[1], suffix: `-${m[2]}` as HandleSuffix };
  return { basePortId: handle, suffix: "" };
}

function suffixesForDirection(dir: PortDirection): HandleSuffix[] {
  if (dir === "bidirectional") return ["-in", "-out"];
  if (dir === "passthrough") return ["-rear", "-front"];
  return [""];
}

/** Choose the best handle on a new port for an old handle suffix. Returns null if no sensible mapping. */
export function chooseNewHandleSuffix(oldSuffix: HandleSuffix, newDir: PortDirection): HandleSuffix | null {
  const newSuffixes = suffixesForDirection(newDir);
  if (newSuffixes.includes(oldSuffix)) return oldSuffix;
  // Cross-direction translation: best-effort
  if (oldSuffix === "-in" || oldSuffix === "-out") {
    if (newDir === "input" || newDir === "output") return "";
    if (newDir === "passthrough") return oldSuffix === "-in" ? "-rear" : "-front";
  }
  if (oldSuffix === "-rear" || oldSuffix === "-front") {
    if (newDir === "input" || newDir === "output") return "";
    if (newDir === "bidirectional") return oldSuffix === "-rear" ? "-in" : "-out";
  }
  if (oldSuffix === "") {
    if (newDir === "bidirectional") return "-in"; // arbitrary; user can remap
    if (newDir === "passthrough") return "-rear";
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Synthetic port IDs for the planner. Real IDs are assigned by the store at
// apply time; here we just need stable references for the UI and re-matching.
// ─────────────────────────────────────────────────────────────────────────────

function basePortId(templatePortId: string): string {
  return `base:${templatePortId}`;
}

function cardPortId(slotId: string, cardTemplatePortId: string): string {
  return `card:${slotId}:${cardTemplatePortId}`;
}

function refForPort(p: Port): NewPortRef {
  if (p.id.startsWith("card:")) {
    const rest = p.id.slice("card:".length);
    const idx = rest.lastIndexOf(":");
    return { kind: "card", slotId: rest.slice(0, idx), cardTemplatePortId: rest.slice(idx + 1) };
  }
  // "base:<templatePortId>"
  return { kind: "base", templatePortId: p.id.slice("base:".length) };
}

function hydrateBasePorts(template: DeviceTemplate): Port[] {
  return template.ports.map((p) => ({
    ...p,
    id: basePortId(p.id),
    templatePortId: p.id,
  }));
}

function hydrateCardPorts(cardTemplate: DeviceTemplate, slotId: string, slotLabel: string): Port[] {
  return cardTemplate.ports.map((p) => ({
    ...p,
    id: cardPortId(slotId, p.id),
    section: slotLabel,
    templatePortId: p.id,
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// Slot walker — flattens nested slot definitions to a path-id list so the
// auto-installer can address them.
// ─────────────────────────────────────────────────────────────────────────────

interface FlatSlot {
  slotId: string;       // full path id ("parent/child")
  slotLabel: string;    // full display label ("Parent > Child")
  slotFamily: string;
  defaultCardId?: string;
}

function flattenSlots(
  slots: SlotDefinition[] | undefined,
  customTemplates: DeviceTemplate[],
  parentId?: string,
  parentLabel?: string,
  inheritedOverrides?: ReadonlyMap<string, SlotDefinition>,
): FlatSlot[] {
  if (!slots) return [];
  // A user template's nested-slot overrides (`parent/child` ids) apply where the walk reaches
  // that path; they are not extra top-level slots (#422).
  let defs = slots;
  let overrides = inheritedOverrides;
  if (!parentId) ({ topLevel: defs, overrides } = splitSlotOverrides(slots));
  const out: FlatSlot[] = [];
  for (const raw of defs) {
    const fullId = parentId ? `${parentId}/${raw.id}` : raw.id;
    const s = parentId ? applySlotOverride(raw, fullId, overrides) : raw;
    const fullLabel = parentLabel ? `${parentLabel} > ${s.label}` : s.label;
    out.push({ slotId: fullId, slotLabel: fullLabel, slotFamily: s.slotFamily, defaultCardId: s.defaultCardId });
    // Recurse into the default card's sub-slots (one level — matches store.ts:processTemplateSlots).
    if (s.defaultCardId) {
      const card = getTemplateById(s.defaultCardId, customTemplates);
      if (card?.slots) out.push(...flattenSlots(card.slots, customTemplates, fullId, fullLabel, overrides));
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Matching passes
// ─────────────────────────────────────────────────────────────────────────────

interface HandleEntry {
  oldPort: Port;
  oldHandle: string;
  oldHandleSuffix: HandleSuffix;
  oldEndpoint: "source" | "target";
  edges: ConnectionEdge[];
  /** Which of the panel's jacks with this label it is, from 0 (two banks both labelled 1–12). */
  labelIndex?: number;
}

/** Which of the passthrough jacks sharing this jack's label it is, from 0. */
function labelIndexOf(port: Port, ports: Port[]): number | undefined {
  if (port.direction !== "passthrough") return undefined;
  return ports.filter((p) => p.direction === "passthrough" && labelKey(p) === labelKey(port)).findIndex((p) => p.id === port.id);
}

function collectHandles(oldDevice: DeviceData, oldNodeId: string, edges: ConnectionEdge[]): HandleEntry[] {
  const byKey = new Map<string, HandleEntry>();
  const portsById = new Map(oldDevice.ports.map((p) => [p.id, p]));

  function addEdge(edge: ConnectionEdge, endpoint: "source" | "target", handle: string | null | undefined) {
    if (!handle) return;
    const { basePortId } = parseHandle(handle);
    const port = portsById.get(basePortId);
    if (!port) return; // orphan handle; nothing to map
    const { suffix } = parseHandle(handle);
    const key = `${handle}|${endpoint}`;
    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        oldPort: port,
        oldHandle: handle,
        oldHandleSuffix: suffix,
        oldEndpoint: endpoint,
        edges: [],
        labelIndex: labelIndexOf(port, oldDevice.ports),
      };
      byKey.set(key, entry);
    }
    entry.edges.push(edge);
  }

  for (const e of edges) {
    if (e.source === oldNodeId) addEdge(e, "source", e.sourceHandle);
    if (e.target === oldNodeId) addEdge(e, "target", e.targetHandle);
  }

  return [...byKey.values()];
}

function computeConflict(entry: HandleEntry, candidate: Port): PortConflict | null {
  if (entry.oldPort.direction !== candidate.direction) {
    return { kind: "directionMismatch", old: entry.oldPort.direction, nw: candidate.direction };
  }
  if (entry.oldPort.signalType !== candidate.signalType) {
    return { kind: "signalMismatch", old: entry.oldPort.signalType, nw: candidate.signalType };
  }
  if (entry.oldPort.connectorType && candidate.connectorType && entry.oldPort.connectorType !== candidate.connectorType) {
    return { kind: "connectorMismatch", old: entry.oldPort.connectorType, nw: candidate.connectorType };
  }
  if (entry.edges.length > 1 && !candidate.multiConnect && entry.oldEndpoint === "target") {
    return { kind: "capacityExceeded" };
  }
  return null;
}

/** New port id → the old port that took it. */
type Claims = Map<string, string>;

/** The two faces of one passthrough jack move together; otherwise each new port is taken once. */
function isFree(claimed: Claims, candidate: Port, oldPortId: string): boolean {
  const by = claimed.get(candidate.id);
  return by === undefined || (by === oldPortId && candidate.direction === "passthrough");
}

function findMatch(
  entry: HandleEntry,
  pool: Port[],
  claimed: Claims,
  pass: "templatePortId" | "label" | "signal+connector+dir" | "signal+dir",
): { port: Port; conflict: PortConflict | null } | null {
  // Of several jacks with this label, the one in the same place among them comes first.
  const twin = pass === "label" && entry.labelIndex !== undefined
    ? pool.find((p) => labelKey(p) === labelKey(entry.oldPort) && labelIndexOf(p, pool) === entry.labelIndex)
    : undefined;
  for (const candidate of twin ? [twin, ...pool] : pool) {
    if (!isFree(claimed, candidate, entry.oldPort.id)) continue;
    // Auto-suggester never crosses directions (user can override manually).
    if (chooseNewHandleSuffix(entry.oldHandleSuffix, candidate.direction) === null) continue;

    if (pass === "templatePortId") {
      if (!entry.oldPort.templatePortId || candidate.templatePortId !== entry.oldPort.templatePortId) continue;
    } else if (pass === "label") {
      if (entry.oldPort.label.trim().toLowerCase() !== candidate.label.trim().toLowerCase()) continue;
      if (entry.oldPort.direction !== candidate.direction) continue;
    } else if (pass === "signal+connector+dir") {
      if (entry.oldPort.signalType !== candidate.signalType) continue;
      if (entry.oldPort.direction !== candidate.direction) continue;
      if (entry.oldPort.connectorType !== candidate.connectorType) continue;
    } else if (pass === "signal+dir") {
      if (entry.oldPort.signalType !== candidate.signalType) continue;
      if (entry.oldPort.direction !== candidate.direction) continue;
    }

    return { port: candidate, conflict: computeConflict(entry, candidate) };
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Card carry-over + auto-install
// ─────────────────────────────────────────────────────────────────────────────

interface AvailableSlot {
  slot: FlatSlot;
  occupiedBy: AutoInstalledCard | null; // null = empty
}

function buildSlots(newTemplate: DeviceTemplate, customTemplates: DeviceTemplate[]): AvailableSlot[] {
  return flattenSlots(newTemplate.slots, customTemplates).map((s) => ({ slot: s, occupiedBy: null }));
}

function carryOverCards(
  oldDevice: DeviceData,
  slots: AvailableSlot[],
  customTemplates: DeviceTemplate[],
): { cards: AutoInstalledCard[]; lost: { slotLabel: string; cardLabel: string }[] } {
  const cards: AutoInstalledCard[] = [];
  const lost: { slotLabel: string; cardLabel: string }[] = [];
  for (const oldSlot of oldDevice.slots ?? []) {
    if (!oldSlot.cardTemplateId) continue;
    const target = slots.find((s) => !s.occupiedBy && s.slot.slotFamily === oldSlot.slotFamily);
    if (!target) {
      lost.push({ slotLabel: oldSlot.label, cardLabel: oldSlot.cardLabel ?? "(unknown card)" });
      continue;
    }
    const cardTpl = getTemplateById(oldSlot.cardTemplateId, customTemplates);
    if (!cardTpl) {
      lost.push({ slotLabel: oldSlot.label, cardLabel: oldSlot.cardLabel ?? "(unknown card)" });
      continue;
    }
    const card: AutoInstalledCard = {
      slotId: target.slot.slotId,
      slotLabel: target.slot.slotLabel,
      slotFamily: target.slot.slotFamily,
      cardTemplateId: oldSlot.cardTemplateId,
      cardLabel: cardTpl.label,
      source: "carried-over",
      enabled: true,
      satisfiedHandles: [],
    };
    target.occupiedBy = card;
    cards.push(card);
  }
  return { cards, lost };
}

/** Score how many unmapped handles a given card would satisfy if installed in the given slot. */
function scoreCardCandidate(
  cardTemplate: DeviceTemplate,
  slot: FlatSlot,
  unmappedEntries: HandleEntry[],
): { score: number; satisfiedHandles: string[] } {
  const ports = hydrateCardPorts(cardTemplate, slot.slotId, slot.slotLabel);
  const claimed: Claims = new Map();
  const satisfied: string[] = [];
  // Greedy: try each pass against the card's ports.
  for (const pass of ["templatePortId", "label", "signal+connector+dir", "signal+dir"] as const) {
    for (const entry of unmappedEntries) {
      if (satisfied.includes(entry.oldHandle + "|" + entry.oldEndpoint)) continue;
      const m = findMatch(entry, ports, claimed, pass);
      if (m) {
        claimed.set(m.port.id, entry.oldPort.id);
        satisfied.push(entry.oldHandle + "|" + entry.oldEndpoint);
      }
    }
  }
  return { score: satisfied.length, satisfiedHandles: satisfied };
}

function autoInstallCards(
  slots: AvailableSlot[],
  unmappedEntries: HandleEntry[],
  customTemplates: DeviceTemplate[],
): AutoInstalledCard[] {
  const installed: AutoInstalledCard[] = [];
  // Loop: pick the (slot, card) with highest score; install; recompute unmapped; repeat.
  // Each iteration consumes at least one slot AND at least one unmapped entry, so the
  // loop is bounded by min(slots.length, unmappedEntries.length).
  while (true) {
    const emptySlots = slots.filter((s) => !s.occupiedBy);
    if (emptySlots.length === 0) break;
    if (unmappedEntries.length === 0) break;

    let best: { slot: AvailableSlot; card: DeviceTemplate; score: number; satisfiedHandles: string[] } | null = null;
    for (const slot of emptySlots) {
      const candidates = getCardsByFamily(slot.slot.slotFamily, customTemplates);
      for (const card of candidates) {
        const { score, satisfiedHandles } = scoreCardCandidate(card, slot.slot, unmappedEntries);
        if (score === 0) continue;
        if (!best || score > best.score) {
          best = { slot, card, score, satisfiedHandles };
        }
      }
    }
    if (!best) break; // no card helps anymore

    const installedCard: AutoInstalledCard = {
      slotId: best.slot.slot.slotId,
      slotLabel: best.slot.slot.slotLabel,
      slotFamily: best.slot.slot.slotFamily,
      cardTemplateId: best.card.id ?? best.card.deviceType,
      cardLabel: best.card.label,
      source: "auto-installed",
      enabled: true,
      satisfiedHandles: best.satisfiedHandles,
    };
    best.slot.occupiedBy = installedCard;
    installed.push(installedCard);

    // Remove satisfied entries from unmapped pool.
    const satisfiedKeys = new Set(best.satisfiedHandles);
    unmappedEntries = unmappedEntries.filter(
      (e) => !satisfiedKeys.has(e.oldHandle + "|" + e.oldEndpoint),
    );
  }
  return installed;
}

// ─────────────────────────────────────────────────────────────────────────────
// Patches made on the Patch Bay — no connection touches the panel, so they are
// matched jack to jack rather than handle to handle.
// ─────────────────────────────────────────────────────────────────────────────

/** The number a plain "Port 7" / "Jack 7" / "7" label prints, if it is one. */
export function printedJackNumber(label: string): number | null {
  const m = /^(?:port|jack|way|point|circuit)?\s*#?\s*(\d+)$/i.exec(label.trim());
  return m ? Number(m[1]) : null;
}

/** Jack numbers: the printed one, else one more than the jack before it, so a renamed jack
 *  keeps its place and a removed one leaves its gap. Panels printed out of order can't be
 *  counted on from, and a jack with no room before the next printed number gets none.
 *  Null when printed numbers repeat (two banks of 1–12). */
function numberJacks(jacks: Port[]): Map<string, number> | null {
  const printed = jacks.map((p) => printedJackNumber(p.label));
  const used = new Set(printed.filter((n) => n !== null));
  if (used.size < printed.filter((n) => n !== null).length) return null;
  const inOrder = numbersInOrder(jacks);
  const numbers = new Map<string, number>();
  let last = 0;
  jacks.forEach((p, i) => {
    const n = printed[i] ?? last + 1;
    if (printed[i] === null && (!inOrder || used.has(n))) return;
    numbers.set(p.id, n);
    last = n;
  });
  return numbers;
}

function numbersInOrder(jacks: Port[]): boolean {
  const printed = jacks.map((p) => printedJackNumber(p.label)).filter((n) => n !== null);
  return printed.every((n, i) => i === 0 || n > printed[i - 1]);
}

const labelKey = (p: Port) => p.label.trim().toLowerCase();

/** Jacks whose label no other jack of the panel has, by that label. */
function uniqueLabels(jacks: Port[]): Map<string, Port> {
  const byLabel = new Map<string, Port>();
  const repeated = new Set<string>([""]);
  for (const p of jacks) {
    if (byLabel.has(labelKey(p))) repeated.add(labelKey(p));
    byLabel.set(labelKey(p), p);
  }
  for (const label of repeated) byLabel.delete(label);
  return byLabel;
}

function collectPatches(
  oldDevice: DeviceData,
  oldNodeId: string,
  edges: ConnectionEdge[],
  nodes: SchematicNode[],
): PatchMapping[] {
  const byPort = new Map<string, PatchMapping>();
  const jacks = oldDevice.ports.filter((p) => p.direction === "passthrough");
  const numbers = numberJacks(jacks);
  const unique = uniqueLabels(jacks);
  const faces = panelFaces(oldDevice);
  for (const edge of edges) {
    const mine = (edge.data?.patchHops ?? []).filter((h) => h.panelNodeId === oldNodeId);
    if (mine.length === 0) continue;
    const hops = resolvableHops(edge, nodes);
    const segments = segmentsForEdge(edge, nodes, edges, "");
    for (const hop of mine) {
      const oldPort = oldDevice.ports.find((p) => p.id === hop.portId);
      if (!oldPort) continue; // the jack was already gone before the swap
      let patch = byPort.get(oldPort.id);
      if (!patch) {
        patch = {
          oldPort, position: jacks.indexOf(oldPort) + 1, jackNumber: numbers?.get(oldPort.id) ?? null, numbersRepeat: numbers === null, numbersInOrder: numbersInOrder(jacks),
          labelIsUnique: unique.get(labelKey(oldPort)) === oldPort, oldTemplateId: oldDevice.templateId,
          edges: [], neighbors: [], newPortRef: null, newPortPreview: null, matchSource: "none", loss: null,
        };
        byPort.set(oldPort.id, patch);
      }
      patch.edges.push(edge);
      const i = hops.indexOf(hop);
      if (i < 0) continue;
      for (const side of ["in", "out"] as const) {
        const other = side === "in" ? segments[i].from : segments[i + 1].to;
        const connector = other.port?.connectorType;
        const next = side === "in" ? hops[i - 1] : hops[i + 1];
        patch.neighbors.push({
          side,
          connector,
          label: `${other.label} ${other.portLabel}`.trim(),
          ...(next?.panelNodeId === oldNodeId ? { samePanelPortId: next.portId } : {}),
          misfitBefore: !areConnectorsCompatible(jackFaceConnector(oldPort, faces[side]), connector),
        });
      }
    }
  }
  const order = new Map(oldDevice.ports.map((p, i) => [p.id, i]));
  return [...byPort.values()].sort((a, b) => order.get(a.oldPort.id)! - order.get(b.oldPort.id)!);
}

/** Why this patch can't land on `jack`, or null when every cable it carries still mates. */
function patchMisfit(patch: PatchMapping, jack: Port, others: PatchMapping[], flipped: boolean): PatchLoss | null {
  const faces = panelFaces(flipped ? { patchFlipped: true } : undefined);
  for (const n of patch.neighbors) {
    if (n.misfitBefore) continue;
    let otherConnector = n.connector;
    if (n.samePanelPortId) {
      const moved = others.find((p) => p.oldPort.id === n.samePanelPortId)?.newPortPreview;
      if (!moved) continue; // checked from that jack's side once it has a place
      otherConnector = jackFaceConnector(moved, faces[n.side === "in" ? "out" : "in"]);
    }
    const panelConnector = jackFaceConnector(jack, faces[n.side]);
    if (panelConnector && otherConnector && !areConnectorsCompatible(panelConnector, otherConnector)) {
      return { kind: "misfit", panelConnector, otherConnector, otherLabel: n.label };
    }
  }
  return null;
}

/** Place each patch on the new panel around the jacks connections already took: the user's
 *  own picks, then the same jack of the same model, the same label, number, and position. */
function placePatches(patches: PatchMapping[], pool: Port[], taken: Claims, newTemplate: DeviceTemplate, flipped: boolean): PatchMapping[] {
  if (patches.length === 0) return patches;
  const isPanel = isPatchPoint({ deviceType: newTemplate.deviceType, ports: pool });
  const jacks = isPanel ? pool.filter((p) => p.direction === "passthrough") : [];
  const numbers = numberJacks(jacks);
  const byPrintedNumber = numbers !== null && !patches.some((p) => p.numbersRepeat);
  const inOrder = numbersInOrder(jacks);
  const unique = uniqueLabels(jacks);
  const claimed: Claims = new Map(taken);
  const placed: PatchMapping[] = patches.map((p) => ({
    ...p, newPortRef: null, newPortPreview: null, matchSource: "none",
    loss: isPanel ? { kind: "noJack" } : { kind: "notPanel" },
  }));
  const tryPlace = (i: number, jack: Port | undefined, source: PatchMapping["matchSource"]) => {
    if (!jack) return;
    const p = placed[i];
    const loss: PatchLoss | null = isFree(claimed, jack, p.oldPort.id) ? patchMisfit(p, jack, placed, flipped) : { kind: "taken" };
    if (loss) {
      if (p.loss?.kind === "noJack" && !(source === "position" && byPrintedNumber)) placed[i] = { ...p, loss };
      return;
    }
    claimed.set(jack.id, p.oldPort.id);
    placed[i] = { ...p, newPortRef: refForPort(jack), newPortPreview: jack, matchSource: source, loss: null };
  };

  patches.forEach((p, i) => {
    if (p.matchSource !== "manual") return;
    if (!p.newPortRef) placed[i] = { ...placed[i], matchSource: "manual", loss: null };
    else tryPlace(i, jacks.find((j) => j.id === p.newPortPreview?.id), "manual");
  });
  const open = (i: number) => !placed[i].newPortRef && placed[i].matchSource !== "manual";
  const pass = (source: PatchMapping["matchSource"], find: (p: PatchMapping) => Port | undefined) =>
    patches.forEach((p, i) => { if (open(i)) tryPlace(i, find(p), source); });
  pass("template", (p) => {
    // Port ids mean nothing between two different models.
    const link = newTemplate.id && p.oldTemplateId === newTemplate.id ? p.oldPort.templatePortId : undefined;
    const same = link ? jacks.filter((j) => j.templatePortId === link) : [];
    return same.length > 1 ? same.find((j) => j.section === p.oldPort.section) : same[0];
  });
  pass("label", (p) => (p.labelIsUnique ? unique.get(labelKey(p.oldPort)) : undefined));
  // A counted-on number only means something when both panels are numbered in order.
  if (byPrintedNumber) pass("number", (p) => jacks.find((j) => numbers.get(j.id) === p.jackNumber &&
    ((inOrder && p.numbersInOrder) || (printedJackNumber(j.label) !== null && printedJackNumber(p.oldPort.label) !== null))));
  // When numbers repeat on either panel, position is the number. Otherwise it is the last
  // resort, for a jack whose number the new panel doesn't have.
  pass("position", (p) => {
    const at = placed[patches.indexOf(p)];
    return !byPrintedNumber || at.loss?.kind === "noJack" ? jacks[p.position - 1] : undefined;
  });
  return placed;
}

function connectionClaims(mappings: PortMapping[]): Claims {
  return new Map(mappings.flatMap((m) => (m.newPortPreview ? [[m.newPortPreview.id, m.oldPort.id] as const] : [])));
}

function withPatchesPlaced(plan: SwapPlan): SwapPlan {
  const patches = placePatches(plan.patches, plan.newPortPool, connectionClaims(plan.mappings), plan.newTemplate, plan.patchFlipped);
  return { ...plan, patches };
}

/** The new panel's jacks, and what stops this patch moving to each (null = it can). */
export function patchJackOptions(plan: SwapPlan, patch: PatchMapping): { jack: Port; blocked: "taken" | "misfit" | null }[] {
  if (!isPatchPoint({ deviceType: plan.newTemplate.deviceType, ports: plan.newPortPool })) return [];
  const claimed = connectionClaims(plan.mappings);
  for (const p of plan.patches) if (p.newPortPreview) claimed.set(p.newPortPreview.id, p.oldPort.id);
  return plan.newPortPool.filter((p) => p.direction === "passthrough").map((jack) => ({
    jack,
    blocked: !isFree(claimed, jack, patch.oldPort.id) ? "taken"
      : patchMisfit(patch, jack, plan.patches, plan.patchFlipped) ? "misfit" : null,
  }));
}

/** User picks another jack (or null = lose the patch) for one patched jack. */
export function applyManualPatch(plan: SwapPlan, oldPortId: string, newPortId: string | null): SwapPlan {
  const jack = newPortId === null ? null : plan.newPortPool.find((p) => p.id === newPortId);
  if (jack === undefined) return plan;
  return withPatchesPlaced({
    ...plan,
    patches: plan.patches.map((p) => (p.oldPort.id === oldPortId
      ? { ...p, newPortRef: jack && refForPort(jack), newPortPreview: jack, matchSource: "manual" }
      : p)),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Pool assembly + final match
// ─────────────────────────────────────────────────────────────────────────────

function assemblePool(
  newTemplate: DeviceTemplate,
  installedCards: AutoInstalledCard[],
  customTemplates: DeviceTemplate[],
): Port[] {
  const cardPorts: Port[] = [];
  for (const card of installedCards) {
    if (!card.enabled) continue;
    const tpl = getTemplateById(card.cardTemplateId, customTemplates);
    if (!tpl) continue;
    cardPorts.push(...hydrateCardPorts(tpl, card.slotId, card.slotLabel));
  }
  // A template saved by an older build lists its installed cards' ports as its own too; the
  // card's ports win, so the pool offers each port once (#422).
  return [...dropBakedCardPorts(hydrateBasePorts(newTemplate), cardPorts).kept, ...cardPorts];
}

function finalizeMappings(
  entries: HandleEntry[],
  pool: Port[],
  installedCards: AutoInstalledCard[],
  /** Runs once ids and labels are matched, before the looser signal passes: takes the jacks
   *  that patches have an exact match on. */
  claimForPatches?: (claimed: Claims) => void,
): PortMapping[] {
  const claimed: Claims = new Map();
  const cardsBySatisfiedHandle = new Map<string, AutoInstalledCard>();
  for (const card of installedCards) {
    for (const h of card.satisfiedHandles) cardsBySatisfiedHandle.set(h, card);
  }

  // Pass per match-source priority. Each pass tries every unmapped entry.
  const result: (PortMapping | null)[] = entries.map(() => null);

  const passes: Array<{
    source: MatchSource;
    pass: "templatePortId" | "label" | "signal+connector+dir" | "signal+dir";
  }> = [
    { source: "templatePortId", pass: "templatePortId" },
    { source: "label", pass: "label" },
    { source: "signal+connector+dir", pass: "signal+connector+dir" },
    { source: "signal+dir", pass: "signal+dir" },
  ];

  for (const { source, pass } of passes) {
    if (pass === "signal+connector+dir") claimForPatches?.(claimed);
    entries.forEach((entry, i) => {
      if (result[i]) return;
      const m = findMatch(entry, pool, claimed, pass);
      if (!m) return;
      claimed.set(m.port.id, entry.oldPort.id);
      const handleKey = entry.oldHandle + "|" + entry.oldEndpoint;
      const card = cardsBySatisfiedHandle.get(handleKey);
      result[i] = {
        oldPort: entry.oldPort,
        oldHandle: entry.oldHandle,
        oldHandleSuffix: entry.oldHandleSuffix,
        oldEndpoint: entry.oldEndpoint,
        edges: entry.edges,
        newPortRef: refForPort(m.port),
        newPortPreview: m.port,
        conflict: m.conflict,
        matchSource: card?.source === "carried-over" ? "carried-card"
          : card?.source === "auto-installed" ? "auto-installed-card"
          : source,
      };
    });
  }

  // Remaining entries get null mapping (drop).
  return entries.map((entry, i) => {
    if (result[i]) return result[i]!;
    return {
      oldPort: entry.oldPort,
      oldHandle: entry.oldHandle,
      oldHandleSuffix: entry.oldHandleSuffix,
      oldEndpoint: entry.oldEndpoint,
      edges: entry.edges,
      newPortRef: null,
      newPortPreview: null,
      conflict: null,
      matchSource: "none",
    };
  });
}

function computeFactualChanges(oldDevice: DeviceData, newTemplate: DeviceTemplate): FactualChange[] {
  const out: FactualChange[] = [];
  for (const field of FACTUAL_FIELDS) {
    const before = (oldDevice as Record<string, unknown>)[field];
    const after = (newTemplate as unknown as Record<string, unknown>)[field];
    if (before !== after) out.push({ field, before, after });
  }
  return out;
}

function patchClaimer(patches: PatchMapping[], pool: Port[], newTemplate: DeviceTemplate, flipped: boolean) {
  return (claimed: Claims) => {
    for (const p of placePatches(patches, pool, claimed, newTemplate, flipped)) {
      if (p.newPortPreview) claimed.set(p.newPortPreview.id, p.oldPort.id);
    }
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

export function planDeviceSwap(
  oldDevice: DeviceData,
  oldNodeId: string,
  newTemplate: DeviceTemplate,
  edges: ConnectionEdge[],
  customTemplates: DeviceTemplate[] = [],
  /** The whole schematic, for checking that patched cables still mate; without it patches
   *  are placed by number and label alone. */
  nodes: SchematicNode[] = [],
): SwapPlan {
  const entries = collectHandles(oldDevice, oldNodeId, edges);
  const patches = collectPatches(oldDevice, oldNodeId, edges, nodes);
  const patchFlipped = !!oldDevice.patchFlipped;

  const slots = buildSlots(newTemplate, customTemplates);

  // Carry over installed cards from the old device.
  const carriedOver = carryOverCards(oldDevice, slots, customTemplates);

  // Now figure out which entries are *not yet satisfied* by base ports + carried-over cards.
  // We do a dry run of finalizeMappings to learn what's unmapped, then auto-install cards
  // greedily to plug the gaps.
  const initialPool = assemblePool(newTemplate, carriedOver.cards, customTemplates);
  // First, mark which carried-over cards actually satisfy specific entries (for the dialog).
  for (const card of carriedOver.cards) {
    const cardPortIds = new Set(initialPool.filter((p) => p.section === card.slotLabel).map((p) => p.id));
    const claimed: Claims = new Map();
    const satisfied: string[] = [];
    for (const pass of ["templatePortId", "label", "signal+connector+dir", "signal+dir"] as const) {
      for (const entry of entries) {
        const handleKey = entry.oldHandle + "|" + entry.oldEndpoint;
        if (satisfied.includes(handleKey)) continue;
        // Only check this card's ports.
        const cardPortPool = initialPool.filter((p) => cardPortIds.has(p.id));
        const m = findMatch(entry, cardPortPool, claimed, pass);
        if (m) {
          claimed.set(m.port.id, entry.oldPort.id);
          satisfied.push(handleKey);
        }
      }
    }
    card.satisfiedHandles = satisfied;
  }

  const dryRun = finalizeMappings(entries, initialPool, carriedOver.cards);
  const stillUnmapped = entries.filter((_, i) => dryRun[i].newPortRef === null);

  const autoInstalled = autoInstallCards(slots, stillUnmapped, customTemplates);

  const installedCards = [...carriedOver.cards, ...autoInstalled];
  const finalPool = assemblePool(newTemplate, installedCards, customTemplates);
  const mappings = finalizeMappings(entries, finalPool, installedCards, patchClaimer(patches, finalPool, newTemplate, patchFlipped));

  return withPatchesPlaced({
    oldNodeId,
    newTemplate,
    customTemplates,
    mappings,
    patches,
    patchFlipped,
    installedCards,
    cardsLost: carriedOver.lost,
    factualChanges: computeFactualChanges(oldDevice, newTemplate),
    newPortPool: finalPool,
  });
}

/** User manually picks a different new port (or null = drop) for a given old handle.
 *  Returns a new plan with conflicts/match-source recomputed for that row. */
export function applyManualMapping(
  plan: SwapPlan,
  oldHandle: string,
  oldEndpoint: "source" | "target",
  newPortId: string | null,
): SwapPlan {
  const newMappings = plan.mappings.map((m) => {
    if (m.oldHandle !== oldHandle || m.oldEndpoint !== oldEndpoint) return m;
    if (newPortId === null) {
      return { ...m, newPortRef: null, newPortPreview: null, conflict: null, matchSource: "manual" as MatchSource };
    }
    const newPort = plan.newPortPool.find((p) => p.id === newPortId);
    if (!newPort) return m;
    const conflict = computeConflict(
      { oldPort: m.oldPort, oldHandle: m.oldHandle, oldHandleSuffix: m.oldHandleSuffix, oldEndpoint: m.oldEndpoint, edges: m.edges },
      newPort,
    );
    return {
      ...m,
      newPortRef: refForPort(newPort),
      newPortPreview: newPort,
      conflict,
      matchSource: "manual" as MatchSource,
    };
  });
  return withPatchesPlaced({ ...plan, mappings: newMappings });
}

/** Enable/disable a card in an installed slot. Re-runs the rest of the plan accordingly. */
export function toggleAutoInstalledCard(plan: SwapPlan, slotId: string, enabled: boolean): SwapPlan {
  const installedCards = plan.installedCards.map((c) =>
    c.slotId === slotId ? { ...c, enabled } : c,
  );
  const pool = assemblePool(plan.newTemplate, installedCards, plan.customTemplates);

  // Rebuild mappings, preserving manual overrides where the user-selected port still exists.
  // Strategy: re-do the auto matching, then re-apply any matchSource==="manual" rows.
  const fakeEntries: HandleEntry[] = plan.mappings.map((m) => ({
    oldPort: m.oldPort,
    oldHandle: m.oldHandle,
    oldHandleSuffix: m.oldHandleSuffix,
    oldEndpoint: m.oldEndpoint,
    edges: m.edges,
  }));
  let newMappings = finalizeMappings(fakeEntries, pool, installedCards,
    patchClaimer(plan.patches, pool, plan.newTemplate, plan.patchFlipped));
  // Replay manual overrides
  for (const original of plan.mappings) {
    if (original.matchSource !== "manual") continue;
    const idx = newMappings.findIndex(
      (m) => m.oldHandle === original.oldHandle && m.oldEndpoint === original.oldEndpoint,
    );
    if (idx < 0) continue;
    if (original.newPortRef === null) {
      newMappings = newMappings.map((m, i) =>
        i === idx ? { ...m, newPortRef: null, newPortPreview: null, conflict: null, matchSource: "manual" } : m,
      );
      continue;
    }
    const stillExists = pool.find(
      (p) => refForPort(p).kind === original.newPortRef!.kind &&
        JSON.stringify(refForPort(p)) === JSON.stringify(original.newPortRef),
    );
    if (stillExists) {
      newMappings = newMappings.map((m, i) =>
        i === idx ? { ...m, newPortRef: original.newPortRef, newPortPreview: stillExists, conflict: original.conflict, matchSource: "manual" } : m,
      );
    }
  }
  return withPatchesPlaced({ ...plan, installedCards, newPortPool: pool, mappings: newMappings });
}

/** Convenience: how many edges will be remapped vs. dropped. */
export function summarizePlan(plan: SwapPlan): { remapped: number; dropped: number } {
  let remapped = 0;
  let dropped = 0;
  for (const m of plan.mappings) {
    if (m.newPortRef === null) dropped += m.edges.length;
    else remapped += m.edges.length;
  }
  return { remapped, dropped };
}

/** How many patches through the panel move to the new one vs. are lost. One on a connection
 *  that is itself dropped is neither: that connection is already counted as dropped. */
export function summarizePatches(plan: SwapPlan): { kept: number; lost: number } {
  let kept = 0;
  let lost = 0;
  const dropped = plan.mappings.flatMap((m) => (m.newPortRef ? [] : m.edges));
  const ids = new Set(dropped.map((e) => e.id));
  const links = new Set(dropped.flatMap((e) => e.data?.linkedConnectionId ?? []));
  for (const p of plan.patches) {
    const staying = p.edges.filter((e) => !ids.has(e.id) && !links.has(e.data?.linkedConnectionId ?? "")).length;
    if (p.newPortRef) kept += staying;
    else lost += staying;
  }
  return { kept, lost };
}
