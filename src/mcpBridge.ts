/**
 * In-app side of the EasySchematic MCP bridge (Beta).
 *
 * A small WebSocket *client* that connects to the standalone MCP server
 * (`mcp-server/`) running on localhost. It receives tool commands from Claude
 * and executes each by calling the EXISTING store actions — so undo, autosave,
 * validation and auto-routing all keep working unchanged. It never opens a
 * listening socket and only connects when the user turns on the Beta setting and
 * supplies the pairing token.
 *
 * Security: the connection is gated by a pairing token, proven in a mutual
 * challenge-response (#448) — the token itself never crosses the socket, and the
 * server must prove it holds the token before the tab proves anything or runs any
 * command. The server additionally checks the request Origin.
 */
import { useEffect } from "react";
import { type Connection, type ReactFlowInstance } from "@xyflow/react";
import { captureBounds, captureFlowRegion, EXPORT_PADDING, type FlowRect } from "./exportUtils";
import { abortable, runExclusiveCapture } from "./captureGuards";
import { connectionPatchTargets, sourceLegByLink } from "./connectionMenu";
import { activeCanvasElement, activeViewportElement, useActiveFlow } from "./paneStore";
import { existingPage } from "./roomViews";
import { findBestEnclosingRoom, getAbsolutePosition, nodeCenterFromAbsolute, useSchematicStore, type HoldInRoom } from "./store";
import { CABLE_ID_DIGITS_MAX, CABLE_ID_DIGITS_MIN, normalizeCableIdPrefix } from "./cableIdFormat";
import { isKnownSignal } from "./typeRegistry";
import { estimateDeviceHeight, getPortAbsolutePositions } from "./snapUtils";
import { estimateDeviceWidth } from "./deviceWidth";
import { findPortByHandle } from "./portHandles";
import { getBundledTemplates, getTemplateById, getCardsByFamily, fetchTemplates } from "./templateApi";
import { inferRackForm, inferRackHeightU } from "./rackUtils";
import { exclusiveConflictMessage, newExclusiveConflicts } from "./exclusivePorts";
import { authProof, hasWebCrypto, newNonce, proofMatches, refusalText, WEAK_TOKEN_TEXT } from "./mcp/handshake";
import {
  DEFAULT_BRIDGE_PORT,
  PROTOCOL_VERSION,
  HANDSHAKE_TIMEOUT_MS,
  TAB_AUTH_LABEL,
  authTranscript,
  MAX_BATCH_ITEMS,
  type CommandType,
  type CommandMessage,
  type HelloAck,
  type AddDeviceParams,
  type AddDevicesParams,
  type SetDevicePropertyParams,
  type ConnectDevicesParams,
  type ConnectDevicesBatchParams,
  type GetDeviceParams,
  type SearchTemplatesParams,
  type DeleteDeviceParams,
  type MoveDeviceParams,
  type DeleteConnectionParams,
  type CreateRoomParams,
  type PlaceDeviceInRoomParams,
  type AddNoteParams,
  type ListSlotCardsParams,
  type InstallCardParams,
  type RemoveCardParams,
  type CreateRackParams,
  type PlaceDeviceInRackParams,
  type RemoveDeviceFromRackParams,
  type UpdateNoteParams,
  type DeleteNoteParams,
  type InstallCardBatchParams,
  type PlaceDeviceInRackBatchParams,
  type SetConnectionPropertiesParams,
  type StubConnectionsParams,
  type CaptureScreenshotParams,
  type CaptureScreenshotResult,
  SCREENSHOT_DEFAULT_MAX_SIZE,
  SCREENSHOT_MIN_SIZE,
  SCREENSHOT_MAX_SIZE,
  SCREENSHOT_TIMEOUT_MS,
  type ConnectionPropertyUpdate,
  CONNECTION_STRING_PROPS,
  CONNECTION_BOOL_PROPS,
  type SetCableIdFormatParams,
  type MoveRoomParams,
  type ResizeRoomParams,
  type DeleteRoomParams,
  type RenameRoomParams,
  type SetRoomLockParams,
  type PortFace,
} from "./mcp/protocol";
import { GRID_SIZE } from "./gridConstants";
import {
  classifyDeviceProperties,
  resolveHandleFromCandidates,
  validatePosition,
  validateRoomSize,
  planConnectionRemoval,
  runBatch,
  noteTextToHtml,
  noteHtmlToText,
  validateCardForSlot,
  validateUPosition,
  validateRackFace,
  validateRackSpec,
  type BatchItemResult,
} from "./mcp/validation";
import type {
  ConnectionData,
  ConnectionEdge,
  DeviceData,
  DeviceTemplate,
  InstalledSlot,
  Port,
  RackData,
  RackDevicePlacement,
  RackElevationPage,
  SchematicNode,
} from "./types";

export type BridgeStatus = "off" | "connecting" | "connected" | "error";

/** Raised inside a command handler to return ok:false with a readable message. */
class CommandError extends Error {}

function st() {
  return useSchematicStore.getState();
}

function setStatus(status: BridgeStatus, detail?: string) {
  useSchematicStore.setState({ mcpBridgeStatus: status, mcpBridgeStatusDetail: detail });
}

function deviceNodes(): SchematicNode[] {
  return st().nodes.filter((n) => n.type === "device");
}

function requireDevice(nodeId: string): SchematicNode {
  const node = st().nodes.find((n) => n.id === nodeId);
  if (!node) throw new CommandError(`No device found with id "${nodeId}".`);
  if (node.type !== "device") throw new CommandError(`Node "${nodeId}" is not a device.`);
  return node;
}

function portSummary(p: Port) {
  return {
    id: p.id,
    label: p.label,
    direction: p.direction,
    signalType: p.signalType,
    ...(p.exclusiveGroup ? { exclusiveGroup: p.exclusiveGroup } : {}),
  };
}

/** Compact view of a room (container) node for get_schematic. `parentId`/`position`
 *  follow the same frame convention as devices — position is room-relative when the room
 *  is nested inside another room. Size follows the same `measured ?? width ?? style ??
 *  default` chain the rest of the app uses (snapUtils.nodeRect), so a room whose live
 *  measured size differs from its style isn't misreported; defaults mirror addRoom (400x300). */
function roomSummary(n: SchematicNode) {
  return {
    roomId: n.id,
    label: (n.data as { label?: string }).label,
    position: n.position,
    parentId: n.parentId,
    ...roomSize(n),
    ...((n.data as { locked?: boolean }).locked ? { locked: true } : {}),
  };
}

function roomSize(n: SchematicNode): { width: number; height: number } {
  const style = (n.style ?? {}) as { width?: number; height?: number };
  return {
    width: n.measured?.width ?? (n.width as number | undefined) ?? style.width ?? 400,
    height: n.measured?.height ?? (n.height as number | undefined) ?? style.height ?? 300,
  };
}

/** Compact view of a note (sticky-note) node for get_schematic. `text` is a best-effort
 *  plain-text rendering of the note's stored HTML (see noteHtmlToText). `parentId` is
 *  reported because a note can be reparented into a room, making `position` room-relative. */
function noteSummary(n: SchematicNode) {
  return {
    noteId: n.id,
    text: noteHtmlToText((n.data as { html?: string }).html ?? ""),
    position: n.position,
    parentId: n.parentId,
  };
}

/** Find a note node by id, or throw a readable CommandError (mirrors requireDevice). */
function requireNote(noteId: string): SchematicNode {
  const node = st().nodes.find((n) => n.id === noteId);
  if (!node) throw new CommandError(`No note found with id "${noteId}".`);
  if (node.type !== "note") throw new CommandError(`Node "${noteId}" is not a note.`);
  return node;
}

/** Find a room (container) node by id, or throw a readable CommandError (mirrors
 *  requireDevice/requireNote). Used by the Ship-10 room edit tools. */
function requireRoom(roomId: string): SchematicNode {
  const node = st().nodes.find((n) => n.id === roomId);
  if (!node) throw new CommandError(`No room found with id "${roomId}".`);
  if (node.type !== "room") throw new CommandError(`Node "${roomId}" is not a room.`);
  return node;
}

/** Absolute-canvas offset of a (possibly nested) room's origin: the sum of its parent
 *  rooms' positions. Top-level rooms report {0,0}. Room positions are parent-relative,
 *  but the grid the rest of the app aligns to (routing, reload snap) is absolute, so
 *  move_room snaps in absolute space via this offset. */
function roomOriginOffset(room: SchematicNode): { x: number; y: number } {
  return room.parentId ? getAbsolutePosition(room.parentId, nodesById()) : { x: 0, y: 0 };
}

/** Compact view of a device's modular slot, for get_device. `filled` is the quick
 *  flag; cardTemplateId/cardLabel describe the installed card (absent when empty). */
function slotSummary(s: InstalledSlot) {
  return {
    slotId: s.slotId,
    label: s.label,
    slotFamily: s.slotFamily,
    parentSlotId: s.parentSlotId,
    filled: Boolean(s.cardTemplateId),
    cardTemplateId: s.cardTemplateId,
    cardLabel: s.cardLabel,
  };
}

/** Find an installed slot on a device, or throw a readable CommandError. Used by the
 *  slot tools so they fully pre-validate before touching the structural swapCard
 *  action (which pushes an undo entry before its own guards). */
function requireSlot(device: SchematicNode, slotId: string): InstalledSlot {
  const slot = ((device.data as DeviceData).slots ?? []).find((s) => s.slotId === slotId);
  if (!slot) {
    throw new CommandError(`No slot found with id "${slotId}" on device "${device.id}".`);
  }
  return slot;
}

/** All rack-elevation pages in the schematic (racks live on their own page type,
 *  separate from the main device graph). */
function rackPages(): RackElevationPage[] {
  return st().pages.filter((p): p is RackElevationPage => p.type === "rack-elevation");
}

/** Compact view of a rack device placement, resolving the device's current label and
 *  inferred U height from its node. deviceLabel/heightU are null when the placement
 *  points at a node that no longer exists. */
function rackPlacementSummary(pl: RackDevicePlacement) {
  const data = st().nodes.find((n) => n.id === pl.deviceNodeId)?.data as DeviceData | undefined;
  return {
    placementId: pl.id,
    deviceNodeId: pl.deviceNodeId,
    deviceLabel: data?.label ?? null,
    uPosition: pl.uPosition,
    face: pl.face,
    halfRackSide: pl.halfRackSide,
    mountedOnShelfId: pl.mountedOnShelfId,
    heightU: data ? inferRackHeightU(data) : null,
  };
}

/** Resolve the rack-elevation page + rack for a rackId, failing on zero or multiple
 *  matches rather than guessing. Rack ids are intended to be unique; a duplicate means
 *  the file is already inconsistent, and silently mutating the first match would risk
 *  touching the wrong rack. */
