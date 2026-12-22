/**
 * Shared wire protocol for the EasySchematic MCP bridge (Beta).
 *
 * This is the single source of truth for the messages exchanged between:
 *   - the standalone MCP server (`mcp-server/`, a Node process Claude attaches to), and
 *   - the in-app bridge (`src/mcpBridge.ts`, a WebSocket client inside the running editor).
 *
 * It MUST stay dependency-free (no imports from the rest of `src/`) so the server's
 * own TypeScript build can include this exact file without pulling in the app. Keep it
 * to plain types + constants (plus the one pure transcript builder both sides MAC).
 */

/** Default localhost port the MCP server listens on and the app dials. Both sides
 *  share this constant; either may override it (server via env, app via the setting). */
export const DEFAULT_BRIDGE_PORT = 8765;

/** Bumped when the message shapes change incompatibly, so a mismatched server/app pair
 *  refuses to pair instead of misbehaving. v2: the four Ship-10 "room edit" tools
 *  (move_room, resize_room, delete_room, rename_room) join the command set. v3: the
 *  handshake becomes a mutual HMAC challenge-response, so the pairing token never
 *  crosses the socket and the server proves itself to the tab first (#448). */
export const PROTOCOL_VERSION = 3;

/** The bridge tools: the eight Ship-1 "working core" tools, the two Ship-2
 *  "editing & layout" tools (move_device, delete_connection), the two Ship-3
 *  "batch" tools (add_devices, connect_devices_batch), the two Ship-4
 *  "rooms" tools (create_room, place_device_in_room), the Ship-5
 *  "annotations" tool (add_note), the three Ship-6 "slots / modular chassis"
 *  tools (list_slot_cards, install_card, remove_card), and the four Ship-7
 *  "racks / rack elevation" tools (list_racks, create_rack, place_device_in_rack,
 *  remove_device_from_rack), the two Ship-8 "notes" tools (update_note,
 *  delete_note — get_schematic also now reports rooms + notes), the two Ship-9
 *  "batch structural" tools (install_card_batch, place_device_in_rack_batch), and the
 *  four Ship-10 "room edit" tools (move_room, resize_room, delete_room, rename_room), and
 *  the three "tidy and check" tools (set_connection_properties, stub_connections,
 *  capture_screenshot; get_schematic also reports cable IDs, labels and stub legs), and
 *  the two "cable ID" tools (set_cable_id_format, renumber_cable_ids), and set_room_lock. */
export type CommandType =
  | "get_schematic"
  | "list_devices"
  | "get_device"
  | "search_templates"
  | "add_device"
  | "set_device_property"
  | "connect_devices"
  | "delete_device"
  | "move_device"
  | "delete_connection"
  | "add_devices"
  | "connect_devices_batch"
  | "create_room"
  | "place_device_in_room"
  | "add_note"
  | "list_slot_cards"
  | "install_card"
  | "remove_card"
  | "list_racks"
  | "create_rack"
  | "place_device_in_rack"
  | "remove_device_from_rack"
  | "update_note"
  | "delete_note"
  | "install_card_batch"
  | "place_device_in_rack_batch"
  | "set_connection_properties"
  | "stub_connections"
  | "capture_screenshot"
  | "set_cable_id_format"
  | "renumber_cable_ids"
  | "move_room"
  | "resize_room"
  | "delete_room"
  | "rename_room"
  | "set_room_lock";

/** Max items accepted by a single batch tool call (input arrives over the bridge,
 *  so it is capped). The mcp-server tool schemas mirror this as `maxItems`. */
export const MAX_BATCH_ITEMS = 100;

/** Which two-sided face of a port to wire. Required only for bidirectional ports
 *  (`in`/`out`) and passthrough ports (`rear`/`front`); ignored for plain ports. */
export type PortFace = "in" | "out" | "rear" | "front";

/** The rack enclosure types, mirroring `RackType` in `src/types.ts`. Kept here as the
 *  single source the bridge validates against (create_rack); the server tool schema
 *  mirrors the same five values. */
export const RACK_TYPES = ["floor-19", "wall-mount", "desktop", "open-2post", "open-4post"] as const;