function requireRack(rackId: string): { page: RackElevationPage; rack: RackData } {
  const matches: { page: RackElevationPage; rack: RackData }[] = [];
  for (const page of rackPages()) {
    for (const rack of page.racks) {
      if (rack.id === rackId) matches.push({ page, rack });
    }
  }
  if (matches.length === 0) throw new CommandError(`No rack found with id "${rackId}". Call list_racks first.`);
  if (matches.length > 1) throw new CommandError(`Rack id "${rackId}" is ambiguous (matches ${matches.length} racks).`);
  return matches[0];
}

/** Resolve the rack-elevation page + placement for a placementId, failing on zero or
 *  multiple matches (same reasoning as requireRack). */
function requirePlacement(placementId: string): { page: RackElevationPage; placement: RackDevicePlacement } {
  const matches: { page: RackElevationPage; placement: RackDevicePlacement }[] = [];
  for (const page of rackPages()) {
    for (const placement of page.placements) {
      if (placement.id === placementId) matches.push({ page, placement });
    }
  }
  if (matches.length === 0) throw new CommandError(`No rack placement found with id "${placementId}". Call list_racks first.`);
  if (matches.length > 1) throw new CommandError(`Placement id "${placementId}" is ambiguous (matches ${matches.length}).`);
  return matches[0];
}

/** The full discoverable set: the live community library (which already has the
 *  bundled fallback merged as a floor) plus this schematic's custom templates,
 *  de-duped by key. fetchTemplates() is internally cached, so repeated calls are
 *  cheap; on a network failure it falls back to the bundled subset. */
async function allTemplates(): Promise<DeviceTemplate[]> {
  let library: DeviceTemplate[];
  try {
    library = await fetchTemplates();
  } catch {
    library = getBundledTemplates();
  }
  const merged = new Map<string, DeviceTemplate>();
  for (const t of [...library, ...st().customTemplates]) {
    merged.set(t.id ?? t.deviceType, t);
  }
  return [...merged.values()];
}

function resolveTemplate(templateId: string, list: DeviceTemplate[]): DeviceTemplate | undefined {
  return (
    getTemplateById(templateId, st().customTemplates) ??
    list.find((t) => (t.id ?? t.deviceType) === templateId) ??
    list.find((t) => t.deviceType === templateId)
  );
}

/** Resolve a (portId, face) to the React Flow handle id the UI would use, by
 *  asking the same geometry helper that lays out the node's handles. */
function resolveHandle(node: SchematicNode, portId: string, face: PortFace | undefined): string {
  const nodeMap = new Map(st().nodes.map((n) => [n.id, n] as const));
  const candidates = getPortAbsolutePositions(node, nodeMap)
    .filter((h) => h.portId === portId)
    .map((h) => h.handleId);
  const res = resolveHandleFromCandidates(candidates, portId, face);
  if (!res.ok) throw new CommandError(res.error);
  return res.handleId;
}

// ---------------------------------------------------------------------------
// Locked rooms (#488). For the assistant a locked room is "settled, hands off": it may not
// change the room, anything in it at any depth, or a connection that reaches into it. The
// user can lift that in Preferences → AI (Beta). Every check goes through lockOn, the only
// place that reads the preference. Rack elevations are separate drawings, so racking a
// device from a locked room is fine.
// ---------------------------------------------------------------------------

const UNLOCK_HINT = "Ask the user to unlock it (right-click → Unlock Room), or to turn on "
  + '"Let the assistant change locked rooms" in Preferences → AI (Beta).';

const nodesById = () => new Map(st().nodes.map((n) => [n.id, n] as const));

/** The locked room that `id` is, or sits in at any depth. */
function lockOn(id: string | undefined, byId = nodesById()): SchematicNode | undefined {
  if (st().mcpEditLockedRooms) return undefined;
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const node = byId.get(id);
    if (node?.type === "room" && (node.data as { locked?: boolean }).locked) return node;
    id = node?.parentId;
  }
  return undefined;
}

/** The locked room `node` would belong to with its top-left at `position` (absolute). A device
 *  dropped there joins the room the next time the editor works out what is inside what. */
function lockAt(node: SchematicNode, position: { x: number; y: number }, byId = nodesById()): SchematicNode | undefined {
  const measured = node.measured?.width && node.measured?.height ? node.measured
    : node.type === "device"
      ? { width: estimateDeviceWidth(node.data as DeviceData), height: estimateDeviceHeight(node) }
      : { width: 200, height: 100 }; // addNote's size
  const center = nodeCenterFromAbsolute({ ...node, measured } as SchematicNode, position);
  return lockOn(findBestEnclosingRoom(node.id, false, center.x, center.y, st().nodes, byId)?.id, byId);
}

/** The locked room a device or note is in: by its parent, or by where it sits if it has none.
 *  Connecting two devices can put an adapter between them, wherever that is; it belongs to
 *  the connection, so lying over a locked room doesn't make it part of the room. */
function lockAround(node: SchematicNode, byId = nodesById()): SchematicNode | undefined {
  if (node.parentId) return lockOn(node.parentId, byId);
  return (node.data as DeviceData).deviceType === "adapter" ? undefined : lockAt(node, node.position, byId);
}

/** Room membership is worked out again for every device when any room changes; a locked room
 *  keeps exactly what it has. */
const holdLockedRooms: HoldInRoom = (node, toRoomId) => Boolean(lockOn(node.parentId) ?? lockOn(toRoomId));

/** Connections a deletion takes away or changes: ones on the deleted devices, and ones
 *  patched through them. */
function connectionsLosing(gone: ReadonlySet<string>): ConnectionEdge[] {
  return st().edges.filter((e) =>
    gone.has(e.source) || gone.has(e.target) || e.data?.patchHops?.some((h) => gone.has(h.panelNodeId)));
}

/** The locked room a connection reaches into, if any. Follows the whole run: both legs of a
 *  stubbed connection, and on through hidden adapters, which are deleted along with it. */
function lockOnConnection(edge: ConnectionEdge, byId = nodesById()): SchematicNode | undefined {
  const { edges, hiddenAdapterNodeIds } = st();
  const run = new Set([edge]);
  for (const leg of run) { // grows while iterating
    const link = leg.data?.linkedConnectionId;
    if (link) for (const e of edges) if (e.data?.linkedConnectionId === link) run.add(e);
    for (const end of [leg.source, leg.target]) {
      const node = byId.get(end);
      const room = node?.type === "device" ? lockAround(node, byId) : lockOn(end, byId);
      if (room) return room;
      if (hiddenAdapterNodeIds.has(end)) {
        for (const e of edges) if (e.source === end || e.target === end) run.add(e);
      }
    }
  }
  return undefined;
}

function isInside(id: string, roomId: string, byId = nodesById()): boolean {
  const seen = new Set<string>();
  for (let cur: string | undefined = id; cur && !seen.has(cur); cur = byId.get(cur)?.parentId) {
    if (cur === roomId) return true;
    seen.add(cur);
  }
  return false;
}

/** A locked room under `rect` (absolute), other than ones around or inside `roomId`: the
 *  devices they share would change rooms. */
function lockUnder(rect: { x: number; y: number; width: number; height: number }, roomId?: string): SchematicNode | undefined {
  const byId = nodesById();
  const holds = (outer: string, inner: string) => isInside(inner, outer, byId);
  return st().nodes.find((n) => {
    if (n.type !== "room" || !lockOn(n.id, byId)) return false;
    if (roomId && (holds(roomId, n.id) || holds(n.id, roomId))) return false;
    const at = getAbsolutePosition(n.id, byId);
    const size = roomSize(n);
    return rect.x < at.x + size.width && at.x < rect.x + rect.width
      && rect.y < at.y + size.height && at.y < rect.y + rect.height;
  });
}

/** Throw if `room` (from one of the finders above) is a locked room. `subject` says how the
 *  request touches it, e.g. `Device "x" is in`. */
function refuseLocked(room: SchematicNode | undefined, subject: string) {
  if (room) throw new CommandError(`${subject} room "${room.id}", which is locked. ${UNLOCK_HINT}`);
}

/** requireDevice for tools that change the device. */
function requireUnlockedDevice(nodeId: string): SchematicNode {
  const node = requireDevice(nodeId);
  refuseLocked(lockAround(node), `Device "${nodeId}" is in`);
  return node;
}

/** requireNote for tools that change the note. */
function requireUnlockedNote(noteId: string): SchematicNode {
  const node = requireNote(noteId);
  refuseLocked(lockAround(node), `Note "${noteId}" is in`);
  return node;
}

function refuseLockedRoom(roomId: string) {
  const room = lockOn(roomId);
  if (room?.id === roomId) throw new CommandError(`Room "${roomId}" is locked. ${UNLOCK_HINT}`);
  refuseLocked(room, `Room "${roomId}" is inside`);
}

function refuseLockedConnection(edge: ConnectionEdge) {
  refuseLocked(lockOnConnection(edge), `Connection "${edge.id}" has an end in`);
}

/** Refuse a deletion that would take a connection reaching into a locked room with it. */
function refuseLosingLockedConnections(edges: ConnectionEdge[], what: string) {
  const byId = nodesById();
  for (const edge of edges) {
    refuseLocked(lockOnConnection(edge, byId), `${what} would remove or change connection "${edge.id}", which has an end in`);
  }
}

// ---------------------------------------------------------------------------
// Shared cores — one device / one connection. Used by both the singular tools and
// the batch tools (add_devices / connect_devices_batch), so the two stay identical.
// Each throws CommandError on failure.
// ---------------------------------------------------------------------------
function addDeviceCore(spec: AddDeviceParams, templates: DeviceTemplate[]) {
  const { templateId, label, x, y } = spec;
  if (!templateId) throw new CommandError("templateId is required.");
  const tpl = resolveTemplate(templateId, templates);
  if (!tpl) throw new CommandError(`No template found for "${templateId}". Use search_templates first.`);
  const position = { x: x ?? 0, y: y ?? 0 };
  // Any overlap counts: the template only gives a rough size for the device it becomes.
  const size = {
    width: estimateDeviceWidth(tpl as unknown as DeviceData),
    height: estimateDeviceHeight({ data: tpl } as unknown as SchematicNode),
  };
  refuseLocked(lockUnder({ ...position, ...size }), `A device at (${position.x}, ${position.y}) would overlap`);
  const before = new Set(st().nodes.map((n) => n.id));
  st().addDevice(tpl, position);
  const added = st().nodes.find((n) => !before.has(n.id));
  if (!added) throw new CommandError("Device was not added (no new node appeared).");
  const renamed = Boolean(label && label !== tpl.label);
  if (renamed) st().updateDeviceLabel(added.id, label!);
  // Report the final label — `added` was captured before the rename, so read the
  // applied custom label rather than the stale template label.
  return { nodeId: added.id, label: renamed ? label! : (added.data as DeviceData).label, position };
}