// ---------------------------------------------------------------------------
// Handshake (v3, #448): mutual challenge-response. Neither side ever sends the
// pairing token; each proves it holds it with HMAC-SHA-256 (key = the token's UTF-8
// bytes, message = authTranscript(...)). Order on the wire:
//
//   tab -> server  hello      { protocolVersion, nonce: Nt }
//   server -> tab  challenge  { nonce: Ns, proof: HMAC(token, T(TAB_AUTH_LABEL, "server", port, Nt, Ns)) }
//   tab -> server  auth       { proof: HMAC(token, T(TAB_AUTH_LABEL, "tab", port, Nt, Ns)), clientId, schematicName? }
//   server -> tab  hello_ack  { ok: true, weakToken? }      (commands may follow)
//
// The listener (server) proves itself first, so the tab sends nothing until the
// listener has shown it holds the token: whatever squats on the port learns only
// the protocol version and a random nonce. Everything else (tab id, schematic name)
// rides in `auth`, after the server is verified. `port` is the port each side
// believes the connection is on (the tab: the port it dialled; the server: the port
// it listens on), so a real server on another port can't be used as a proof oracle
// by something relaying from the port the tab dials. `hello` is still the first
// message and still carries `protocolVersion`, so a pre-v3 server answers it with its
// own "version mismatch" refusal instead of hanging. The instance-to-instance relay
// handshake (mcp-server/src/bridge.ts) has the same shape under its own label/roles.
// ---------------------------------------------------------------------------

/** Random bytes per nonce. Nonces and proofs travel as 64 lowercase hex chars. */
export const AUTH_NONCE_BYTES = 32;
/** The wire format of a nonce or a proof (32 bytes, lowercase hex). */
export const AUTH_HEX_RE = /^[0-9a-f]{64}$/;
/** Transcript label for the tab <-> server handshake. The relay handshake uses a
 *  different label, so a proof made for one can never satisfy the other. */
export const TAB_AUTH_LABEL = `easyschematic-mcp/tab-auth/v${PROTOCOL_VERSION}`;
/** How long the server lets a socket sit unauthenticated. The tab waits a little
 *  longer for the whole handshake before giving up and retrying. */
export const HANDSHAKE_TIMEOUT_MS = 5000;
/** Tokens shorter than this get a warning (server log and the editor's status). */
export const MIN_TOKEN_LENGTH = 16;

/**
 * The exact string each side MACs. Binds the handshake type + protocol version (the
 * label), the prover's role, the loopback port of the connection, and both nonces
 * (dialer's first), so a proof can't be reflected to its sender, replayed on another
 * connection, relayed from a server on another port, or reused across roles or
 * handshake types. Every field is fixed-format (constant label/role, port as exactly
 * 5 zero-padded digits, 64-hex nonces), so the newline-joined encoding is unambiguous.
 * The host isn't bound: both sides only ever use 127.0.0.1, so it carries no
 * information, and only one process can hold 127.0.0.1:port.
 */
export function authTranscript(label: string, role: string, port: number, dialerNonce: string, listenerNonce: string): string {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError(`Invalid bridge port: ${port}`);
  return `${label}\nrole=${role}\nport=${String(port).padStart(5, "0")}\ndialer=${dialerNonce}\nlistener=${listenerNonce}`;
}

/** Tab -> server: opens the handshake. Carries no secret and nothing about the
 *  tab or the schematic: whoever answers hasn't proved itself yet. */
export interface HelloMessage {
  type: "hello";
  protocolVersion: number;
  /** The tab's fresh random nonce (AUTH_HEX_RE). */
  nonce: string;
}

/** Server -> tab: the server's fresh nonce and its proof (role "server"). */
export interface ChallengeMessage {
  type: "challenge";
  nonce: string;
  proof: string;
}

/** Tab -> server: the tab's proof (role "tab"), sent only once the server's verified,
 *  plus the tab details that used to ride in `hello`. */
export interface AuthMessage {
  type: "auth";
  proof: string;
  /** Random per-tab id (crypto.randomUUID); no user data. */
  clientId: string;
  /** Human-friendly name of the open schematic, surfaced in the server log. */
  schematicName?: string;
}