function connectDevicesCore(p: ConnectDevicesParams) {
  const sourceNode = requireDevice(p.sourceNodeId);
  const targetNode = requireDevice(p.targetNodeId);
  for (const n of [sourceNode, targetNode]) refuseLocked(lockAround(n), `Device "${n.id}" is in`);
  const sourceHandle = resolveHandle(sourceNode, p.sourcePortId, p.sourceFace);
  const targetHandle = resolveHandle(targetNode, p.targetPortId, p.targetFace);
  const connection: Connection = {
    source: p.sourceNodeId,
    sourceHandle,
    target: p.targetNodeId,
    targetHandle,
  };
  if (!st().isValidConnection(connection)) {
    const why = st().explainConnectionRefusal(connection)?.message;
    throw new CommandError(
      why
        ? `That connection is not valid: ${why}`
        : `That connection is not valid (incompatible direction/signal, duplicate, or self-connection).`,
    );
  }
  const edgesBefore = st().edges;
  const before = new Set(edgesBefore.map((e) => e.id));
  st().onConnect(connection);
  const edge = st().edges.find((e) => !before.has(e.id));
  if (!edge) {
    // isValidConnection passed, but onConnect can still bail into the
    // incompatible-connection flow (connector/signal needs an adapter, or there
    // are zero/multiple adapter matches), leaving a pending UI prompt and no
    // edge. Clear that pending state and report honestly rather than claiming
    // a connection that never happened.
    useSchematicStore.setState({ pendingIncompatibleConnection: null });
    throw new CommandError(
      "Connection was not created — these ports are incompatible and need an adapter device between them.",
    );
  }
  // Exclusive port groups (#414) never block a connection; surface the conflict instead.
  const warnings = newExclusiveConflicts(st().nodes, edgesBefore, st().edges).map((c) =>
    exclusiveConflictMessage(c.deviceLabel, c.conflict),
  );
  return { connected: true, edgeId: edge.id, sourceHandle, targetHandle, ...(warnings.length ? { warnings } : {}) };
}

/** Install one expansion card into an empty slot. Shared by install_card and
 *  install_card_batch so the two behave identically. Fully pre-validates (device/slot
 *  exist, slot empty, card resolves the way swapCard will, family matches) before the
 *  structural swapCard, then re-reads to confirm. Throws CommandError on any failure. */
function installCardCore(p: InstallCardParams) {
  const { deviceId, slotId, cardTemplateId } = p;
  const device = requireUnlockedDevice(deviceId);
  const slot = requireSlot(device, slotId);
  // Refuse to overwrite a filled slot: swapCard would replace the card and drop its
  // ports + connected connections. Make the AI remove_card first so that loss is
  // explicit, never silent.
  if (slot.cardTemplateId) {
    throw new CommandError(
      `Slot "${slotId}" already holds a card ("${slot.cardLabel ?? slot.cardTemplateId}"). ` +
        `Remove it first with remove_card, then install.`,
    );
  }
  if (!cardTemplateId) throw new CommandError("cardTemplateId is required.");
  // Resolve exactly the way swapCard will (getTemplateById over the current library
  // view + custom templates), so a card we accept is one swapCard can actually find.
  const card = getTemplateById(cardTemplateId, st().customTemplates);
  if (!card) {
    throw new CommandError(
      `No card template found for "${cardTemplateId}". Call list_slot_cards (or ` +
        `search_templates to load the full library) first.`,
    );
  }
  const compat = validateCardForSlot(slot.slotFamily, card.slotFamily);
  if (!compat.ok) throw new CommandError(compat.error);
  if (!card.id) throw new CommandError(`Card template "${cardTemplateId}" has no id and cannot be installed.`);
  st().swapCard(deviceId, slotId, card.id);
  // Confirm by re-reading the slot (swapCard returns void); guards against any
  // residual resolution mismatch rather than reporting a blind success. NOTE: this is
  // the one throw that fires AFTER swapCard (which pushes undo before mutating), so it is
  // the single exception to install_card_batch's "a failed item changes nothing" contract
  // — but it is a defensive guard against a swapCard regression, not a reachable path
  // given the pre-validation above (slot empty, card resolves, family matches). All the
  // ordinary install_card failures throw before swapCard, so a failed batch item normally
  // leaves no mutation and no undo step.
  const after = requireSlot(requireDevice(deviceId), slotId);
  if (after.cardTemplateId !== card.id) {
    throw new CommandError(`Card "${card.id}" could not be installed into slot "${slotId}".`);
  }
  return {
    deviceId,
    slotId,
    cardTemplateId: card.id,
    cardLabel: after.cardLabel,
    portIds: after.portIds,
  };
}

/** Mount one device into a rack at a U position. Shared by place_device_in_rack and
 *  place_device_in_rack_batch. Pre-checks isRackSlotAvailable (the store action does NOT)
 *  and the editor's one-rack / 2-post-rear / oversize / shelf-only rules before the
 *  structural addPlacementSmart. Throws CommandError on any failure. */
function placeDeviceInRackCore(p: PlaceDeviceInRackParams) {
  const { deviceId, rackId, uPosition, face } = p;
  const node = requireDevice(deviceId);
  const data = node.data as DeviceData;
  const { page, rack } = requireRack(rackId);
  const f = validateRackFace(face);
  if (!f.ok) throw new CommandError(f.error);
  const u = validateUPosition(uPosition);
  if (!u.ok) throw new CommandError(u.error);

  // 2-post frames have no rear face (mirrors the editor's isRackRearBlocked).
  if (f.face === "rear" && rack.rackType === "open-2post") {
    throw new CommandError(`Rack "${rackId}" is a 2-post frame, which has no rear face — use face "front".`);
  }

  // A device is placed in at most one rack at a time: the editor hides "Place in Rack"
  // once a device is placed and excludes already-placed devices from auto-fill, but the
  // store does not enforce singularity. Reject a duplicate placement explicitly.
  for (const rp of rackPages()) {
    const existing = rp.placements.find((pl) => pl.deviceNodeId === deviceId);
    if (existing) {
      throw new CommandError(
        `Device "${deviceId}" is already placed in a rack (placement "${existing.id}"). ` +
          `Remove it first with remove_device_from_rack.`,
      );
    }
  }

  const form = inferRackForm(data);
  if (form === "oversize") {
    throw new CommandError(`Device "${deviceId}" is too wide to mount in a 19" rack (oversize).`);
  }
  if (form === "shelf-only") {
    // Shelf-only gear (too small for a direct rack-mount panel) needs a shelf to sit on.
    // addPlacementSmart auto-creates a 1U shelf + the mounted placement atomically; we stamp
    // that shelf with provenance (markShelfCreatedByBridge) so remove_device_from_rack can
    // clean it up later WITHOUT risking a user-built or user-adopted shelf. addPlacementSmart
    // does no occupancy check, so pre-check the 1U the new shelf would claim.
    if (!st().isRackSlotAvailable(page.id, rackId, u.u, 1, f.face)) {
      throw new CommandError(`U${u.u} on the ${f.face} of rack "${rackId}" is occupied — no room for a shelf.`);
    }
    const res = st().addPlacementSmart(page.id, rackId, deviceId, u.u, f.face, undefined, /* createdByBridge */ true);
    if (!res.ok) {
      throw new CommandError(`Could not place device "${deviceId}" in rack "${rackId}" (${res.reason}).`);
    }
    return {
      placementId: res.placementId,
      shelfId: res.shelfId,
      rackId,
      deviceId,
      uPosition: u.u,
      face: f.face,
      form,
      // The device's physical height in U (consistent with list_racks). The auto-created shelf
      // itself claims a single U regardless of how tall the device standing on it is.
      heightU: inferRackHeightU(data),
    };
  }
  const heightU = inferRackHeightU(data);

  // addPlacementSmart does NOT check occupancy — it appends the placement unconditionally
  // (only its oversize/no-page/no-device early returns bail). So the bridge MUST pre-check
  // isRackSlotAvailable here, or two devices could be stacked into the same U range.
  let preferredHalfRackSide: "left" | "right" | undefined;
  if (form === "half") {
    // Pick the exact side that is free per the authoritative occupancy check, then pass
    // it to addPlacementSmart — its internal side heuristic is weaker (ignores multi-U
    // overlap, full-width blockers and accessories), so "either side free" alone is not
    // safe. isRackSlotAvailable(side)=true guarantees its sideTaken(side)=false, so the
    // side we pass is honored.
    const leftFree = st().isRackSlotAvailable(page.id, rackId, u.u, heightU, f.face, "left");
    const rightFree = st().isRackSlotAvailable(page.id, rackId, u.u, heightU, f.face, "right");
    preferredHalfRackSide = leftFree ? "left" : rightFree ? "right" : undefined;
    if (!preferredHalfRackSide) {
      throw new CommandError(`No free half-rack space at U${u.u} on the ${f.face} of rack "${rackId}".`);
    }
  } else {
    // full / unknown — full-width direct placement spanning heightU.
    if (!st().isRackSlotAvailable(page.id, rackId, u.u, heightU, f.face)) {
      throw new CommandError(`U${u.u}–${u.u + heightU - 1} on the ${f.face} of rack "${rackId}" is occupied or out of bounds.`);
    }
  }

  const res = st().addPlacementSmart(page.id, rackId, deviceId, u.u, f.face, preferredHalfRackSide);
  if (!res.ok) {
    throw new CommandError(`Could not place device "${deviceId}" in rack "${rackId}" (${res.reason}).`);
  }
  return {
    placementId: res.placementId,
    rackId,
    deviceId,
    uPosition: u.u,
    face: f.face,
    form,
    heightU,
    halfRackSide: preferredHalfRackSide,
  };
}

// ---------------------------------------------------------------------------
// capture_screenshot support
// ---------------------------------------------------------------------------

/** The React Flow instance of the pane the user is in, registered by useMcpBridge. Needed for node bounds and screen→flow mapping. */
let flowInstance: ReactFlowInstance | null = null;
export function setFlowInstance(rf: ReactFlowInstance | null) {
  flowInstance = rf;
}

/** A capture may switch the page the user sees, so two must never overlap: chain them. */
let captureChain: Promise<unknown> = Promise.resolve();

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** The canvas is mounted and everything on it is measured. Connections aren't drawn
 *  until the devices at their ends are. */
function canvasReady(rf: ReactFlowInstance): boolean {
  return !!activeViewportElement()
    && rf.getNodes().every((n) => n.hidden || rf.getInternalNode(n.id)?.internals.handleBounds !== undefined);
}

/** Run `fn` with the schematic page showing, then put the user back where they were,
 *  unless they have moved to another page themselves in the meantime. */
async function withSchematicPage<T>(rf: ReactFlowInstance, signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
  const { activePage: prev, patchAssignEdgeId, patchTracedEdgeId } = st();
  if (prev === "schematic") return fn();
  st().setActivePage("schematic");
  try {
    const deadline = Date.now() + 5000;
    while (!canvasReady(rf)) {
      if (Date.now() >= deadline) {
        throw new CommandError(
          "The schematic page didn't finish loading (browsers pause a tab that isn't visible). "
            + "Ask the user to bring the EasySchematic tab to the front, or to open its Schematic page, then try again.",
        );
      }
      await abortable(delay(50), signal);
    }
    await abortable(delay(100), signal);
    const result = await fn();
    if (st().activePage !== "schematic") {
      throw new CommandError("The user switched to another page during the screenshot. Try again.");
    }
    return result;
  } finally {
    const { activePage, pages, nodes } = st();
    if (activePage === "schematic" && existingPage(prev, pages, nodes) === prev) {
      st().setActivePage(prev);
      // Leaving the Patch Bay drops these; the user never left as far as they know.
      useSchematicStore.setState({ patchAssignEdgeId, patchTracedEdgeId });
    }
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the captured image."));
    reader.readAsDataURL(blob);
  });
}

async function captureScreenshot(params: CaptureScreenshotParams, signal: AbortSignal): Promise<CaptureScreenshotResult> {
  const scope = params.scope ?? "all";
  if (scope !== "all" && scope !== "view" && scope !== "nodes") {
    throw new CommandError(`scope must be "all", "view" or "nodes".`);
  }
  const maxSize = params.maxSize === undefined ? SCREENSHOT_DEFAULT_MAX_SIZE : Number(params.maxSize);
  if (!Number.isFinite(maxSize) || maxSize < SCREENSHOT_MIN_SIZE || maxSize > SCREENSHOT_MAX_SIZE) {
    throw new CommandError(`maxSize must be between ${SCREENSHOT_MIN_SIZE} and ${SCREENSHOT_MAX_SIZE}.`);
  }
  if (scope === "nodes") {
    const ids = params.nodeIds;
    if (!Array.isArray(ids) || ids.length === 0) throw new CommandError(`scope "nodes" needs a non-empty nodeIds list.`);
    if (ids.length > MAX_BATCH_ITEMS) throw new CommandError(`At most ${MAX_BATCH_ITEMS} nodeIds per capture.`);
    const missing = ids.filter((id) => !st().nodes.some((n) => n.id === id));
    if (missing.length) throw new CommandError(`No device, room or note found with id(s): ${missing.join(", ")}.`);
  }

  // The instance is provider-level, so it exists even while a rack page is showing.
  const rf = flowInstance;
  if (!rf) throw new CommandError("The schematic canvas isn't ready yet — try again in a moment.");

  // The whole job waits its turn, not just the capture: a PDF export moves and resizes the
  // canvas this measures.
  const job = () => withSchematicPage(rf, signal, async (): Promise<CaptureScreenshotResult> => {
    let region: FlowRect;
    let nodeCount: number;
    if (scope === "view") {
      const pane = activeCanvasElement();
      if (!pane) throw new CommandError("The schematic canvas is not visible.");
      const r = pane.getBoundingClientRect();
      const a = rf.screenToFlowPosition({ x: r.left, y: r.top }, { snapToGrid: false });
      const b = rf.screenToFlowPosition({ x: r.right, y: r.bottom }, { snapToGrid: false });
      region = { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
      nodeCount = rf.getIntersectingNodes(region, true).length;
    } else if (scope === "nodes") {
      // Devices can overhang their room's border: include every descendant so a
      // room zoom shows whole devices rather than cropping them at the room edge.
      const wanted = new Set(params.nodeIds as string[]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const n of st().nodes) {
          if (n.parentId && wanted.has(n.parentId) && !wanted.has(n.id)) {
            wanted.add(n.id);
            grew = true;
          }
        }
      }
      region = captureBounds(rf, rf.getNodes().filter((n) => wanted.has(n.id)));
      nodeCount = wanted.size;
    } else {
      const nodes = rf.getNodes();
      if (nodes.length === 0) throw new CommandError("The schematic is empty — nothing to capture.");
      region = captureBounds(rf, nodes);
      nodeCount = nodes.length;
    }
    if (!(region.width > 0 && region.height > 0)) {
      throw new CommandError("Nothing to capture: the selected region has no size.");
    }

    const longest = Math.max(region.width, region.height) + EXPORT_PADDING * 2;
    const pixelRatio = Math.min(2, maxSize / longest);
    const shot = await abortable(captureFlowRegion(region, {
      pixelRatio, format: "png", backgroundColor: "#ffffff", worksHidden: true, signal,
    }), signal);
    if (!shot.blob) {
      throw new CommandError("The browser couldn't render the schematic at this size — try a smaller maxSize or scope \"nodes\".");
    }
    const data = await blobToBase64(shot.blob);
    const width = Math.round(shot.width * shot.pixelRatio);
    const height = Math.round(shot.height * shot.pixelRatio);
    const round = (v: number) => Math.round(v);
    return {
      image: { mimeType: "image/png", data },
      width,
      height,
      scope,
      region: { x: round(region.x), y: round(region.y), width: round(region.width), height: round(region.height) },
      nodeCount,
      ...(shot.pixelRatio < 0.6
        ? { hint: "Scaled down a lot, so small text may be unreadable. Zoom in with scope \"nodes\" (e.g. a room id or a few device ids) or raise maxSize." }
        : {}),
    };
  });
  return abortable(runExclusiveCapture(async () => {
    signal.throwIfAborted();
    return job();
  }), signal);
}