/** Server -> app: result of the handshake. */
export interface HelloAck {
  type: "hello_ack";
  ok: boolean;
  /** On a refusal: "version" (protocol mismatch) or "auth" (proof rejected). Pre-v3
   *  servers never send it. */
  code?: "version" | "auth";
  /** On success: the server's pairing token is short (a user-chosen
   *  EASYSCHEMATIC_MCP_TOKEN under MIN_TOKEN_LENGTH), so the tab can warn. */
  weakToken?: boolean;
  /** On a version refusal, the server's PROTOCOL_VERSION, so the tab can tell which
   *  side is out of date. */
  protocolVersion?: number;
  /** Why pairing was refused. Shown as-is by pre-v3 tabs; a v3 tab shows its own
   *  fixed text instead (before the handshake completes the sender is unverified). */
  reason?: string;
}

/** Server -> app: a tool invocation to run against the store. */
export interface CommandMessage {
  type: "command";
  requestId: string;
  command: CommandType;
  params: Record<string, unknown>;
}

/** App -> server: the correlated result of a CommandMessage. */
export interface ResponseMessage {
  type: "response";
  requestId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

/** Server -> app: sent when this tab is being unbound because another tab claimed
 *  the connection, so the app can show an honest "disconnected" status. */
export interface SupersededMessage {
  type: "superseded";
  reason: string;
}

/** Messages the app may send to the server. */
export type BridgeClientMessage = HelloMessage | AuthMessage | ResponseMessage;
/** Messages the server may send to the app. */
export type BridgeServerMessage = ChallengeMessage | HelloAck | CommandMessage | SupersededMessage;

// ---------------------------------------------------------------------------
// Tool parameter shapes (documented contract; validated on both ends).
// ---------------------------------------------------------------------------
export interface AddDeviceParams {
  /** Template identity to instantiate — get one from `search_templates`. */
  templateId: string;
  /** Optional custom label; defaults to the template's name. */
  label?: string;
  /** Canvas position; defaults to a free spot near origin when omitted. */
  x?: number;
  y?: number;
}

export interface SetDevicePropertyParams {
  nodeId: string;
  /** Only keys in SAFE_DEVICE_FIELDS are applied; anything else is rejected. */
  properties: Record<string, string | number | boolean>;
}

export interface ConnectDevicesParams {
  sourceNodeId: string;
  sourcePortId: string;
  sourceFace?: PortFace;
  targetNodeId: string;
  targetPortId: string;
  targetFace?: PortFace;
}

export interface GetDeviceParams {
  nodeId: string;
}

export interface SearchTemplatesParams {
  query: string;
  limit?: number;
}

export interface DeleteDeviceParams {
  nodeId: string;
}

export interface MoveDeviceParams {
  nodeId: string;
  /** New position in the SAME coordinate space get_device/get_schematic report for
   *  this device: canvas coordinates for a top-level device, or coordinates relative
   *  to its room/rack when the device has a parentId. Does not change containment. */
  x: number;
  y: number;
}

export interface DeleteConnectionParams {
  /** The connection (edge) id from get_schematic / connect_devices. */
  connectionId: string;
}

export interface AddDevicesParams {
  /** Devices to add in one call; each is added independently (best-effort). */
  devices: AddDeviceParams[];
}

export interface ConnectDevicesBatchParams {
  /** Connections to make in one call; each is attempted independently in array
   *  order (best-effort), so an earlier connection can affect a later one. */
  connections: ConnectDevicesParams[];
}

export interface CreateRoomParams {
  /** The room's name, shown on the canvas. */
  label: string;
  /** Room top-left position in canvas coordinates. */
  x: number;
  y: number;
  /** Optional room size; both are required together when given. Defaults to
   *  400x300. Minimums mirror the editor: width >= 200, height >= 150. */
  width?: number;
  height?: number;
}

export interface PlaceDeviceInRoomParams {
  /** The device to place inside the room. */
  deviceId: string;
  /** The target room (container) id from get_schematic / create_room. */
  roomId: string;
  /** Position relative to the room's top-left corner; defaults to (16,16). The
   *  device's center must land inside the room or the call fails (nothing changes). */
  x?: number;
  y?: number;
}

export interface MoveRoomParams {
  /** The room id, from get_schematic / create_room. */
  roomId: string;
  /** New top-left position in the SAME coordinate space get_schematic reports for
   *  this room: canvas coordinates, or coordinates relative to the parent room when
   *  the room is nested. Snapped to the grid. Children travel with the room (their
   *  positions are room-relative and unchanged). */
  x: number;
  y: number;
}

export interface ResizeRoomParams {
  /** The room id, from get_schematic / create_room. */
  roomId: string;
  /** New width; both dimensions are required (a resize always sets both).
   *  Minimums mirror the editor's room resizer: 200x150. */
  width: number;
  /** New height; see width. */
  height: number;
}

export interface DeleteRoomParams {
  /** The room id, from get_schematic / create_room. */
  roomId: string;
  /** The two UI menu semantics: "keep-children" — Delete Room: the room goes, its
   *  contents survive, released at absolute canvas positions. "with-children" —
   *  Delete Room & Contents: everything nested inside is deleted with the room. */
  mode: "keep-children" | "with-children";
}

export interface RenameRoomParams {
  /** The room id, from get_schematic / create_room. */
  roomId: string;
  /** New name, trimmed on the way in (same semantics as the in-editor rename). */
  label: string;
}

export interface SetRoomLockParams {
  /** The room id, from get_schematic / create_room. */
  roomId: string;
  /** true locks the room, false unlocks it. Refused unless the user has turned on
   *  "Let the assistant change locked rooms". */
  locked: boolean;
}

export interface AddNoteParams {
  /** Plain text for the note card. It is HTML-escaped on the way in (the note
   *  renders as HTML), so it always shows literally; newlines become line breaks. */
  text: string;
  /** Note top-left position in canvas coordinates. */
  x: number;
  y: number;
}

export interface ListSlotCardsParams {
  /** The modular device (chassis) whose slot you want cards for. */
  deviceId: string;
  /** A slot id from get_device's `slots`. */
  slotId: string;
}

export interface InstallCardParams {
  /** The modular device (chassis) to install the card into. */
  deviceId: string;
  /** The (empty) slot's id, from get_device's `slots`. */
  slotId: string;
  /** A card templateId from list_slot_cards. Its slot family must match the slot's. */
  cardTemplateId: string;
}

export interface RemoveCardParams {
  /** The modular device (chassis) to remove a card from. */
  deviceId: string;
  /** The (filled) slot's id, from get_device's `slots`. */
  slotId: string;
}

export interface CreateRackParams {
  /** Display name for the rack. Defaults to "Rack". */
  label?: string;
  /** Rack height in rack units. Clamped to the editor's range [2, 60]. Default 42. */
  heightU?: number;
  /** One of RACK_TYPES. Default "floor-19". */
  rackType?: string;
  /** Rack depth in mm. Clamped to the editor's range [100, 2000]. Default 600. */
  depthMm?: number;
  /** Target rack-elevation page id (from list_racks). When omitted, a new rack page
   *  is created and the rack is added to it. */
  pageId?: string;
  /** Name for the new rack page, used only when `pageId` is omitted. Default
   *  "Rack Elevation". */
  pageLabel?: string;
}

export interface PlaceDeviceInRackParams {
  /** The device (from get_schematic) to mount in the rack. */
  deviceId: string;
  /** The target rack's id, from list_racks. Its page is derived from this id. */
  rackId: string;
  /** Bottom U position (1-based, counted from the bottom). The device's height in U
   *  is inferred from its dimensions; the call fails if the span is occupied or out of
   *  the rack's bounds. */
  uPosition: number;
  /** Which face to mount on; defaults to "front". "rear" is rejected on 2-post racks. */
  face?: "front" | "rear";
}

export interface RemoveDeviceFromRackParams {
  /** The placement id to remove, from list_racks. The device itself stays on the
   *  schematic — only its rack placement is removed. */
  placementId: string;
}

export interface UpdateNoteParams {
  /** The note id, from get_schematic's `notes`. */
  noteId: string;
  /** New plain text for the note. HTML-escaped on the way in (the note renders as
   *  HTML), so it always shows literally; newlines become line breaks. Replaces the
   *  note's content (a note with rich editor formatting becomes plain text). */
  text: string;
}

export interface DeleteNoteParams {
  /** The note id to delete, from get_schematic's `notes`. */
  noteId: string;
}

export interface InstallCardBatchParams {
  /** Cards to install in one call; each is attempted independently in array order
   *  (best-effort). Order matters: installing a card that itself adds sub-slots can make
   *  a later install into one of those sub-slots valid, and two installs targeting the
   *  same slot leave only the first applied (the second fails — the slot is now filled). */
  installs: InstallCardParams[];
}

export interface PlaceDeviceInRackBatchParams {
  /** Placements to make in one call; each is attempted independently in array order
   *  (best-effort), so an earlier placement can affect a later one (it consumes the U
   *  span / half-rack side, and a device already placed by an earlier item is rejected
   *  by a later one). */
  placements: PlaceDeviceInRackParams[];
}

// ---------------------------------------------------------------------------
// Device-property whitelist. Each safe field maps to the store action that
// applies it correctly. Fields with port/edge/structural invariants are
// deliberately ABSENT and rejected (deferred to Ship 2), so the bridge can
// never corrupt a drawing through a blind merge.
// ---------------------------------------------------------------------------
export type SafeFieldKind = "label" | "shortName" | "patch";

export const SAFE_DEVICE_FIELDS: Record<string, SafeFieldKind> = {
  label: "label",
  shortName: "shortName",
  hostname: "patch",
  color: "patch",
  headerColor: "patch",
  manufacturer: "patch",
  modelNumber: "patch",
  referenceUrl: "patch",
  category: "patch",
  note: "patch",
  serialNumber: "patch",
  voltage: "patch",
  powerDrawW: "patch",
  powerCapacityW: "patch",
  thermalBtuh: "patch",
  poeBudgetW: "patch",
  poeDrawW: "patch",
  unitCost: "patch",
  heightMm: "patch",
  widthMm: "patch",
  depthMm: "patch",
  weightKg: "patch",
  isSpare: "patch",
  isVenueProvided: "patch",
  useShortName: "patch",
  wrapLabel: "patch",
};

/** Connection fields the AI bridge may edit (all optional; an empty string clears a text
 *  field, except cableId, which is never blank). */
export const CONNECTION_STRING_PROPS = ["cableId", "label", "sourceLabel", "targetLabel", "cableLength"] as const;
export const CONNECTION_BOOL_PROPS = ["hideLabel", "hideCableId"] as const;

export interface ConnectionPropertyUpdate {
  /** The connection (edge) id. For a stubbed connection either leg's id works. */
  connectionId: string;
  properties: Record<string, string | boolean>;
}

export interface SetConnectionPropertiesParams {
  updates: ConnectionPropertyUpdate[];
}

/** Screenshot size limits (longest side of the returned bitmap, px). Kept small by
 *  default: the image goes straight into a model's context. */
export const SCREENSHOT_DEFAULT_MAX_SIZE = 1600;
export const SCREENSHOT_MIN_SIZE = 256;
export const SCREENSHOT_MAX_SIZE = 4096;

export interface CaptureScreenshotParams {
  /** "all" (default) fits everything on the canvas; "view" is what the user's canvas shows
   *  right now; "nodes" fits the given nodeIds (devices, rooms or notes). */
  scope?: "all" | "view" | "nodes";
  /** Required when scope is "nodes". */
  nodeIds?: string[];
  /** Longest side of the returned image in px (default SCREENSHOT_DEFAULT_MAX_SIZE). */
  maxSize?: number;
}

/** What the app returns for capture_screenshot. The MCP server turns `image` into an
 *  MCP image content block and reports the rest as text. */
export interface CaptureScreenshotResult {
  image: { mimeType: "image/png"; data: string };
  width: number;
  height: number;
  scope: "all" | "view" | "nodes";
  /** Flow-coordinate region captured (before padding), for follow-up zooms. */
  region: { x: number; y: number; width: number; height: number };
  nodeCount: number;
  /** Set when text is likely too small to read at this size. */
  hint?: string;
}

/** Per-command bridge timeouts that differ from the default (rendering a big
 *  schematic to an image can take a while). */
export const COMMAND_TIMEOUT_MS: Partial<Record<CommandType, number>> = {
  capture_screenshot: 60000,
};

/** The app gives up on a screenshot (and puts the canvas back) before the server's
 *  timeout above, so the assistant gets the reason rather than a bare timeout. */
export const SCREENSHOT_TIMEOUT_MS = 45000;

export interface StubConnectionsParams {
  /** Connection ids to convert into stub tags (one undo step for the batch). */
  connectionIds: string[];
}

export interface SetCableIdFormatParams {
  /** "type-prefix" = a letter per signal type (E001, V001); "sequential" = one running number (C001). */
  scheme?: "sequential" | "type-prefix";
  /** Zero-padded digits, 1–6. */
  digits?: number;
  /** Per-signal-type prefix overrides; an empty string clears that override. */
  prefixes?: Record<string, string>;
  /** Prefix for sequential naming. */
  sequentialPrefix?: string;
}