// ---------------------------------------------------------------------------
// Command handlers — each returns a JSON-serializable result or throws CommandError.
// ---------------------------------------------------------------------------
export const handlers: Record<CommandType, (params: Record<string, unknown>) => unknown | Promise<unknown>> = {
  get_schematic: () => {
    const devices = deviceNodes().map((n) => {
      const d = n.data as DeviceData;
      return {
        nodeId: n.id,
        label: d.label,
        deviceType: d.deviceType,
        manufacturer: d.manufacturer,
        position: n.position,
        parentId: n.parentId,
        slotCount: (d.slots ?? []).length,
        ports: (d.ports ?? []).map(portSummary),
      };
    });
    // Both legs of a stubbed connection report the source leg's cable ID: a copy stored
    // on the target leg can be out of date.
    const sourceLegs = sourceLegByLink(st().nodes, st().edges);
    const cableIdOf = (e: ConnectionEdge) => {
      const owner = sourceLegs.get(e.data?.linkedConnectionId ?? "") ?? e;
      return owner.data?.cableId || st().cableIdMap[owner.id];
    };
    const connections = st().edges.map((e) => ({
      id: e.id,
      source: e.source,
      sourceHandle: e.sourceHandle,
      target: e.target,
      targetHandle: e.targetHandle,
      ...(cableIdOf(e) ? { cableId: cableIdOf(e) } : {}),
      ...(e.data?.label ? { label: e.data.label } : {}),
      ...(e.data?.linkedConnectionId ? { stubbed: true, linkedConnectionId: e.data.linkedConnectionId } : {}),
    }));
    const rooms = st().nodes.filter((n) => n.type === "room").map(roomSummary);
    const notes = st().nodes.filter((n) => n.type === "note").map(noteSummary);
    return {
      schematicName: st().schematicName,
      deviceCount: devices.length,
      connectionCount: connections.length,
      roomCount: rooms.length,
      noteCount: notes.length,
      canEditLockedRooms: st().mcpEditLockedRooms,
      devices,
      connections,
      rooms,
      notes,
    };
  },

  list_devices: () =>
    deviceNodes().map((n) => {
      const d = n.data as DeviceData;
      return {
        nodeId: n.id,
        label: d.label,
        deviceType: d.deviceType,
        manufacturer: d.manufacturer,
        modelNumber: d.modelNumber,
        position: n.position,
        parentId: n.parentId,
      };
    }),

  get_device: (params) => {
    const { nodeId } = params as unknown as GetDeviceParams;
    const node = requireDevice(nodeId);
    const d = node.data as DeviceData;
    return {
      nodeId: node.id,
      label: d.label,
      shortName: d.shortName,
      deviceType: d.deviceType,
      manufacturer: d.manufacturer,
      modelNumber: d.modelNumber,
      position: node.position,
      parentId: node.parentId,
      ports: (d.ports ?? []).map(portSummary),
      slots: (d.slots ?? []).map(slotSummary),
    };
  },

  search_templates: async (params) => {
    const { query, limit } = params as unknown as SearchTemplatesParams;
    const q = (query ?? "").trim().toLowerCase();
    const list = await allTemplates();
    const scored = list.filter((t) => {
      if (!q) return true;
      const hay = [t.label, t.deviceType, t.manufacturer, t.modelNumber, ...(t.searchTerms ?? [])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
    return scored.slice(0, Math.max(1, Math.min(limit ?? 25, 100))).map((t) => ({
      templateId: t.id ?? t.deviceType,
      label: t.label,
      deviceType: t.deviceType,
      manufacturer: t.manufacturer,
      portCount: (t.ports ?? []).length,
    }));
  },

  add_device: async (params) => {
    return addDeviceCore(params as unknown as AddDeviceParams, await allTemplates());
  },

  set_device_property: (params) => {
    const { nodeId, properties } = params as unknown as SetDevicePropertyParams;
    requireUnlockedDevice(nodeId);
    if (!properties || typeof properties !== "object") {
      throw new CommandError("properties must be an object.");
    }
    const { label, shortName, patch, applied, rejected } = classifyDeviceProperties(properties);
    if (applied.length === 0) {
      throw new CommandError(
        `No editable fields. Rejected (not allowed in Beta): ${rejected.join(", ")}.`,
      );
    }
    if (label !== undefined) st().updateDeviceLabel(nodeId, label);
    if (shortName !== undefined) st().updateDeviceShortName(nodeId, shortName);
    if (Object.keys(patch).length > 0) st().patchDeviceData(nodeId, patch as Partial<DeviceData>);
    return { nodeId, applied, rejected };
  },

  connect_devices: (params) => connectDevicesCore(params as unknown as ConnectDevicesParams),

  delete_device: (params) => {
    const { nodeId } = params as unknown as DeleteDeviceParams;
    requireUnlockedDevice(nodeId);
    refuseLosingLockedConnections(
      connectionsLosing(new Set([nodeId])),
      `Deleting device "${nodeId}"`,
    );
    st().deleteNode(nodeId);
    return { deleted: true, nodeId };
  },

  move_device: (params) => {
    const { nodeId, x, y } = params as unknown as MoveDeviceParams;
    const device = requireUnlockedDevice(nodeId);
    const pos = validatePosition(x, y);
    if (!pos.ok) throw new CommandError(pos.error);
    const parent = roomOriginOffset(device);
    refuseLocked(
      lockAt(device, { x: pos.position.x + parent.x, y: pos.position.y + parent.y }),
      `Position (${pos.position.x}, ${pos.position.y}) is in`,
    );
    st().moveDevice(nodeId, pos.position);
    return { nodeId, position: pos.position };
  },

  delete_connection: (params) => {
    const { connectionId } = params as unknown as DeleteConnectionParams;
    if (!connectionId) throw new CommandError("connectionId is required.");
    const plan = planConnectionRemoval(st().edges, connectionId);
    if (!plan.ok) throw new CommandError(plan.error);
    refuseLockedConnection(st().edges.find((e) => e.id === plan.removeId)!);
    const { removedStubLinks, removedHiddenAdapters } = st().deleteConnection(plan.removeId);
    // Deleting one half of a stubbed connection takes the other half and both stub
    // labels with it (#318), and a connection through a hidden adapter takes the adapter
    // and its other leg (#426) — say so, rather than reporting only the requested id back.
    return {
      deleted: true,
      connectionId,
      ...(removedStubLinks > 0 ? { cascadedStubConnection: true } : {}),
      ...(removedHiddenAdapters ? { cascadedAdapter: true } : {}),
    };
  },

  add_devices: async (params) => {
    const { devices } = (params ?? {}) as unknown as AddDevicesParams;
    // One template fetch for the whole batch (allTemplates() is cached anyway).
    const templates = await allTemplates();
    const outcome = runBatch(devices, MAX_BATCH_ITEMS, (spec: AddDeviceParams) =>
      addDeviceCore(spec, templates),
    );
    if (!outcome.ok) throw new CommandError(outcome.error);
    return { results: outcome.results, succeeded: outcome.succeeded, failed: outcome.failed };
  },

  connect_devices_batch: (params) => {
    const { connections } = (params ?? {}) as unknown as ConnectDevicesBatchParams;
    const outcome = runBatch(connections, MAX_BATCH_ITEMS, (c: ConnectDevicesParams) =>
      connectDevicesCore(c),
    );
    if (!outcome.ok) throw new CommandError(outcome.error);
    return { results: outcome.results, succeeded: outcome.succeeded, failed: outcome.failed };
  },

  create_room: (params) => {
    const { label, x, y, width, height } = params as unknown as CreateRoomParams;
    if (typeof label !== "string" || label.trim() === "") {
      throw new CommandError("label is required (a non-empty room name).");
    }
    const pos = validatePosition(x, y);
    if (!pos.ok) throw new CommandError(pos.error);
    const size = validateRoomSize(width, height);
    if (!size.ok) throw new CommandError(size.error);
    refuseLocked(lockUnder({ ...pos.position, width: 400, height: 300, ...size.size }), "The new room would overlap");
    const beforeRooms = new Set(st().nodes.filter((n) => n.type === "room").map((n) => n.id));
    const beforeParents = new Map(deviceNodes().map((n) => [n.id, n.parentId] as const));
    st().addRoom(label, pos.position, size.size, { hold: holdLockedRooms });
    const room = st().nodes.find((n) => n.type === "room" && !beforeRooms.has(n.id));
    if (!room) throw new CommandError("Room was not created (no new room node appeared).");
    // addRoom runs reparentAllDevices, which pulls any existing devices that now fall
    // inside the new room into it (and rewrites their coords to room-relative). Report
    // those so the caller knows those devices' positions changed (re-read via get_device
    // / get_schematic before using their old coordinates).
    const absorbedDeviceIds = deviceNodes()
      .filter((n) => n.parentId === room.id && beforeParents.get(n.id) !== room.id)
      .map((n) => n.id);
    return {
      roomId: room.id,
      label: (room.data as { label?: string }).label ?? label,
      position: pos.position,
      size: { width: size.size?.width ?? 400, height: size.size?.height ?? 300 },
      absorbedDeviceIds,
    };
  },

  place_device_in_room: (params) => {
    const { deviceId, roomId, x, y } = params as unknown as PlaceDeviceInRoomParams;
    requireUnlockedDevice(deviceId);
    const room = st().nodes.find((n) => n.id === roomId);
    if (!room) throw new CommandError(`No room found with id "${roomId}".`);
    if (room.type !== "room") throw new CommandError(`Node "${roomId}" is not a room.`);
    refuseLockedRoom(roomId);
    let rel = { x: 16, y: 16 };
    if (x !== undefined || y !== undefined) {
      const pos = validatePosition(x, y);
      if (!pos.ok) throw new CommandError(pos.error);
      rel = pos.position;
    }
    // The store action is atomic and returns whether it actually committed: it mutates
    // only if the device's center lands inside the requested room, otherwise it changes
    // nothing. Gate on that boolean (NOT a parentId read-back, which can't tell a
    // rejected placement of an already-in-this-room device from a real one).
    const placed = st().placeDeviceInRoom(deviceId, roomId, rel);
    if (!placed) {
      const after = st().nodes.find((n) => n.id === deviceId);
      throw new CommandError(
        `Device "${deviceId}" could not be placed in room "${roomId}": at the given position ` +
          `(${rel.x}, ${rel.y} relative to the room) its center falls outside the room or inside a ` +
          `nested room (current parent: ${after?.parentId ?? "none"}). Adjust x/y or enlarge the room.`,
      );
    }
    return { nodeId: deviceId, roomId, position: rel };
  },

  move_room: (params) => {
    const { roomId, x, y } = params as unknown as MoveRoomParams;
    const room = requireRoom(roomId);
    // Mirrors the UI: a locked room is not draggable (toggleRoomLock sets
    // draggable:false), so the bridge refuses too.
    refuseLockedRoom(roomId);
    const pos = validatePosition(x, y);
    if (!pos.ok) throw new CommandError(pos.error);
    // Snap in ABSOLUTE space: a nested room's position is parent-relative, but the
    // grid the rest of the app aligns to is absolute (same concern the drag path's
    // snapRoomChildrenToGrid comment describes).
    const off = roomOriginOffset(room);
    const snapped = {
      x: Math.round((pos.position.x + off.x) / GRID_SIZE) * GRID_SIZE - off.x,
      y: Math.round((pos.position.y + off.y) / GRID_SIZE) * GRID_SIZE - off.y,
    };
    // Whatever is inside travels with the room.
    refuseLocked(
      st().nodes.find((n) => n.type === "room" && isInside(n.id, roomId) && lockOn(n.id)),
      `Moving room "${roomId}" would also move`,
    );
    refuseLocked(
      lockUnder({ x: snapped.x + off.x, y: snapped.y + off.y, ...roomSize(room) }, roomId),
      `Room "${roomId}" would overlap`,
    );
    const before = new Map(deviceNodes().map((n) => [n.id, n.parentId ?? null] as const));
    // The same gesture the UI's room drag makes (App.tsx onNodeDragStart/Stop):
    // snapshot at gesture start, mutate silently, flush the undo step at the end.
    st().setPendingUndoSnapshot();
    useSchematicStore.setState({
      nodes: st().nodes.map((n) => (n.id === roomId ? { ...n, position: snapped } : n)),
    });
    // Re-evaluate containment exactly like the drag-stop path: devices that now fall
    // inside the moved room become its children (coords rewritten room-relative),
    // ones that fell out get unparented. The room's own children already travelled
    // with it via relative coords.
    st().reparentAllDevices({ skipUndo: true, hold: holdLockedRooms });
    // An off-grid origin would knock every child off the absolute grid — the same
    // correction the drag path applies.
    st().snapRoomChildrenToGrid(roomId);
    st().flushPendingSnapshot();
    st().saveToLocalStorage();
    const absorbedDeviceIds = deviceNodes()
      .filter((n) => (n.parentId ?? null) === roomId && before.get(n.id) !== roomId)
      .map((n) => n.id);
    const detachedDeviceIds = deviceNodes()
      .filter((n) => (n.parentId ?? null) !== roomId && before.get(n.id) === roomId)
      .map((n) => n.id);
    return { roomId, position: snapped, absorbedDeviceIds, detachedDeviceIds };
  },

  resize_room: (params) => {
    const { roomId, width, height } = params as unknown as ResizeRoomParams;
    const room = requireRoom(roomId);
    // Mirrors the UI: the room resizer is hidden on locked rooms (RoomNode.tsx).
    refuseLockedRoom(roomId);
    // Unlike create_room (optional pair, defaults 400x300), a resize always sets both.
    if (width === undefined || height === undefined) {
      throw new CommandError("width and height are both required for resize_room.");
    }
    const size = validateRoomSize(width, height);
    if (!size.ok) throw new CommandError(size.error);
    if (!size.size) throw new CommandError("width and height are both required for resize_room.");
    // Hoisted to a const: TS narrowing of size.size doesn't survive into the map
    // closure below.
    const newSize = size.size;
    const off = roomOriginOffset(room);
    const old = roomSize(room);
    const grows = newSize.width > old.width || newSize.height > old.height;
    if (grows) refuseLocked(
      lockUnder({ x: room.position.x + off.x, y: room.position.y + off.y, ...newSize }, roomId),
      `Room "${roomId}" would overlap`,
    );
    const before = new Map(deviceNodes().map((n) => [n.id, n.parentId ?? null] as const));
    // The same gesture the UI's resizer drag makes: snapshot at gesture start, write
    // the size silently — onRoomResizeEnd's own pushUndo then consumes the pending
    // (pre-resize) snapshot, exactly as it does for a hand drag.
    st().setPendingUndoSnapshot();
    useSchematicStore.setState({
      nodes: st().nodes.map((n) =>
        n.id === roomId
          ? {
              ...n,
              style: { ...n.style, width: newSize.width, height: newSize.height },
              // React Flow does NOT re-measure external style writes (found live,
              // Nov 30 2026): the rendered DOM follows the new style, but
              // node.measured keeps the old size, so roomSummary (get_schematic),
              // absRect and the reparent containment math all keep seeing the
              // pre-resize room. A fresh room's first resize looks correct only
              // because measured is absent. Write it ourselves; the DOM already
              // renders at the new size, so any later RF measurement confirms it.
              measured: { ...n.measured, width: newSize.width, height: newSize.height },
            }
          : n,
      ),
    });
    // The resizer's commit (RoomNode.tsx handleResizeEnd → store.onRoomResizeEnd):
    // reparent membership — children pushed out detach at absolute positions — and
    // re-align children onto the absolute grid.
    st().onRoomResizeEnd(roomId, { hold: holdLockedRooms });
    // onRoomResizeEnd's reparent/snap save only when they had updates; the new size
    // itself must persist regardless (a hand drag saves via onNodesChange).
    st().saveToLocalStorage();
    const detachedDeviceIds = deviceNodes()
      .filter((n) => (n.parentId ?? null) !== roomId && before.get(n.id) === roomId)
      .map((n) => n.id);
    return { roomId, size: newSize, detachedDeviceIds };
  },

  delete_room: (params) => {
    const { roomId, mode } = params as unknown as DeleteRoomParams;
    requireRoom(roomId);
    // Stricter than the editor on purpose (#452 review): a human can still delete a
    // locked room from its context menu, but for the assistant "locked" means
    // "settled — hands off".
    refuseLockedRoom(roomId);
    if (mode !== "keep-children" && mode !== "with-children") {
      throw new CommandError(
        'mode is required: "keep-children" (the editor\'s Delete Room — contents ' +
          'survive, released at absolute positions) or "with-children" (the editor\'s ' +
          "Delete Room & Contents — everything nested inside is deleted with the room).",
      );
    }
    if (mode === "keep-children") {
      // Exactly the RoomContextMenu "Delete Room" item: deleteNode → removeSelected
      // reparents the room's direct children (devices, notes, nested rooms) at
      // absolute canvas positions, walking the full parent chain.
      const releasedIds = st().nodes.filter((n) => n.parentId === roomId).map((n) => n.id);
      st().deleteNode(roomId);
      return { deleted: true, roomId, mode, releasedIds };
    }
    // The "Delete Room & Contents" item: the room plus every nested descendant
    // (deleteNodeAndChildren collects the same recursive set; we compute it here only
    // to report what went).
    const toDelete = new Set<string>([roomId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const n of st().nodes) {
        if (!toDelete.has(n.id) && n.parentId && toDelete.has(n.parentId)) {
          toDelete.add(n.id);
          changed = true;
        }
      }
    }
    // A locked room nested inside is protected too: deleting the parent "& Contents"
    // would take it with it.
    const lockedInside = st().nodes.find(
      (n) => n.id !== roomId && toDelete.has(n.id) && n.type === "room" && lockOn(n.id),
    );
    if (lockedInside) {
      throw new CommandError(
        `Room "${roomId}" contains locked room "${lockedInside.id}". ${UNLOCK_HINT} ` +
          'Or use mode "keep-children" to delete only the outer room.',
      );
    }
    refuseLosingLockedConnections(
      connectionsLosing(toDelete),
      `Deleting room "${roomId}" and its contents`,
    );
    st().deleteNodeAndChildren(roomId);
    return { deleted: true, roomId, mode, deletedIds: [...toDelete] };
  },

  rename_room: (params) => {
    const { roomId, label } = params as unknown as RenameRoomParams;
    const room = requireRoom(roomId);
    refuseLockedRoom(roomId);
    if (typeof label !== "string" || label.trim() === "") {
      throw new CommandError("label is required (a non-empty room name).");
    }
    const trimmed = label.trim();
    // Same no-change rule as the in-room label editor's commit(): renaming to the
    // current name is ignored — no write, no empty undo step.
    if (trimmed === (room.data as { label?: string }).label) {
      return { roomId, label: trimmed, changed: false };
    }
    st().updateRoomLabel(roomId, trimmed);
    return { roomId, label: trimmed, changed: true };
  },

  set_room_lock: (params) => {
    const { roomId, locked } = (params ?? {}) as unknown as SetRoomLockParams;
    const room = requireRoom(roomId);
    if (typeof locked !== "boolean") throw new CommandError("locked must be true or false.");
    // Otherwise unlocking would be a way around every other check.
    if (!st().mcpEditLockedRooms) {
      throw new CommandError(
        "The assistant may not lock or unlock rooms. Ask the user to do it (right-click the room), or to turn on "
          + '"Let the assistant change locked rooms" in Preferences → AI (Beta).',
      );
    }
    const changed = Boolean((room.data as { locked?: boolean }).locked) !== locked;
    if (changed) st().toggleRoomLock(roomId);
    return { roomId, locked, changed };
  },

  add_note: (params) => {
    const { text, x, y } = params as unknown as AddNoteParams;
    if (typeof text !== "string" || text.trim() === "") {
      throw new CommandError("text is required (a non-empty note).");
    }
    const pos = validatePosition(x, y);
    if (!pos.ok) throw new CommandError(pos.error);
    refuseLocked(
      lockAt({ id: "", type: "note", position: pos.position, data: {} } as unknown as SchematicNode, pos.position),
      `Position (${pos.position.x}, ${pos.position.y}) is in`,
    );
    // No store action returns the new note's id, and addNote/updateNoteHtml are two
    // calls — but only addNote pushes undo, so the pair is a single undo step. Snapshot
    // ids, create the (empty) note, then set its escaped HTML on the new node.
    const before = new Set(st().nodes.map((n) => n.id));
    st().addNote(pos.position);
    const note = st().nodes.find((n) => n.type === "note" && !before.has(n.id));
    if (!note) throw new CommandError("Note was not created (no new note node appeared).");
    st().updateNoteHtml(note.id, noteTextToHtml(text));
    return { noteId: note.id, text, position: pos.position };
  },

  list_slot_cards: (params) => {
    const { deviceId, slotId } = params as unknown as ListSlotCardsParams;
    const device = requireDevice(deviceId);
    const slot = requireSlot(device, slotId);
    if (!slot.slotFamily) return { slotId, slotFamily: undefined, cards: [] };
    // Reads the current library view (live-library cache if warmed by an earlier
    // search_templates call, plus the bundled floor) and this schematic's custom
    // templates — the same view install_card resolves against. Only cards with a real
    // template id are returned: install_card resolves by id, so an id-less card could
    // be listed but not installed (kept consistent here).
    // Known minor limitation: if a custom template reuses a library card's id,
    // install_card's getTemplateById prefers the library copy, so the listed-vs-
    // installed card could differ. This can't corrupt state — install_card re-checks
    // the slot family and re-reads the slot, so a wrong-family resolution just rejects.
    const cards = getCardsByFamily(slot.slotFamily, st().customTemplates)
      .filter((t) => Boolean(t.id))
      .map((t) => ({
        templateId: t.id!,
        label: t.label,
        manufacturer: t.manufacturer,
        modelNumber: t.modelNumber,
      }));
    return { slotId, slotFamily: slot.slotFamily, cards };
  },

  install_card: (params) => installCardCore((params ?? {}) as unknown as InstallCardParams),

  install_card_batch: (params) => {
    const { installs } = (params ?? {}) as unknown as InstallCardBatchParams;
    const outcome = runBatch(installs, MAX_BATCH_ITEMS, (p: InstallCardParams) => installCardCore(p));
    if (!outcome.ok) throw new CommandError(outcome.error);
    return { results: outcome.results, succeeded: outcome.succeeded, failed: outcome.failed };
  },

  remove_card: (params) => {
    const { deviceId, slotId } = params as unknown as RemoveCardParams;
    const device = requireUnlockedDevice(deviceId);
    const slot = requireSlot(device, slotId);
    // Empty slot -> nothing to remove. Reject WITHOUT calling swapCard, which would
    // push an empty undo step and rebuild the (already-empty) slot for no reason.
    if (!slot.cardTemplateId) {
      throw new CommandError(`Slot "${slotId}" is already empty.`);
    }
    // The card's ports go, and their connections with them, including those of any card
    // fitted in a slot on this one.
    const slots = (device.data as DeviceData).slots ?? [];
    const going = new Set([slot]);
    for (const s of going) for (const child of slots) if (child.parentSlotId === s.slotId) going.add(child);
    const portIds = new Set([...going].flatMap((s) => s.portIds));
    const usesCard = (nodeId: string, handle: string | null | undefined) =>
      nodeId === deviceId && !!handle && portIds.has(findPortByHandle(device.data as DeviceData, handle)?.id ?? "");
    refuseLosingLockedConnections(
      st().edges.filter((e) => usesCard(e.source, e.sourceHandle) || usesCard(e.target, e.targetHandle)),
      `Removing the card in slot "${slotId}"`,
    );
    st().swapCard(deviceId, slotId, null);
    const after = requireSlot(requireDevice(deviceId), slotId);
    if (after.cardTemplateId) {
      throw new CommandError(`Card could not be removed from slot "${slotId}".`);
    }
    return { deviceId, slotId, emptied: true };
  },

  list_racks: () => {
    const pages = rackPages().map((page) => ({
      pageId: page.id,
      label: page.label,
      racks: page.racks.map((r) => ({
        rackId: r.id,
        label: r.label,
        rackType: r.rackType,
        heightU: r.heightU,
        depthMm: r.depthMm,
        widthClass: r.widthClass,
        placements: page.placements.filter((pl) => pl.rackId === r.id).map(rackPlacementSummary),
        // Accessories (shelves, blank/vent panels, etc.) also occupy U positions, so list
        // them too — otherwise a U that's blocked by, say, a shelf would look free here and
        // place_device_in_rack would reject it for no visible reason.
        accessories: page.accessories
          .filter((a) => a.rackId === r.id)
          // createdByBridge: this shelf was auto-created by the bridge and not yet adopted by
          // the user, so remove_device_from_rack will clean it up with its device.
          .map((a) => ({ accessoryId: a.id, type: a.type, label: a.label, uPosition: a.uPosition, heightU: a.heightU, createdByBridge: !!a.bridgeCreatedForPlacementId })),
      })),
    }));
    return { pageCount: pages.length, pages };
  },

  create_rack: (params) => {
    const { label, heightU, rackType, depthMm, pageId, pageLabel } = params as unknown as CreateRackParams;
    const spec = validateRackSpec(rackType, heightU, depthMm);
    if (!spec.ok) throw new CommandError(spec.error);
    const rackLabel = typeof label === "string" && label.trim() !== "" ? label.trim() : "Rack";

    // Resolve the target page. An explicit pageId must already exist; otherwise create a
    // fresh rack page. (Creating a page here is a second undo step — addRackPage and
    // addRack each push undo — but that only happens on the first rack; coalescing would
    // need a store change, out of scope.)
    let targetPageId: string;
    let createdPage = false;
    if (pageId !== undefined) {
      // Fail on zero or multiple matches rather than guessing — addRack applies through
      // mapElevationPage, which would write to EVERY page sharing this id (same fail-on-
      // ambiguity rule as requireRack / requirePlacement).
      const matches = rackPages().filter((p) => p.id === pageId);
      if (matches.length === 0) {
        throw new CommandError(`No rack-elevation page found with id "${pageId}". Call list_racks, or omit pageId to create one.`);
      }
      if (matches.length > 1) {
        throw new CommandError(`Page id "${pageId}" is ambiguous (matches ${matches.length} pages).`);
      }
      targetPageId = pageId;
    } else {
      const newLabel = typeof pageLabel === "string" && pageLabel.trim() !== "" ? pageLabel.trim() : "Rack Elevation";
      targetPageId = st().addRackPage(newLabel);
      createdPage = true;
    }

    // New rack x-position follows the editor: PAGE-LOCAL rack count * 400 (a new page
    // starts at 0).
    const page = rackPages().find((p) => p.id === targetPageId)!;
    const position = { x: page.racks.length * 400, y: 0 };

    const rackId = st().addRack(targetPageId, {
      label: rackLabel,
      rackType: spec.rackType,
      heightU: spec.heightU,
      depthMm: spec.depthMm,
      widthClass: "19in",
      position,
    });
    return {
      pageId: targetPageId,
      rackId,
      label: rackLabel,
      rackType: spec.rackType,
      heightU: spec.heightU,
      depthMm: spec.depthMm,
      createdPage,
    };
  },

  place_device_in_rack: (params) => placeDeviceInRackCore((params ?? {}) as unknown as PlaceDeviceInRackParams),

  place_device_in_rack_batch: (params) => {
    const { placements } = (params ?? {}) as unknown as PlaceDeviceInRackBatchParams;
    const outcome = runBatch(placements, MAX_BATCH_ITEMS, (p: PlaceDeviceInRackParams) => placeDeviceInRackCore(p));
    if (!outcome.ok) throw new CommandError(outcome.error);
    return { results: outcome.results, succeeded: outcome.succeeded, failed: outcome.failed };
  },

  remove_device_from_rack: (params) => {
    const { placementId } = params as unknown as RemoveDeviceFromRackParams;
    if (!placementId) throw new CommandError("placementId is required.");
    const { page, placement } = requirePlacement(placementId);
    // If this device sits on a shelf the bridge auto-created FOR THIS placement, and the user
    // hasn't adopted that shelf, clean it up along with the device (one undo step). The shelf
    // is removed ONLY when ALL hold: the placement is shelf-mounted; the shelf still exists;
    // its provenance is still bound to THIS exact placement (any user edit / second occupant /
    // page-duplication clears the binding); and this placement is the shelf's sole occupant.
    // Anything else → remove just the placement, never touching a user/adopted shelf.
    const shelfId = placement.mountedOnShelfId;
    if (shelfId) {
      const shelf = page.accessories.find((a) => a.id === shelfId);
      const otherOccupants = page.placements.filter((pl) => pl.mountedOnShelfId === shelfId && pl.id !== placementId);
      if (shelf && shelf.bridgeCreatedForPlacementId === placementId && otherOccupants.length === 0) {
        st().removeRackAccessoryWithOccupants(page.id, shelfId);
        return { removed: true, placementId, removedShelfId: shelfId };
      }
    }
    // Remove only the placement (one undo step). The device stays on the schematic.
    st().removeRackPlacement(page.id, placementId);
    return { removed: true, placementId };
  },

  update_note: (params) => {
    const { noteId, text } = params as unknown as UpdateNoteParams;
    requireUnlockedNote(noteId);
    if (typeof text !== "string" || text.trim() === "") {
      throw new CommandError("text is required (a non-empty note).");
    }
    const html = noteTextToHtml(text);
    const current = (requireNote(noteId).data as { html?: string }).html ?? "";
    // No-op when the content is unchanged — updateNoteHtml does not guard identical writes,
    // and pushSnapshot() would otherwise add an empty undo step (the editor's own commit
    // path is likewise gated on `html !== data.html`).
    if (html === current) {
      return { noteId, text, changed: false };
    }
    // pushSnapshot() makes this a single undo step (updateNoteHtml itself does not push undo,
    // because the editor calls it on every keystroke and snapshots separately). Text is
    // XSS-safe via the same noteTextToHtml path add_note uses.
    st().pushSnapshot();
    st().updateNoteHtml(noteId, html);
    return { noteId, text, changed: true };
  },

  delete_note: (params) => {
    const { noteId } = params as unknown as DeleteNoteParams;
    requireUnlockedNote(noteId);
    // deleteNode selects only this note and routes through removeSelected (undoable, full
    // cleanup). Notes have no ports/edges/children, so nothing cascades. delete_device uses
    // the same path.
    st().deleteNode(noteId);
    return { deleted: true, noteId };
  },

  renumber_cable_ids: () => {
    // It would rewrite connections set_connection_properties refuses to touch.
    const byId = nodesById();
    for (const edge of st().edges) {
      const room = lockOnConnection(edge, byId);
      if (room) {
        throw new CommandError(
          `Room "${room.id}" is locked, and renumbering changes every connection. ${UNLOCK_HINT} `
            + "They can also renumber themselves: Preferences → Cable IDs → Renumber all cable IDs.",
        );
      }
    }
    const changes = st().renumberAllCableIds();
    return { renumbered: changes.filter((c) => c.from !== c.to).length, changes };
  },

  set_cable_id_format: (params) => {
    const p = (params ?? {}) as unknown as SetCableIdFormatParams;
    // Everything is checked before anything is applied: a refused call changes nothing.
    if (p.scheme !== undefined && p.scheme !== "sequential" && p.scheme !== "type-prefix") {
      throw new CommandError('scheme must be "sequential" or "type-prefix".');
    }
    if (p.digits !== undefined
      && (!Number.isInteger(p.digits) || p.digits < CABLE_ID_DIGITS_MIN || p.digits > CABLE_ID_DIGITS_MAX)) {
      throw new CommandError(`digits must be a whole number from ${CABLE_ID_DIGITS_MIN} to ${CABLE_ID_DIGITS_MAX}.`);
    }
    if (p.sequentialPrefix !== undefined && !normalizeCableIdPrefix(p.sequentialPrefix)) {
      throw new CommandError("sequentialPrefix must be 1-4 letters.");
    }
    if (p.prefixes !== undefined && (!p.prefixes || typeof p.prefixes !== "object" || Array.isArray(p.prefixes))) {
      throw new CommandError('prefixes must be an object keyed by signal type, e.g. {"ethernet": "N"}.');
    }
    const prefixes = Object.entries(p.prefixes ?? {});
    for (const [type, prefix] of prefixes) {
      // An override for a type this editor no longer knows can still be cleared.
      const clearsExisting = prefix === "" && Object.hasOwn(st().cableIdPrefixes, type);
      if (!isKnownSignal(type) && !clearsExisting) {
        throw new CommandError(
          `Unknown signal type "${type}". Use the signalType values on device ports, e.g. "ethernet" or "hdmi".`,
        );
      }
      if (prefix !== "" && !normalizeCableIdPrefix(prefix)) {
        throw new CommandError(`Prefix for "${type}" must be 1-4 letters (or "" to clear).`);
      }
    }
    if (p.scheme !== undefined) st().setCableNamingScheme(p.scheme);
    if (p.digits !== undefined) st().setCableIdDigits(p.digits);
    if (p.sequentialPrefix !== undefined) st().setCableIdSequentialPrefix(p.sequentialPrefix);
    for (const [type, prefix] of prefixes) st().setCableIdPrefix(type, prefix || undefined);
    const s1 = st();
    return {
      scheme: s1.cableNamingScheme,
      digits: s1.cableIdDigits,
      prefixes: s1.cableIdPrefixes,
      sequentialPrefix: s1.cableIdSequentialPrefix,
      note: "Only affects cable IDs generated for new connections; existing IDs are unchanged.",
    };
  },

  set_connection_properties: (params) => {
    const { updates } = (params ?? {}) as unknown as SetConnectionPropertiesParams;
    const { nodes, edges } = st();
    // Checked item by item first, applied together after: one undo step for the batch.
    const patches = new Map<string, Partial<ConnectionData>>();
    const outcome = runBatch(updates, MAX_BATCH_ITEMS, (u: ConnectionPropertyUpdate) => {
      const edge = edges.find((e) => e.id === u?.connectionId);
      if (!edge) throw new CommandError(`No connection found with id "${u?.connectionId}".`);
      refuseLockedConnection(edge);
      const props = u.properties;
      if (!props || typeof props !== "object" || Array.isArray(props) || Object.keys(props).length === 0) {
        throw new CommandError("properties must be an object with at least one property.");
      }
      const patch: Record<string, string | boolean | undefined> = {};
      for (const [k, v] of Object.entries(props)) {
        if ((CONNECTION_STRING_PROPS as readonly string[]).includes(k)) {
          if (typeof v !== "string") throw new CommandError(`${k} must be a string.`);
          patch[k] = v.trim() === "" ? undefined : v.trim();
        } else if ((CONNECTION_BOOL_PROPS as readonly string[]).includes(k)) {
          if (typeof v !== "boolean") throw new CommandError(`${k} must be a boolean.`);
          patch[k] = v;
        } else {
          throw new CommandError(
            `Property "${k}" is not editable. Allowed: ${[...CONNECTION_STRING_PROPS, ...CONNECTION_BOOL_PROPS].join(", ")}.`,
          );
        }
      }
      if ("cableId" in patch && patch.cableId === undefined) {
        throw new CommandError(
          "cableId can't be cleared: a connection without one is given the next free number. "
            + "Set a new cableId, or set hideCableId to true to hide it.",
        );
      }
      // The same split the connection menu uses, so either leg of a stub edits the whole connection.
      for (const t of connectionPatchTargets(nodes, edges, edge.id, patch as Partial<ConnectionData>)) {
        patches.set(t.edgeId, { ...patches.get(t.edgeId), ...t.patch });
      }
      return { connectionId: edge.id, link: edge.data?.linkedConnectionId, applied: Object.keys(patch) };
    });
    if (!outcome.ok) throw new CommandError(outcome.error);
    if (patches.size) {
      st().batchPatchEdgeData([...patches].map(([edgeId, patch]) => ({ edgeId, patch })));
      st().recomputeCableIds();
    }
    // A connection listed twice (or by both legs) is reported once, with everything applied to it.
    const reported = new Map<string, { applied: string[] }>();
    const results: BatchItemResult<{ connectionId: string; applied: string[] }>[] = [];
    for (const { index, ok, error, result } of outcome.results) {
      if (!ok || !result) {
        results.push({ index, ok: false, error });
        continue;
      }
      const key = result.link ?? result.connectionId;
      const earlier = reported.get(key);
      if (earlier) {
        earlier.applied = [...new Set([...earlier.applied, ...result.applied])];
        continue;
      }
      const entry = { connectionId: result.connectionId, applied: result.applied };
      reported.set(key, entry);
      results.push({ index, ok: true, result: entry });
    }
    return { results, succeeded: reported.size, failed: outcome.failed };
  },

  capture_screenshot: (params) => {
    // Counted from the request, so a call queued behind another still answers before the
    // server stops listening.
    const abort = new AbortController();
    const timer = setTimeout(
      () => abort.abort(new CommandError(
        "The screenshot took too long and was cancelled. Try a smaller area (scope \"nodes\") or a smaller maxSize, "
          + "or ask the user to bring the EasySchematic tab to the front.",
      )),
      SCREENSHOT_TIMEOUT_MS,
    );
    const run = captureChain
      .then(() => {
        abort.signal.throwIfAborted();
        return captureScreenshot((params ?? {}) as unknown as CaptureScreenshotParams, abort.signal);
      })
      .finally(() => clearTimeout(timer));
    captureChain = run.catch(() => undefined);
    return abortable(run, abort.signal);
  },

  stub_connections: (params) => {
    const { connectionIds } = (params ?? {}) as unknown as StubConnectionsParams;
    if (!Array.isArray(connectionIds) || connectionIds.length === 0) {
      throw new CommandError("connectionIds must be a non-empty array.");
    }
    if (connectionIds.length > MAX_BATCH_ITEMS) {
      throw new CommandError(`At most ${MAX_BATCH_ITEMS} connections per call.`);
    }
    const before = new Map(st().edges.map((e) => [e.id, e] as const));
    const missing: string[] = [];
    const already: string[] = [];
    const locked: { connectionId: string; error: string }[] = [];
    const targets: string[] = [];
    for (const id of new Set(connectionIds)) {
      const edge = before.get(id);
      if (!edge) { missing.push(id); continue; }
      if (edge.data?.linkedConnectionId) { already.push(id); continue; }
      try {
        refuseLockedConnection(edge);
        targets.push(id);
      } catch (e) {
        locked.push({ connectionId: id, error: (e as Error).message });
      }
    }
    if (targets.length) st().convertEdgesToStubs(targets);
    const after = st().edges;
    // convertEdgeToStubs replaces edge X with legs "X-src" (device -> tag) and "X-tgt" (tag -> device).
    const stubbed = targets.filter((id) => after.some((e) => e.id === `${id}-src` && e.data?.linkedConnectionId));
    st().recomputeCableIds();
    return {
      stubbed: stubbed.map((id) => ({ connectionId: id, sourceLeg: `${id}-src`, targetLeg: `${id}-tgt` })),
      failed: targets.filter((id) => !stubbed.includes(id)),
      locked,
      alreadyStubbed: already,
      notFound: missing,
    };
  },
};

// ---------------------------------------------------------------------------
// Connection controller — a singleton driven by the useMcpBridge() hook.
// ---------------------------------------------------------------------------
/** How often the tab retries after a pairing refusal or a failed server proof. */
export const PAIRING_RETRY_MS = 30_000;

export class BridgeController {
  /** The tab waits a bit longer than the server's own handshake limit, so the
   *  server's verdict normally arrives first. Overridable for tests. */
  private readonly handshakeTimeoutMs: number;
  constructor(handshakeTimeoutMs = HANDSHAKE_TIMEOUT_MS + 2000) {
    this.handshakeTimeoutMs = handshakeTimeoutMs;
  }

  private ws: WebSocket | null = null;
  private enabled = false;
  private token = "";
  private port = DEFAULT_BRIDGE_PORT;
  private clientId =
    typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `tab-${Date.now()}`;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffMs = 1000;
  /** Set when retrying can't help (no WebCrypto) or another tab took the connection. */
  private halted = false;
  /** Why we halted: "superseded" resumes when this window is used again; "fatal" never does. */
  private haltReason: "superseded" | "fatal" | null = null;
  private connected = false;
  private wakeListening = false;

  /** (Re)start with the latest settings. Idempotent for unchanged inputs. */
  start(token: string, port: number) {
    if (this.enabled && this.token === token && this.port === port && (this.ws || this.reconnectTimer)) {
      return; // already running with the same config (StrictMode-safe)
    }
    this.stop();
    this.enabled = true;
    this.token = token;
    this.port = port || DEFAULT_BRIDGE_PORT;
    this.halted = false;
    this.haltReason = null;
    this.backoffMs = 1000;
    this.listenForWake(true);
    this.connect();
  }

  /**
   * Coming back to this window reconnects at once instead of waiting out a backoff that
   * a hidden tab's throttled timers may have stretched to minutes. It also reclaims the
   * connection after "Another tab took the AI connection": the window in use gets it.
   */
  private readonly wake = () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (!this.enabled || this.connected || this.haltReason === "fatal") return;
    if (this.ws && !this.halted) return; // an attempt is already in flight
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.halted = false;
    this.haltReason = null;
    this.backoffMs = 1000;
    this.connect();
  };

  private listenForWake(on: boolean) {
    if (typeof window === "undefined" || on === this.wakeListening) return;
    this.wakeListening = on;
    const f = on ? "addEventListener" : "removeEventListener";
    window[f]("focus", this.wake);
    document[f]("visibilitychange", this.wake);
  }

  stop() {
    this.enabled = false;
    this.connected = false;
    this.listenForWake(false);
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.onopen = this.ws.onmessage = this.ws.onclose = this.ws.onerror = null;
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
    setStatus("off");
  }

  /** `delayMs` overrides the backoff (pairing problems retry slowly, see PAIRING_RETRY_MS). */
  private scheduleReconnect(delayMs?: number) {
    if (!this.enabled || this.halted) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs ?? this.backoffMs);
    if (delayMs === undefined) this.backoffMs = Math.min(this.backoffMs * 2, 15000);
  }

  /**
   * One connection attempt, running the v3 handshake (see protocol.ts): send our
   * nonce, verify the server's proof, only then send ours, and only after the
   * server's ack run commands. Nothing derived from the token is sent to a listener
   * that hasn't proved it holds the token, and nothing is executed for one.
   */
  private connect() {
    if (!this.enabled || this.halted) return;
    if (!hasWebCrypto()) {
      this.halted = true;
      this.haltReason = "fatal";
      setStatus("error", "The AI connection needs a secure page: open EasySchematic over https, or on localhost.");
      return;
    }
    setStatus("connecting");
    let ws: WebSocket;
    try {
      ws = new WebSocket(`ws://127.0.0.1:${this.port}`);
    } catch {
      setStatus("error", "Could not open a connection.");
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    const token = this.token;
    const port = this.port;
    const nonce = newNonce();
    let stage: "hello" | "verifying" | "awaiting_ack" | "connected" = "hello";

    // Drop this socket with a status message. A refusal or failed proof means the program
    // on the port isn't (yet) a matching server: several MCP clients on one PC hand the
    // port between their servers as sessions start and end, and the next owner may well
    // match. Retry slowly instead of stopping for good. Retrying leaks nothing: the tab
    // only proves itself to a server that proved itself first.
    const abandon = (detail: string, slow: boolean) => {
      clearTimeout(timer);
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      if (this.ws !== ws) return;
      this.ws = null;
      setStatus("error", slow ? `${detail} Retrying every ${PAIRING_RETRY_MS / 1000} s.` : detail);
      this.scheduleReconnect(slow ? PAIRING_RETRY_MS : undefined);
    };
    const notBridge = `Something on port ${port} answered, but not as the EasySchematic MCP server.`;
    const timer = setTimeout(() => {
      if (stage !== "connected") {
        abandon(`The MCP server on port ${port} didn't finish pairing. Make sure it's the EasySchematic MCP server and up to date.`, false);
      }
    }, this.handshakeTimeoutMs);

    // Only what version negotiation and the handshake need: the listener is unverified.
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "hello", protocolVersion: PROTOCOL_VERSION, nonce }));
    };

    ws.onmessage = async (ev) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(typeof ev.data === "string" ? ev.data : "");
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;

      if (stage === "connected") {
        if (msg.type === "superseded") {
          this.halted = true;
          this.haltReason = "superseded";
          this.connected = false;
          setStatus("error", "Another tab took the AI connection. Click in this window to take it back.");
        } else if (msg.type === "command") {
          await this.runCommand(ws, msg as unknown as CommandMessage);
        }
        return;
      }

      if (stage === "hello" && msg.type === "challenge") {
        stage = "verifying";
        const serverNonce = msg.nonce;
        const verified =
          typeof serverNonce === "string" &&
          serverNonce !== nonce &&
          // Bound to the port we dialled, so a real server on another port can't vouch.
          (await proofMatches(msg.proof, token, authTranscript(TAB_AUTH_LABEL, "server", port, nonce, serverNonce)));
        // Stopped, restarted, or abandoned (e.g. another message arrived) meanwhile.
        if (this.ws !== ws) return;
        if (!verified) {
          abandon(
            `Pairing failed: the program on port ${port} couldn't prove it has this pairing token. Copy the token the MCP server printed into the field above again. If it already matches, another program may be using port ${port}.`,
            true,
          );
          return;
        }
        const proof = await authProof(token, authTranscript(TAB_AUTH_LABEL, "tab", port, nonce, serverNonce as string));
        if (this.ws !== ws) return;
        stage = "awaiting_ack";
        ws.send(
          JSON.stringify({ type: "auth", proof, clientId: this.clientId, schematicName: st().schematicName.slice(0, 200) }),
        );
        return;
      }

      if ((stage === "hello" || stage === "awaiting_ack") && msg.type === "hello_ack") {
        if (msg.ok === true && stage === "awaiting_ack") {
          stage = "connected";
          this.connected = true;
          clearTimeout(timer);
          this.backoffMs = 1000;
          setStatus("connected", msg.weakToken === true ? WEAK_TOKEN_TEXT : undefined);
        } else if (msg.ok !== true) {
          abandon(refusalText(msg as Partial<HelloAck>), true);
        } else {
          abandon(notBridge, false);
        }
        return;
      }

      // Anything else before the handshake completes (a command, a second challenge,
      // a message while we're still verifying) is a protocol violation.
      abandon(notBridge, false);
    };

    ws.onerror = () => {
      setStatus("error", "Connection error — is the MCP server running?");
    };

    ws.onclose = () => {
      clearTimeout(timer);
      // A replaced socket closing late (another tab took over, then this window took the
      // connection back) must not schedule a reconnect over the new one.
      if (this.ws !== ws) return;
      this.ws = null;
      this.connected = false;
      if (this.enabled && !this.halted) {
        setStatus("connecting", "Reconnecting…");
        this.scheduleReconnect();
      }
    };
  }

  private async runCommand(ws: WebSocket, msg: CommandMessage) {
    const { requestId, command, params } = msg;
    const reply = (ok: boolean, payload: { result?: unknown; error?: string }) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "response", requestId, ok, ...payload }));
    };
    const handler = handlers[command];
    if (!handler) {
      reply(false, { error: `Unknown command "${command}".` });
      return;
    }
    try {
      const result = await handler(params ?? {});
      reply(true, { result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      reply(false, { error: message });
    }
  }
}

export const mcpBridge = new BridgeController();

/** Mount once (in App). Starts/stops the bridge as the Beta setting changes. */
export function useMcpBridge() {
  const rf = useActiveFlow();
  useEffect(() => {
    setFlowInstance(rf as unknown as ReactFlowInstance);
    return () => { if (flowInstance === (rf as unknown)) setFlowInstance(null); };
  }, [rf]);
  const enabled = useSchematicStore((s) => s.mcpBridgeEnabled);
  const token = useSchematicStore((s) => s.mcpBridgeToken);
  const port = useSchematicStore((s) => s.mcpBridgePort);
  useEffect(() => {
    if (enabled && token) mcpBridge.start(token, port);
    else mcpBridge.stop();
    return () => mcpBridge.stop();
  }, [enabled, token, port]);
}
