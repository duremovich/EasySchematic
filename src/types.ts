import type { Node, Edge } from "@xyflow/react";
import type { CustomTypeDefs } from "./customTypes/model";

/** Connector types defined in code. Tables keyed by this stay exhaustive, so adding a
 *  built-in forces every entry; everything else uses the wide `ConnectorType`. */
export type BuiltinConnectorType =
  | "bnc" | "hd-bnc" | "hdmi" | "displayport" | "vga"
  | "xlr-3" | "xlr-4" | "xlr-5" | "trs-quarter" | "ts-quarter" | "trs-eighth" | "combo-xlr-trs"
  | "rj45" | "ethercon" | "sfp" | "lc" | "sc" | "st"
  | "usb-a" | "usb-b" | "usb-c"
  | "db7w2" | "db9" | "db15" | "db25" | "din-5" | "phoenix" | "terminal-block" | "powercon" | "edison" | "iec" | "iec-c5" | "iec-c7" | "iec-c15" | "iec-c20"
  | "schuko" | "french-power" | "europlug" | "uk-power"
  | "cee17-16a-1p-230v" | "cee17-32a-1p-230v" | "cee17-63a-1p-230v" | "cee17-125a-1p-230v" | "cee17-16a-3p-400v" | "cee17-32a-3p-400v" | "cee17-63a-3p-400v" | "cee17-125a-3p-400v"
  | "sc32" | "pa-com-8"
  | "speakon" | "socapex" | "multipin" | "rca" | "toslink" | "barrel"
  | "banana" | "binding-post" | "binding-post-banana" | "dvi" | "mini-xlr" | "opticalcon"
  | "l5-20" | "l6-20" | "l6-30" | "l21-30" | "cam-lok" | "powercon-true1"
  | "qsfp" | "qsfp28" | "qsfp-dd" | "mpo" | "digilink" | "pcie-6pin"
  | "mini-din-4" | "mini-din-7" | "mini-din-8"
  | "mini-hdmi" | "micro-hdmi" | "mini-displayport"
  | "rj11" | "rj12" | "usb-mini" | "usb-micro" | "trs-2.5mm"
  | "reverse-tnc" | "sma" | "db37"
  | "d-tap" | "v-mount" | "f-connector"
  | "lemo-2pin" | "lemo-4pin" | "lemo-5pin" | "kycon-4pin"
  | "wireless"
  | "solder-cup" | "punch-down-110" | "punch-down-66" | "krone-idc" | "d-hole-insert"
  | "none" | "other";

/** Any connector id: a built-in, or a community / user type the registry knows (or not).
 *  Look its label, cable, gender and mating up through `typeRegistry`. */
export type ConnectorType = BuiltinConnectorType | (string & {});

export interface PortNetworkConfig {
  ip?: string;
  subnetMask?: string;
  gateway?: string;
  vlan?: number;
  dhcp?: boolean;
}

export interface DhcpServerConfig {
  enabled: boolean;
  rangeStart?: string;   // e.g. "192.168.1.100"
  rangeEnd?: string;     // e.g. "192.168.1.200"
  subnetMask?: string;   // e.g. "255.255.255.0"
  gateway?: string;      // e.g. "192.168.1.1"
}

export interface PortCapabilities {
  maxResolution?: string;
  maxFrameRate?: number;
  maxBitDepth?: number;
  colorSpaces?: string[];
}

export interface PortActiveConfig {
  resolution?: string;
  frameRate?: number;
  bitDepth?: number;
  colorSpace?: string;
}

/** Signal types defined in code. Tables keyed by this stay exhaustive, so adding a
 *  built-in forces every entry; everything else uses the wide `SignalType`. */
export type BuiltinSignalType =
  | "sdi"
  | "hdmi"
  | "ndi"
  | "dante"
  | "avb"
  | "analog-audio"
  | "speaker-level"
  | "bluetooth"
  | "aes"
  | "dmx"
  | "madi"
  | "usb"
  | "ethernet"
  | "fiber"
  | "displayport"
  | "hdbaset"
  | "srt"
  | "genlock"
  | "gpio"
  | "contact-closure"
  | "rs422"
  | "rs485"
  | "serial"
  | "thunderbolt"
  | "composite"
  | "s-video"
  | "vga"
  | "dvi"
  | "power"
  | "power-l1"
  | "power-l2"
  | "power-l3"
  | "power-neutral"
  | "power-ground"
  | "midi"
  | "tally"
  | "spdif"
  | "adat"
  | "ultranet"
  | "aes50"
  | "stageconnect"
  | "wordclock"
  | "aes67"
  | "ydif"
  | "rf"
  | "st2110"
  | "artnet"
  | "sacn"
  | "ir"
  | "timecode"
  | "gigaace"
  | "dx5"
  | "slink"
  | "soundgrid"
  | "fibreace"
  | "dsnake"
  | "dxlink"
  | "gps"
  | "dars"
  | "rtmp"
  | "rtsp"
  | "mpeg-ts"
  | "component-video"
  | "digilink"
  | "ebus"
  | "control-voltage"
  | "extron-exp"
  | "pots"
  | "blu-link"
  | "cresnet"
  | "nlight"
  | "dcp"
  | "sensor"
  | "custom";

/** Any signal id: a built-in, or a community / user type the registry knows (or not).
 *  Look its label, color, group and cable up through `typeRegistry`. */
export type SignalType = BuiltinSignalType | (string & {});

export type LineStyle = "solid" | "dashed" | "dotted" | "dash-dot";

export const LINE_STYLE_LABELS: Record<LineStyle, string> = {
  solid: "Solid",
  dashed: "Dashed",
  dotted: "Dotted",
  "dash-dot": "Dash-Dot",
};

export const LINE_STYLE_DASHARRAY: Record<LineStyle, string | undefined> = {
  solid: undefined,
  dashed: "8 4",
  dotted: "2 4",
  "dash-dot": "8 4 2 4",
};

export type PortDirection = "input" | "output" | "bidirectional" | "passthrough";

export type Gender = "male" | "female";

export interface Port {
  id: string;
  label: string;
  signalType: SignalType;
  direction: PortDirection;
  /** When true, this port's effective signal type is inherited from the connected edge at
   *  runtime (via effectiveSignalType). Used for passthrough ports where the signal is not
   *  fixed at design time. signalType is stored as "custom" as a placeholder. */
  inheritsSignal?: boolean;
  section?: string;
  connectorType?: ConnectorType;
  /** Connector gender override. Omit to derive from connector + direction convention. */
  gender?: Gender;
  /** For passthrough ports: rear-face connector type (the field-termination side). */
  rearConnectorType?: ConnectorType;
  /** For passthrough ports: rear-face gender override. */
  rearGender?: Gender;
  /** For passthrough ports: front-face connector type (the patch side). */
  frontConnectorType?: ConnectorType;
  /** For passthrough ports: front-face gender override. */
  frontGender?: Gender;
  /** ID of another passthrough port in the same device that this port is normalled to.
   *  Set on the source (top) circuit only — see src/normalling.ts. */
  normalledTo?: string;
  /** Normalling type. Only meaningful when normalledTo is set. */
  normalling?: "full" | "half" | "none";
  capabilities?: PortCapabilities;
  networkConfig?: PortNetworkConfig;
  addressable?: boolean;
  activeConfig?: PortActiveConfig;
  isMulticable?: boolean;
  channelCount?: number;
  /** When true, this port accepts multiple connections (e.g. SRT receiver, wireless mic RX, custom logical signals). */
  multiConnect?: boolean;
  /** When true, this port attaches directly to the connected device (no separate cable needed in pack list) */
  directAttach?: boolean;
  /** When true, port renders on the opposite side of the device (input on right, output on left) */
  flipped?: boolean;
  /** Ports on the same device sharing this value are mutually exclusive — physically separate
   *  jacks on one signal path, only one usable at a time (e.g. a front-panel input that overrides
   *  the rear one). Purely advisory: connecting two of them warns, never blocks (#414). */
  exclusiveGroup?: string;
  notes?: string;
  /** PoE power draw in watts for this port (consumed when powered by switch) */
  poeDrawW?: number;
  /** USB-C Power Delivery watts this port can DELIVER (source side — charger, dock, laptop).
   *  Per-port, not a shared device budget: unlike PoE, USB-C doesn't pool power across ports. */
  usbcPowerSourceW?: number;
  /** USB-C Power Delivery watts this port CONSUMES (sink side — bus-powered device). */
  usbcPowerDrawW?: number;
  /** Link speed for network ports */
  linkSpeed?: string;
  /** Stable link back to the template port this was cloned from — used for template-sync reconciliation. */
  templatePortId?: string;
}

export interface SlotDefinition {
  id: string;
  label: string;               // "Slot 1", "VFC Slot A"
  slotFamily: string;           // e.g. "disguise-vfc", "yamaha-my"
  defaultCardId?: string;       // pre-populated when placed on canvas
  /** When true, an empty instance of this slot is hidden on the canvas node.
   *  Default false — preserves the existing "(empty)" rendering for active expansion slots.
   *  Set true on storage-media slots (SD card bays etc.) where empty rows would be visual noise. */
  hideWhenEmpty?: boolean;
  /** Set on the entries Save as Template writes for a card's sub-slot (id `parent/child`):
   *  not a chassis slot, but the card that sub-slot held when the device was saved (#422).
   *  Only user templates carry these — see slotDefinitions.ts. */
  nestedOverride?: boolean;
}

export interface InstalledSlot {
  slotId: string;
  label: string;
  slotFamily?: string;          // denormalized for UI card lookup (especially nested slots)
  parentSlotId?: string;        // links to parent slot for nested cards (e.g. SFP in a network module)
  cardTemplateId?: string;      // undefined = empty slot
  cardLabel?: string;           // denormalized for display/pack list
  cardManufacturer?: string;
  cardModelNumber?: string;
  cardUnitCost?: number;
  /** Denormalized from SlotDefinition.hideWhenEmpty so the canvas renderer doesn't have
   *  to walk the template tree on every paint. */
  hideWhenEmpty?: boolean;
  /** User toggle (per instance) to hide this slot's empty-bay row on the canvas, the way
   *  a port can be hidden. Distinct from the template-derived hideWhenEmpty. (#211) */
  hidden?: boolean;
  portIds: string[];            // tracks which ports in device.ports belong to this slot
}

export interface DeviceData {
  [key: string]: unknown;
  label: string;
  /** Short alternative name (e.g. "HDC-5500" instead of "Sony HDC-5500 Studio Camera").
   *  Initialized from template.shortName at placement; editable per-instance. */
  shortName?: string;
  /** Per-instance override for using shortName on this device.
   *  undefined = inherit SchematicFile.useShortNames (which itself defaults false). */
  useShortName?: boolean;
  /** Per-instance override for wrapping the device label across multiple lines.
   *  undefined = inherit SchematicFile.wrapDeviceLabels. */
  wrapLabel?: boolean;
  hostname?: string;
  deviceType: string;
  ports: Port[];
  /** Device exists in the project (BOQ, pack list, racks, patch view) but is not rendered
   *  on the schematic canvas and is excluded from routing/overlap. v1: patch panels only,
   *  created from the Patch Panels page. Paired with node.hidden = true (React Flow). */
  offCanvas?: boolean;
  /** Patch panels: signal goes in at the front and out at the rear, instead of the default
   *  rear in / front out. Changes how the Patch Bay, strips and schedules read, never what
   *  is connected (#238). */
  patchFlipped?: boolean;
  color?: string;
  /** Custom header background color (#9) */
  headerColor?: string;
  /** Original template label — present while device participates in auto-numbering.
   *  Cleared when the user gives the device a custom name. */
  baseLabel?: string;
  /** Permanent template identity — what the device *is* (e.g. "BMD SDI→HDMI").
   *  Never cleared on rename. Used for pack list grouping. */
  model?: string;
  templateId?: string;
  templateVersion?: number;
  manufacturer?: string;
  modelNumber?: string;
  /** Manufacturer spec sheet / product page URL — inherited from the source template but editable per-device */
  referenceUrl?: string;
  /** Device category (e.g. "video", "audio") — meaningful for custom templates and community submissions */
  category?: string;
  showAllPorts?: boolean;
  hiddenPorts?: string[];
  /** Per-device "show only connected ports" toggle (#135). When true, ports with no
   *  active connection are hidden from this device's canvas rendering (stubbed
   *  connections count as connected). Independent of — and OR-combined with — the
   *  global SchematicFile.hideUnconnectedPorts view setting. Display-only: reports and
   *  routing are unaffected. */
  showOnlyConnectedPorts?: boolean;
  /** Size the canvas box to fit its port labels instead of the standard 144 px (#418).
   *  A live mode, not a stored width: the device re-fits whenever its labels change.
   *  Stamped on every newly placed device; devices from files saved before it existed
   *  stay standard width until the user opts in (device menu > Fit Width to Labels). */
  fitWidth?: boolean;
  dhcpServer?: DhcpServerConfig;
  isCableAccessory?: boolean;
  integratedWithCable?: boolean;
  slots?: InstalledSlot[];
  powerDrawW?: number;
  /** Total supply/output capacity in watts — power distribution, company switches, power supplies */
  powerCapacityW?: number;
  voltage?: string;
  /** Thermal load in BTU/h for HVAC sizing; auto-derived from powerDrawW × 3.412 if omitted */
  thermalBtuh?: number;
  /** PoE budget in watts (for network switches — power this device *supplies* over PoE) */
  poeBudgetW?: number;
  /** PoE draw in watts (power this device *consumes* over PoE, e.g. a camera or AP) */
  poeDrawW?: number;
  /** Unit cost in dollars (optional, for BOM/quoting) */
  unitCost?: number;
  /** Per-instance serial number, carried into the pack list / device report (#P2-025) */
  serialNumber?: string;
  /** Free-text device-level note, carried into the pack list / device report (#P2-032) */
  note?: string;
  /** Marks this device as a (cold) spare — flagged in reports, not part of the active signal path (#P2-014) */
  isSpare?: boolean;
  /** Where this device is coming from — own stock, being procured, or another contractor (#P2-028) */
  procurementSource?: "stock" | "procuring" | "contractor";
  isVenueProvided?: boolean;
  /** Physical height in millimeters — reserved for future rack management */
  heightMm?: number;
  /** Physical width in millimeters — reserved for future rack management */
  widthMm?: number;
  /** Physical depth in millimeters — reserved for future rack management */
  depthMm?: number;
  /** Device weight in kilograms — reserved for future rack management */
  weightKg?: number;
  /** Optional rack-form override — when set, bypasses the size heuristic in `inferRackForm`.
   *  Use for edge cases (e.g., desktop unit with optional rack ears, oddly-sized half-rack gear). */
  rackForm?: "full" | "half" | "shelf-only";
  /** Adapter visibility override — only meaningful for deviceType "adapter" */
  adapterVisibility?: "default" | "force-show" | "force-hide";
  /** User-customizable auxiliary data rows. Each row carries its own slot (header vs
   *  footer) and text; blank text entries within a slot render as separator gaps. */
  auxiliaryData?: AuxRow[];
  /** Search terms used to find this device in the library; editable per-placement so
   *  improved terms can ride the "save as template" submission flow. */
  searchTerms?: string[];
  /** Custom face-plate connector layout (overrides auto-layout) */
  facePlateLayout?: FacePlateLayout;
}

/** One row of auxiliary data shown on a device node. */
export interface AuxRow {
  /** Display text — may contain `{{token}}` placeholders (e.g. `{{modelNumber}}`). */
  text: string;
  /** Whether the row renders above the ports (header) or below them (footer).
   *  Defaults to "footer" when omitted. */
  position?: "header" | "footer";
}

export interface FacePlateLayout {
  positions: Record<string, { x: number; y: number }>;
  labels?: FacePlateLabel[];
  /** Custom device label position and size (defaults to top-center) */
  deviceLabel?: { x: number; y: number; fontSize?: number };
}

export interface FacePlateLabel {
  id: string;
  text: string;
  x: number; // 0-100 percentage
  y: number; // 0-100 percentage
}

export type DeviceNode = Node<DeviceData, "device">;

export interface RoomData {
  [key: string]: unknown;
  label: string;
  color?: string;
  borderColor?: string;
  borderStyle?: "dashed" | "solid" | "dotted";
  labelSize?: number;
  locked?: boolean;
  isEquipmentRack?: boolean;
  linkedRackPageId?: string;
  linkedRackId?: string;
  /** Fill opacity in percent, 0 to 100 (#497). Unset keeps the standard tint (see roomFill.ts). */
  fillOpacity?: number;
}

export type RoomNode = Node<RoomData, "room">;

export interface NoteData {
  [key: string]: unknown;
  /** HTML content from contentEditable */
  html: string;
  /** Background color for the note card (#P3-013). Defaults to the standard yellow note style. */
  color?: string;
  /** Layer order (#495): behind cables, or in front of everything. Unset is level with devices. */
  layer?: "back" | "front";
}

export type NoteNode = Node<NoteData, "note">;

/** A picture behind the devices and cables (#186). */
export interface CanvasImageData {
  [key: string]: unknown;
  /** Which picture; see canvasImages.ts for where it is kept. */
  imageId: string;
  /** The picture itself, as a data URL. Only in saved files and cloud copies. */
  src?: string;
  /** Name of the file it came from. */
  name?: string;
  /** In percent, 10 to 100. Unset is 100. */
  opacity?: number;
  /** Can't be moved, resized or selected, so the canvas works as if it weren't there. */
  locked?: boolean;
}

export type ImageNode = Node<CanvasImageData, "image">;

/** Which name an off-page continuation box carries; "short" falls back to the device name. */
export type ContinuationName = "device" | "short";

export interface AnnotationData {
  [key: string]: unknown;
  /** Shape type for the annotation (#24) */
  shape: "rectangle" | "ellipse" | "circle" | "diamond" | "triangle";
  /** Fill color */
  color?: string;
  /** Border color */
  borderColor?: string;
  /** Optional text label */
  label?: string;
  /** Font size for the label in px */
  fontSize?: number;
}

export type AnnotationNode = Node<AnnotationData, "annotation">;

export interface StubLabelData {
  [key: string]: unknown;
  /** Signal type — controls border color, matches the linked connection */
  signalType: SignalType;
  /** Shared with the partner stub node + both stub-leg edges. Identifies one logical cable. */
  linkedConnectionId: string;
  /** Which end of the logical connection this stub represents */
  side: "source" | "target";
  /** When true, prefix the label text with the direction arrow (per-stub override; falls back to global setting) */
  showArrow?: boolean;
  /** When true, append [PortName] to the label text (per-stub override; falls back to global setting) */
  showPort?: boolean;
  /** When true, append (RoomName) to the label text (per-stub override; falls back to global setting) */
  showRoom?: boolean;
  /** When/whether to append page number (per-stub override; falls back to global setting) */
  pageMode?: StubLabelPageMode;
  /** What this tag prints — the full destination description, or the cable ID alone.
   *  Undefined = "full", so every schematic saved before #270 reads back unchanged. */
  labelMode?: StubLabelMode;
  /** True once one-shot auto-placement has aligned this stub with its port. Skips the
   *  align-Y / clear-overlap pass on every subsequent mount so user-dragged positions
   *  survive page refresh. New stubs from convertEdgeToStubs get auto-placed once and
   *  flipped to true; legacy stubs are flipped true wholesale by the v33→v34 migration. */
  placed?: boolean;
  /** True once the user has dragged this stub to a custom position. Such stubs are NOT
   *  auto-re-placed when their device moves (the user's placement wins); cleared by
   *  "Reset Route" so the stub re-anchors to its port. (#182) */
  userMoved?: boolean;
}

export type StubLabelNode = Node<StubLabelData, "stub-label">;

/** A free-text "stub" attached to a SINGLE device port (#196). Unlike a stub-label,
 *  it is NOT backed by any real connection — there is no edge and no linkedConnectionId,
 *  so it never appears in cable/pack/network reports and does not count a port as
 *  "connected". Used to note things like "Client LAN" on a port without drawing a device
 *  for the far end. The node draws its own short leader line to the anchor port. */
export interface TextStubData {
  [key: string]: unknown;
  /** Free text the user types (e.g. "Client LAN"). */
  text: string;
  /** Signal type of the anchored port — drives the border/leader colour only. */
  signalType: SignalType;
  /** The device this text stub is attached to. */
  anchorNodeId: string;
  /** The base port id (not the -in/-out/-rear/-front handle) this stub annotates. */
  anchorPortId: string;
  /** Which side of the label box faces the device ("l" = device is to the left of the
   *  box, "r" = device is to the right). Mirrors defaultStubPlacement's handle. */
  side: "l" | "r";
  /** True once one-shot auto-placement has aligned the box with its port (see StubLabelData.placed). */
  placed?: boolean;
  /** True once the user has dragged the box; suppresses auto-re-placement on device moves. */
  userMoved?: boolean;
}

export type TextStubNode = Node<TextStubData, "text-stub">;

export interface WaypointData {
  [key: string]: unknown;
  /** The connection edge this waypoint belongs to, or `bundle:<id>` for a trunk handle. */
  edgeId: string;
  /** Position within the edge's manualWaypoints array (among the trunk's handles for a
   *  trunk handle, not counting the break-in). */
  index: number;
  /** Set on a handle on a bundle's shared trunk (#399): it mirrors one inner point of that
   *  bundle's trunkWaypoints and no connection's manualWaypoints. */
  bundleId?: string;
}

export type WaypointNode = Node<WaypointData, "waypoint">;

/** A bundle's break-in / break-out junction. POSITION ANCHOR only — no edges attach to it.
 *  Each bundle owns exactly two (role "in" = where members gather into the trunk, role "out"
 *  = where they fan back out). The router reads these positions as the comb's entry/exit
 *  (in place of the auto-computed computeBundleTrunk). Members stay single source→target
 *  connections, so the per-cable / schedule-row count is unaffected. */
export interface BundleJunctionData {
  [key: string]: unknown;
  /** The bundle this junction anchors. Matches each member connection's data.bundleId
   *  and the BundleMeta.id key. */
  bundleId: string;
  /** Which end of the trunk this anchor controls. */
  role: "in" | "out";
  /** True once the user has dragged it. Until then the heal pass may reposition it from
   *  member device geometry (sticky-after-drag, mirroring StubLabelData.placed). */
  placed?: boolean;
}

export type BundleJunctionNode = Node<BundleJunctionData, "bundle-junction">;

export type SchematicNode = DeviceNode | RoomNode | NoteNode | ImageNode | AnnotationNode | StubLabelNode | TextStubNode | WaypointNode | BundleJunctionNode;

/** One intermediate patch-panel hop on a connection's physical path (source → target order).
 *  The panel is a real device node (deviceType "patch-panel"), possibly off-canvas. */
export interface PatchHop {
  panelNodeId: string;
  /** Passthrough port id on that panel. */
  portId: string;
}

/** Per-segment user overrides for a patched connection. Index i = physical segment i
 *  (0 = source-side). Cleared wholesale whenever patchHops change (indices would shift). */
export interface PatchSegmentOverride {
  label?: string;
  cableLength?: string;
}

export interface ConnectionData {
  [key: string]: unknown;
  signalType: SignalType;
  manualWaypoints?: { x: number; y: number }[];
  /** When true, manualWaypoints were auto-generated from A* route and can be overwritten on re-route */
  autoRouteWaypoints?: boolean;
  connectorMismatch?: boolean;
  cableId?: string;
  cableLength?: string;
  multicableLabel?: string;
  /** User-defined label displayed on the connection line (#5) */
  label?: string;
  /** Per-end label at the source side. Overrides `label` at the source endpoint. (#114) */
  sourceLabel?: string;
  /** Per-end label at the target side. Overrides `label` at the target endpoint. (#114) */
  targetLabel?: string;
  /** When set, this edge is one half of a logical cable that has been split into two
   *  stub-leg edges connected via stub-label nodes. Both halves share the same id. */
  linkedConnectionId?: string;
  /** Bundle membership — connections sharing a bundleId route along one shared physical
   *  trunk (a snake/multicore) that gathers at one end and fans out at the other. Each
   *  member stays its own cable in the schedule. */
  bundleId?: string;
  /** The handles this connection had before it joined its bundle, with where its two devices were.
   *  They are out of the way while it follows the trunk, and come back when it leaves. */
  unbundledHandles?: {
    points: { x: number; y: number }[];
    from: { x: number; y: number };
    to: { x: number; y: number };
    /** They only froze an auto-routed path (see autoRouteWaypoints). */
    auto?: boolean;
  };
  /** @deprecated v31+: stubs are real nodes now. Kept on the type so the v30→v31 migration can read it. */
  stubbed?: boolean;
  /** @deprecated v31+: replaced by StubLabelNode position. */
  stubSourceEnd?: { x: number; y: number };
  /** @deprecated v31+: replaced by StubLabelNode position. */
  stubTargetEnd?: { x: number; y: number };
  /** @deprecated v31+: migrated to the source-leg edge's manualWaypoints. */
  stubSourceWaypoints?: { x: number; y: number }[];
  /** @deprecated v31+: migrated to the target-leg edge's manualWaypoints. */
  stubTargetWaypoints?: { x: number; y: number }[];
  /** Allow connection between incompatible connector types (#6) */
  allowIncompatible?: boolean;
  /** @deprecated Use hideCableId instead. Migrated in schema v25. */
  hideLabel?: boolean;
  /** Per-edge: hide cable ID label (#61) */
  hideCableId?: boolean;
  /** Per-edge: cable ID endpoint spacing override in pixels (#61) */
  cableIdGap?: number;
  /** Per-edge: cable ID midpoint offset along path in pixels (#61) */
  cableIdMidOffset?: number;
  /** Per-edge: cable ID label display mode override (#61) */
  cableIdLabelMode?: "endpoint" | "midpoint";
  /** @deprecated v31+: moved to StubLabelData.showPort. */
  stubLabelShowPort?: boolean;
  /** @deprecated v31+: moved to StubLabelData.pageMode. */
  stubLabelPageMode?: StubLabelPageMode;
  /** Edge represents a direct physical attachment, not a separate cable */
  directAttach?: boolean;
  /** Visual line style — solid (default), dashed, dotted, or dash-dot */
  lineStyle?: LineStyle;
  /** Per-connection drawn line width in px, 1–8 (#415). Absent = the default 2px. Purely
   *  visual — routing never reads it. Ignored for direct-attach. See src/lineWidth.ts. */
  strokeWidth?: number;
  /** Per-connection color override (CSS color). Falls back to signal-type color. Ignored for direct-attach. */
  color?: string;
  /** Whether this cable is a patch lead or part of the fixed field / infrastructure install (#P2-019) */
  cableUse?: "patch" | "field";
  /** Conductor gauge in AWG — free text to allow values like "12", "18", "2/0" (#P2-015) */
  gaugeAwg?: string;
  /** Alternate / contractor name for this cable, shown alongside the internal cable ID (#P2-023) */
  cableAlias?: string;
  /** Free-text note about this cable, edited and reported in the Cable Schedule. */
  notes?: string;
  /** Marks the cable as tested / certified (#P2-031) */
  tested?: boolean;
  /** ISO date (YYYY-MM-DD) the cable was tested / certified (#P2-031) */
  testedDate?: string;
  /** Intermediate patch-panel hops (source → target). Presence (length > 0) marks the
   *  connection as "patched": schedules expand it into hops.length+1 physical cables
   *  with suffix IDs (E001 → E001-A/-B/…). The canvas edge itself is untouched. */
  patchHops?: PatchHop[];
  /** Sparse per-segment overrides, parallel to the segment list (patchHops.length + 1). */
  patchSegments?: PatchSegmentOverride[];
}

export type ConnectionEdge = Edge<ConnectionData>;

export interface DeviceTemplate {
  id?: string;
  version?: number;
  deviceType: string;
  category?: string;
  label: string;
  /** Optional short name (e.g. model number without manufacturer prefix). When the
   *  schematic's "use short names" setting is on, this is shown instead of label. */
  shortName?: string;
  hostname?: string;
  ports: Port[];
  color?: string;
  /** Header bar color saved with the template. A device placed from this template takes it
   *  ahead of the project override and the app preference (#354). Absent means "no opinion",
   *  so the default settings decide as before. */
  headerColor?: string;
  searchTerms?: string[];
  manufacturer?: string;
  modelNumber?: string;
  imageUrl?: string;
  referenceUrl?: string;
  slots?: SlotDefinition[];
  slotFamily?: string;           // only set on expansion card templates
  powerDrawW?: number;           // Max power consumption in watts
  powerCapacityW?: number;       // Total supply/output capacity in watts (power distribution, company switches, power supplies)
  voltage?: string;              // Informational: "100-240V", "208V", "120V"
  thermalBtuh?: number;          // Thermal load in BTU/h for HVAC sizing; auto-derived from powerDrawW × 3.412 if omitted
  isVenueProvided?: boolean;     // Venue-owned gear — excluded from pack list
  poeBudgetW?: number;           // PoE budget in watts (switches/PSEs supplying PoE)
  poeDrawW?: number;             // PoE draw in watts (PDs consuming PoE — cameras, APs, etc.)
  unitCost?: number;             // MSRP / default unit cost in dollars
  heightMm?: number;             // Physical height in millimeters
  widthMm?: number;              // Physical width in millimeters
  depthMm?: number;              // Physical depth in millimeters
  weightKg?: number;             // Device weight in kilograms
  rackForm?: "full" | "half" | "shelf-only"; // Optional override for the size-based rack-form heuristic
  auxiliaryData?: AuxRow[];      // Aux rows shown on the node (each row carries its own header/footer slot)
  facePlateLayout?: FacePlateLayout; // Custom face-plate connector positions
}

export interface CustomTemplateGroup {
  id: string;
  label: string;
  collapsed?: boolean;
}

export interface CustomTemplateMeta {
  groups: CustomTemplateGroup[];
  order: string[];                          // template key (id ?? deviceType) in display order
  groupAssignments: Record<string, string>; // template key -> groupId
}

export interface TemplatePreset {
  ports: Port[];
  hiddenPorts?: string[];
  color?: string;
  /** Header bar color saved with the preset — the most specific saved color there is, so it
   *  outranks the template's own and both default settings (#354). */
  headerColor?: string;
}

export interface OwnedGearItem {
  template: DeviceTemplate;
  quantity: number;
}

export interface OwnedGearFile {
  version: 1;
  ownedGear: OwnedGearItem[];
}

export interface CustomField {
  id: string;
  label: string;
  value: string;
}

export interface TitleBlock {
  showName: string;
  venue: string;
  designer: string;
  engineer: string;
  date: string;
  drawingTitle: string;
  company: string;
  revision: string;
  logo: string;
  customFields: CustomField[];
}

export type CellContentType = "field" | "static" | "logo" | "pageNumber";

export interface TitleBlockCell {
  id: string;
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  content:
    | { type: "field"; field: string }
    | { type: "static"; text: string }
    | { type: "logo" }
    | { type: "pageNumber" };
  fontSize: number;
  fontWeight: "normal" | "bold";
  fontFamily: "sans-serif" | "serif" | "monospace";
  align: "left" | "center" | "right";
  color: string;
}

export interface TitleBlockLayout {
  columns: number[];
  rows: number[];
  cells: TitleBlockCell[];
  widthIn: number;
  heightIn: number;
}

// ── Rack Builder Types ──────────────────────────────────────────────

export type RackType = "floor-19" | "wall-mount" | "desktop" | "open-2post" | "open-4post";

export const RACK_TYPE_LABELS: Record<RackType, string> = {
  "floor-19": "19\" Floor Standing",
  "wall-mount": "Wall Mount",
  "desktop": "Desktop / Tabletop",
  "open-2post": "Open Frame (2-Post)",
  "open-4post": "Open Frame (4-Post)",
};

export interface RackData {
  id: string;
  label: string;
  rackType: RackType;
  /** Rack height in rack units (e.g. 42, 25, 12) */
  heightU: number;
  /** Rack depth in mm (600, 800, 1000, 1200) */
  depthMm: number;
  /** Width class — 19" standard or half-rack */
  widthClass: "19in" | "half";
  /** Position on the rack page canvas */
  position: { x: number; y: number };
  linkedRoomId?: string;
  /** Unit cost of the rack enclosure itself, so it appears as a purchasable line item (#P2-024) */
  unitCost?: number;
}

export interface RackDevicePlacement {
  id: string;
  rackId: string;
  /** Links to the device's node ID in the schematic */
  deviceNodeId: string;
  /** Bottom U position (1-based, bottom-up numbering) */
  uPosition: number;
  /** Which face of the rack the device is mounted on */
  face: "front" | "rear";
  /** For half-rack-width devices mounted in a 19" rack */
  halfRackSide?: "left" | "right";
  /** When set, this device sits on the shelf accessory with that ID; uPosition/face are
   *  inherited from the shelf and `halfRackSide` is ignored. */
  mountedOnShelfId?: string;
  /** Only meaningful when mountedOnShelfId is set: device is laid on its side
   *  (90° rotation around the depth axis). Width and height swap when rendered. */
  rotated?: boolean;
  /** Only meaningful when mountedOnShelfId is set: free-form position on the shelf,
   *  in mm. `x` is offset from the shelf's left inner-rail; `y` is height above the
   *  shelf surface (for stacking). Default {x:0, y:0} when undefined. */
  shelfOffsetMm?: { x: number; y: number };
}

/** A front + rear pair whose summed depth exceeds the rack's internal depth at overlapping U positions. */
export interface RackDepthConflict {
  aId: string;
  bId: string;
  uOverlapStart: number;
  uOverlapEnd: number;
  depthOverhangMm: number;
}

export type RackAccessoryType = "blank-panel" | "vent-panel" | "shelf" | "drawer" | "cable-manager" | "fan-unit";

export const RACK_ACCESSORY_LABELS: Record<RackAccessoryType, string> = {
  "blank-panel": "Blank Panel",
  "vent-panel": "Vent Panel",
  "shelf": "Shelf",
  "drawer": "Drawer",
  "cable-manager": "Cable Manager",
  "fan-unit": "Fan Unit",
};

export interface RackAccessory {
  id: string;
  rackId: string;
  type: RackAccessoryType;
  uPosition: number;
  heightU: number;
  face: "front" | "rear";
  label?: string;
  /** Usable depth for shelf-mounted gear in mm (only meaningful when type === "shelf").
   *  Defaults to ~60% of rack.depthMm when unset. */
  shelfDepthMm?: number;
  /** Set when the MCP bridge auto-created this shelf to hold a shelf-only device; its value
   *  is the id of that original placement. Its PRESENCE marks the shelf as bridge-created AND
   *  not-yet-touched-by-the-user — `remove_device_from_rack` will auto-remove the shelf only
   *  when unracking that exact placement while it is the shelf's sole occupant. Any user edit
   *  (rename/resize/depth/move via `updateRackAccessory`, adding a second device via
   *  `addShelfMountedDevice`, or page duplication) clears this field, so an adopted shelf is
   *  never auto-removed. */
  bridgeCreatedForPlacementId?: string;
}

export interface RackElevationPage {
  id: string;
  label: string;
  type: "rack-elevation";
  racks: RackData[];
  placements: RackDevicePlacement[];
  accessories: RackAccessory[];
}

export interface PrintViewport {
  id: string;
  kind: "rack-front" | "rack-rear" | "rack-side";
  rackRefPageId: string;
  rackRefId: string;
  positionMm: { x: number; y: number };
  sizeMm: { w: number; h: number };
  scale?: number;
  showLabel?: boolean;
  showStats?: boolean;
}

export interface PrintSheetPage {
  id: string;
  label: string;
  type: "print-sheet";
  paperId: string;
  orientation: "landscape" | "portrait";
  customWidthIn?: number;
  customHeightIn?: number;
  viewports: PrintViewport[];
  showTitleBlock: boolean;
}

/** The Patch Panels view page — a single project-wide patch bay tab that renders every
 *  patch-panel device (canvas or off-canvas) with its port occupancy. Pure view state;
 *  panels and patch assignments live on nodes/edges, so deleting the page loses nothing. */
export interface PatchPanelViewPage {
  id: string;
  label: string;
  type: "patch-panel";
}

export type SchematicPage = RackElevationPage | PrintSheetPage | PatchPanelViewPage;

/** Per-bundle metadata. Membership is on each connection's `data.bundleId`; this holds
 *  the label, an optional user-dragged trunk override, and collapse state. */
export interface BundleMeta {
  id: string;
  label?: string;
  /** Optional trunk override (absolute points): break-in, the user's trunk handles in order,
   *  break-out. Absent → trunk is auto-computed between the break-in and break-out anchors. */
  trunkWaypoints?: { x: number; y: number }[];
  /** Set while auto-route is off and `trunkWaypoints` carries handles added only to freeze the
   *  drawn shape: the user's own version, put back when auto-route comes on again. The trunk's
   *  counterpart of a connection's `autoRouteWaypoints`, and dropped by any edit just the same. */
  unfrozenTrunkWaypoints?: { x: number; y: number }[];
  collapsed?: boolean;
}

export interface SchematicFile {
  version: number;
  name: string;
  nodes: SchematicNode[];
  edges: ConnectionEdge[];
  customTemplates?: DeviceTemplate[];
  /** Definitions of every non-built-in (community or user) signal, connector and device
   *  type the drawing uses (schema v44), so the file opens with the right labels and
   *  colours on a client that has never seen them. Registered as the document's own layer. */
  customTypes?: CustomTypeDefs;
  ownedGear?: OwnedGearItem[];
  signalColors?: Partial<Record<SignalType, string>>;
  signalLineStyles?: Partial<Record<SignalType, LineStyle>>;
  printPaperId?: string;
  printOrientation?: "landscape" | "portrait";
  printScale?: number;
  printCustomWidthIn?: number;
  printCustomHeightIn?: number;
  printOriginOffsetX?: number;
  printOriginOffsetY?: number;
  titleBlock?: TitleBlock;
  titleBlockLayout?: TitleBlockLayout;
  hiddenSignalTypes?: SignalType[];
  hiddenPinSignalTypes?: SignalType[];
  /** @deprecated Replaced in schema v27 by the {{deviceType}} auxiliary row. Kept on the file
   *  shape so the migration can honor the user's prior suppression intent. */
  hideDeviceTypes?: boolean;
  hideUnconnectedPorts?: boolean;
  showPortCounts?: boolean;
  templateHiddenSignals?: Record<string, SignalType[]>;
  templatePresets?: Record<string, TemplatePreset>;
  favoriteTemplates?: string[];
  // Report layout preferences (pack list PDF, etc.) keyed by report ID
  reportLayouts?: Record<string, unknown>;
  // Per-table hidden-column preferences keyed by table ID (e.g. "cableSchedule")
  reportHiddenColumns?: Record<string, string[]>;
  globalReportHeaderLayout?: TitleBlockLayout;
  globalReportFooterLayout?: TitleBlockLayout;
  /** @deprecated Use scrollConfig instead. Kept for backwards compatibility on import. */
  scrollBehavior?: "zoom" | "pan";
  /** Per-modifier scroll wheel action mapping (#19) */
  scrollConfig?: ScrollConfig;
  /** Cable naming scheme for cable schedule (#1) */
  cableNamingScheme?: "sequential" | "type-prefix";
  /** Digits in auto-generated cable IDs (C01 = 2). Omitted = 3. */
  cableIdDigits?: number;
  /** Per-signal-type prefix overrides for type-prefix cable naming (e.g. { ethernet: "N" }). */
  cableIdPrefixes?: Record<string, string>;
  /** Prefix for sequential cable naming. Omitted = "C". */
  cableIdSequentialPrefix?: string;
  /** Show line jump arcs where connections cross (#18) */
  showLineJumps?: boolean;
  /** @deprecated Use showCableIdLabels instead. Kept for backwards compatibility. */
  showConnectionLabels?: boolean;
  /** Show cable ID labels at connection endpoints (#61) */
  showCableIdLabels?: boolean;
  /** Show custom labels on connections (#61) */
  showCustomLabels?: boolean;
  /** Show cable-length labels on connections (#100). Opt-in; off by default. */
  showCableLengthLabels?: boolean;
  /** Show each port's IP address (or "DHCP") beside it (#494). Opt-in; off by default. */
  showPortAddresses?: boolean;
  /** Cable ID endpoint spacing in pixels (#61) */
  cableIdGap?: number;
  /** Cable ID midpoint offset along path in pixels (#61) */
  cableIdMidOffset?: number;
  /** Cable ID label display mode — at endpoints or midpoint (#61) */
  cableIdLabelMode?: "endpoint" | "midpoint";
  /** Global toggle: when true, all adapters default to hidden on schematic */
  hideAdapters?: boolean;
  /** When false, edges use simple orthogonal L-shapes instead of A* routing */
  autoRoute?: boolean;
  /** Edge interaction hitbox width in pixels (default 10, React Flow default is 20) */
  edgeHitboxSize?: number;
  /** User-preferred device category display order (#62) */
  categoryOrder?: string[];
  /** Show the owned-gear tab in the left library panel */
  showOwnedGearPane?: boolean;
  /** Active tab in the left library panel */
  libraryActiveTab?: "devices" | "owned";
  /** Print view title block. Absent = shown; written only as `false` (#388). */
  printTitleBlockEnabled?: boolean;
  /** Name shown in the off-page continuation boxes. Absent = device name (#400). */
  printContinuationName?: ContinuationName;
  /** Color key / signal legend for print view (#70) */
  colorKeyEnabled?: boolean;
  colorKeyCorner?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  colorKeyColumns?: number;
  colorKeyPage?: "first" | "last" | "all";
  colorKeyOverrides?: Partial<Record<SignalType, boolean>>;
  /** Rack elevation pages */
  pages?: SchematicPage[];
  /** Show connector-level face-plate detail in rack views (default off; advanced) */
  showFacePlateDetail?: boolean;
  /** Cable unit costs keyed by "cableType|signalType|cableLength" */
  cableCosts?: Record<string, number>;
  /** Connection bundles — each groups ≥2 connections that share one physical trunk.
   *  Membership lives on each connection's data.bundleId; this map holds per-bundle meta. */
  bundles?: Record<string, BundleMeta>;
  /** Force-case device/port/slot labels on write (normal = leave as-typed) */
  labelCase?: LabelCaseMode;
  /** Pairwise distances between top-level rooms; key is canonical pairKey("idA","idB"). */
  roomDistances?: Record<string, number>;
  /** Unit + slack settings for converting room distance → estimated cable length (#146). */
  distanceSettings?: DistanceSettings;
  /** ISO 4217 currency code for cost display in reports (#158). Defaults to "USD". */
  currency?: string;
  /** Left-drag canvas behavior — select box (default) or pan viewport */
  panMode?: PanMode;
  /** Show the direction arrow at the head of a stub label (e.g. "→ Projector") */
  stubLabelShowArrow?: boolean;
  /** Show the destination port name on stub labels (e.g. "→ Projector [HDMI In 1]") */
  stubLabelShowPort?: boolean;
  /** Show the destination room name on stub labels (e.g. "→ Projector (Room A)") */
  stubLabelShowRoom?: boolean;
  /** When to show "Pg N" on stub labels: always | only when ends are on different pages | never */
  stubLabelPageMode?: StubLabelPageMode;
  /** Render device labels using their shortName when available. Defaults false;
   *  user opt-in via Preferences. */
  useShortNames?: boolean;
  /** Wrap long device labels across two lines instead of truncating with ellipsis.
   *  New files default true; undefined on loaded files = legacy single-line truncate. */
  wrapDeviceLabels?: boolean;
  /** How a freshly drawn connection is rendered — a routed wire, or stubbed at both ends (#353) */
  defaultConnectionType?: DefaultConnectionType;
  /** Header background color stamped onto devices placed in THIS project (#354). Overrides
   *  the app-level preference; unset = fall back to it, then to the built-in surface color.
   *  Applies at placement only — devices already on the canvas keep their own colors. */
  defaultDeviceHeaderColor?: string;
  /** What both tags of a connection stubbed in THIS project start as (#377). Overrides the
   *  app-level preference; unset = fall back to it, then to "full". Applies when a
   *  connection is stubbed only — tags already on the canvas keep their own mode. */
  defaultStubLabelMode?: StubLabelMode;
  /** Project lifecycle status, surfaced in project metadata / file lists (#P2-007) */
  status?: ProjectStatus;
}

export type ProjectStatus = "active" | "dormant" | "cancelled" | "pending";
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  active: "Active",
  dormant: "Dormant",
  cancelled: "Cancelled",
  pending: "Pending",
};

export type LabelCaseMode = "as-typed" | "uppercase" | "lowercase" | "capitalize";
export const DEFAULT_LABEL_CASE: LabelCaseMode = "as-typed";

export type PanMode = "select-first" | "pan-first";
export const DEFAULT_PAN_MODE: PanMode = "select-first";

export type StubLabelPageMode = "always" | "cross-page" | "never";
// Show the far-end port name (e.g. "[HDMI In 1]") on stub labels by default, at both
// ends of a stubbed connection — the destination device alone is often ambiguous when a
// device has several ports of the same signal type (issue #200). Still user-toggleable
// globally (Preferences) and per-stub (right-click → Show port).
export const DEFAULT_STUB_LABEL_SHOW_PORT = true;
export const DEFAULT_STUB_LABEL_SHOW_ROOM = true;
export const DEFAULT_STUB_LABEL_PAGE_MODE: StubLabelPageMode = "cross-page";
// The direction arrow says nothing the label text doesn't already say — where the other
// end is, is the destination name — and it eats width on a box that is already tight.
// Off by default (#350), still available globally (Preferences) and per-stub.
export const DEFAULT_STUB_LABEL_SHOW_ARROW = false;

/**
 * What a stub tag prints (#270). "full" is the destination description — device, and
 * optionally arrow, port, room and page. "cableId" is the cable ID and nothing else, for
 * users who want a plain cable tag at the port and no far-end information on the drawing.
 *
 * A string union rather than a boolean so further content modes (#297) slot in here
 * without another field or a migration.
 */
export type StubLabelMode = "full" | "cableId";
export const DEFAULT_STUB_LABEL_MODE: StubLabelMode = "full";

/** What a newly drawn connection becomes: a routed wire, or a pair of stub legs (#353). */
export type DefaultConnectionType = "wire" | "stub";
export const DEFAULT_CONNECTION_TYPE: DefaultConnectionType = "wire";

export interface DistanceSettings {
  unit: "m" | "ft";
  /** Additional slack as a percentage of the room-to-room distance (e.g. 15 = +15%). */
  slackPercent: number;
  /** Additional slack added after percent (same unit as distance). */
  slackFixed: number;
}

export const DEFAULT_DISTANCE_SETTINGS: DistanceSettings = {
  unit: "ft",
  slackPercent: 15,
  slackFixed: 0,
};

export type ScrollAction = "zoom" | "pan-x" | "pan-y";

export interface ScrollConfig {
  /** Scroll wheel with no modifier key */
  scroll: ScrollAction;
  /** Shift + scroll wheel */
  shiftScroll: ScrollAction;
  /** Ctrl + scroll wheel */
  ctrlScroll: ScrollAction;
  /** Zoom speed multiplier (default 1.0, range 0.25–3.0) */
  zoomSpeed: number;
  /** Pan speed multiplier (default 1.0, range 0.25–3.0) */
  panSpeed: number;
  /** Enable automatic trackpad detection (default true) */
  trackpadEnabled: boolean;
}

export const DEFAULT_SCROLL_CONFIG: ScrollConfig = {
  scroll: "zoom",
  shiftScroll: "pan-x",
  ctrlScroll: "pan-y",
  zoomSpeed: 1,
  panSpeed: 1,
  trackpadEnabled: true,
};

export const SIGNAL_COLORS: Record<BuiltinSignalType, string> = {
  sdi: "var(--color-sdi)",
  hdmi: "var(--color-hdmi)",
  ndi: "var(--color-ndi)",
  dante: "var(--color-dante)",
  avb: "var(--color-avb)",
  "analog-audio": "var(--color-analog-audio)",
  "speaker-level": "var(--color-speaker-level)",
  bluetooth: "var(--color-bluetooth)",
  aes: "var(--color-aes)",
  dmx: "var(--color-dmx)",
  madi: "var(--color-madi)",
  usb: "var(--color-usb)",
  ethernet: "var(--color-ethernet)",
  fiber: "var(--color-fiber)",
  displayport: "var(--color-displayport)",
  hdbaset: "var(--color-hdbaset)",
  srt: "var(--color-srt)",
  genlock: "var(--color-genlock)",
  gpio: "var(--color-gpio)",
  "contact-closure": "var(--color-contact-closure)",
  rs422: "var(--color-rs422)",
  rs485: "var(--color-rs485)",
  serial: "var(--color-serial)",
  thunderbolt: "var(--color-thunderbolt)",
  composite: "var(--color-composite)",
  "component-video": "var(--color-component-video)",
  "s-video": "var(--color-s-video)",
  vga: "var(--color-vga)",
  dvi: "var(--color-dvi)",
  power: "var(--color-power)",
  "power-l1": "var(--color-power-l1)",
  "power-l2": "var(--color-power-l2)",
  "power-l3": "var(--color-power-l3)",
  "power-neutral": "var(--color-power-neutral)",
  "power-ground": "var(--color-power-ground)",
  midi: "var(--color-midi)",
  tally: "var(--color-tally)",
  spdif: "var(--color-spdif)",
  adat: "var(--color-adat)",
  ultranet: "var(--color-ultranet)",
  aes50: "var(--color-aes50)",
  stageconnect: "var(--color-stageconnect)",
  wordclock: "var(--color-wordclock)",
  aes67: "var(--color-aes67)",
  ydif: "var(--color-ydif)",
  rf: "var(--color-rf)",
  st2110: "var(--color-st2110)",
  artnet: "var(--color-artnet)",
  sacn: "var(--color-sacn)",
  ir: "var(--color-ir)",
  timecode: "var(--color-timecode)",
  gigaace: "var(--color-gigaace)",
  dx5: "var(--color-dx5)",
  slink: "var(--color-slink)",
  soundgrid: "var(--color-soundgrid)",
  fibreace: "var(--color-fibreace)",
  dsnake: "var(--color-dsnake)",
  dxlink: "var(--color-dxlink)",
  gps: "var(--color-gps)",
  dars: "var(--color-dars)",
  rtmp: "var(--color-rtmp)",
  rtsp: "var(--color-rtsp)",
  "mpeg-ts": "var(--color-mpeg-ts)",
  digilink: "var(--color-digilink)",
  ebus: "var(--color-ebus)",
  "control-voltage": "var(--color-control-voltage)",
  "extron-exp": "var(--color-extron-exp)",
  pots: "var(--color-pots)",
  "blu-link": "var(--color-blu-link)",
  cresnet: "var(--color-cresnet)",
  nlight: "var(--color-nlight)",
  dcp: "var(--color-dcp)",
  sensor: "var(--color-sensor)",
  custom: "var(--color-custom)",
};

export const CONNECTOR_LABELS: Record<BuiltinConnectorType, string> = {
  bnc: "BNC",
  "hd-bnc": "HD-BNC",
  hdmi: "HDMI",
  displayport: "DisplayPort",
  vga: "VGA (DB15)",
  "xlr-3": "XLR-3",
  "xlr-4": "XLR-4",
  "xlr-5": "XLR-5",
  "trs-quarter": '1/4" TRS (6.35mm)',
  "ts-quarter": '1/4" TS (6.35mm)',
  "trs-eighth": '3.5mm TRS',
  "combo-xlr-trs": "XLR/TRS Combo",
  rj45: "RJ45",
  ethercon: "EtherCon",
  sfp: "SFP/SFP+",
  lc: "Fiber - LC",
  sc: "Fiber - SC",
  st: "Fiber - ST",
  "usb-a": "USB-A",
  "usb-b": "USB-B",
  "usb-c": "USB-C",
  db7w2: "D-Sub 7W2",
  db9: "DB9",
  db15: "DB15",
  db25: "DB25",
  "din-5": "DIN-5",
  phoenix: "Phoenix",
  "terminal-block": "Terminal Block",
  powercon: "powerCON",
  edison: "Edison",
  iec: "IEC C13/C14",
  "iec-c5": "IEC C5",
  "iec-c7": "IEC C7",
  "iec-c15": "IEC C15",
  "iec-c20": "IEC C20",
  schuko: "CEE Schuko (7/3/4)",
  "french-power": "CEE French Power (7/5/7)",
  europlug: "CEE Europlug (7/16)",
  "uk-power": "UK Power (BS 1363)",
  "cee17-16a-1p-230v": "CEE17 16A 1P+N+E (blue, 230V)",
  "cee17-32a-1p-230v": "CEE17 32A 1P+N+E (blue, 230V)",
  "cee17-63a-1p-230v": "CEE17 63A 1P+N+E (blue, 230V)",
  "cee17-125a-1p-230v": "CEE17 125A 1P+N+E (blue, 230V)",
  "cee17-16a-3p-400v": "CEE17 16A 3P+N+E (red, 400V)",
  "cee17-32a-3p-400v": "CEE17 32A 3P+N+E (red, 400V)",
  "cee17-63a-3p-400v": "CEE17 63A 3P+N+E (red, 400V)",
  "cee17-125a-3p-400v": "CEE17 125A 3P+N+E (red, 400V)",
  sc32: "L-Acoustics SC32",
  "pa-com-8": "PA-COM 8-pin",
  speakon: "speakON",
  socapex: "Socapex",
  multipin: "Multi-pin",
  rca: "RCA",
  toslink: "TOSLINK",
  barrel: "DC Barrel",
  banana: "Banana",
  "binding-post": "Binding Post",
  "binding-post-banana": "Binding Post (Banana)",
  dvi: "DVI",
  "mini-din-4": "Mini-DIN 4-pin",
  "mini-din-7": "Mini-DIN 7-pin",
  "mini-din-8": "Mini-DIN 8-pin",
  "mini-hdmi": "Mini HDMI",
  "micro-hdmi": "Micro HDMI",
  "mini-displayport": "Mini DisplayPort",
  "mini-xlr": "Mini XLR",
  opticalcon: "Fiber - opticalCON",
  "l5-20": "NEMA L5-20",
  "l6-20": "NEMA L6-20",
  "l6-30": "NEMA L6-30",
  "l21-30": "NEMA L21-30",
  "cam-lok": "Cam-Lok",
  "powercon-true1": "powerCON TRUE1",
  rj11: "RJ11",
  rj12: "RJ12",
  qsfp: "QSFP+",
  qsfp28: "QSFP28",
  "qsfp-dd": "QSFP-DD",
  mpo: "Fiber - MPO/MTP",
  digilink: "DigiLink",
  "pcie-6pin": "PCIe 6-pin Aux",
  "lemo-2pin": "LEMO 2-pin",
  "lemo-4pin": "LEMO 4-pin",
  "lemo-5pin": "LEMO 5-pin",
  "kycon-4pin": "Kycon 4-pin",
  "usb-mini": "Mini USB",
  "usb-micro": "Micro USB",
  "trs-2.5mm": "2.5mm TRS",
  "reverse-tnc": "Reverse TNC",
  sma: "SMA",
  db37: "DB37",
  "d-tap": "D-Tap",
  "v-mount": "V-Mount",
  "f-connector": "F-Connector",
  wireless: "Wireless",
  "solder-cup": "Solder Cup",
  "punch-down-110": "Punch-down (110)",
  "punch-down-66": "Punch-down (66)",
  "krone-idc": "Krone IDC",
  "d-hole-insert": "D-Hole Insert",
  none: "None",
  other: "Other",
};

/** Which visual side of the device a port appears on (respects flip). */
export function portSide(p: Port): "left" | "right" {
  if (p.direction === "input") return p.flipped ? "right" : "left";
  if (p.direction === "output") return p.flipped ? "left" : "right";
  // bidirectional and passthrough: default left; flipped swaps side
  return p.flipped ? "right" : "left";
}

export const SIGNAL_LABELS: Record<BuiltinSignalType, string> = {
  sdi: "SDI",
  hdmi: "HDMI",
  ndi: "NDI",
  dante: "Dante",
  avb: "AVB",
  "analog-audio": "Analog",
  "speaker-level": "Speaker",
  bluetooth: "Bluetooth",
  aes: "AES",
  dmx: "DMX",
  madi: "MADI",
  usb: "USB",
  ethernet: "Ethernet",
  fiber: "Fiber",
  displayport: "DisplayPort",
  hdbaset: "HDBaseT",
  srt: "SRT",
  genlock: "Genlock",
  gpio: "GPIO",
  "contact-closure": "Contact Closure",
  rs422: "RS-422",
  rs485: "RS-485",
  serial: "RS-232 / Serial",
  thunderbolt: "Thunderbolt",
  composite: "Composite",
  "s-video": "S-Video",
  vga: "VGA",
  dvi: "DVI",
  power: "Power",
  "power-l1": "L1 (Phase A)",
  "power-l2": "L2 (Phase B)",
  "power-l3": "L3 (Phase C)",
  "power-neutral": "Neutral",
  "power-ground": "Ground",
  midi: "MIDI",
  tally: "Tally",
  spdif: "S/PDIF",
  adat: "ADAT",
  ultranet: "Ultranet",
  aes50: "AES50",
  stageconnect: "StageConnect",
  wordclock: "Word Clock",
  aes67: "AES67",
  ydif: "YDIF",
  rf: "RF",
  st2110: "ST 2110",
  artnet: "Art-Net",
  sacn: "sACN",
  ir: "IR",
  timecode: "Timecode",
  gigaace: "GigaACE",
  dx5: "DX5",
  slink: "SLink",
  soundgrid: "SoundGrid",
  fibreace: "fibreACE",
  dsnake: "dSnake",
  dxlink: "DX Link",
  gps: "GPS",
  dars: "DARS",
  rtmp: "RTMP",
  rtsp: "RTSP",
  "mpeg-ts": "MPEG-TS",
  "component-video": "Component Video",
  digilink: "DigiLink",
  ebus: "eBUS",
  "control-voltage": "0-10V Control",
  "extron-exp": "Extron EXP",
  pots: "POTS",
  "blu-link": "BLU link",
  cresnet: "Cresnet",
  nlight: "nLight",
  dcp: "Yamaha DCP",
  sensor: "Sensor",
  custom: "Custom",
};

/** Signal types organized by functional group (for searchable dropdowns) */
export const SIGNAL_GROUPS: Record<string, BuiltinSignalType[]> = {
  "Video": ["sdi", "hdmi", "displayport", "dvi", "composite", "component-video", "s-video", "vga"],
  "Video over IP": ["ndi", "srt", "hdbaset", "st2110"],
  "Audio": ["analog-audio", "speaker-level", "bluetooth", "aes", "dante", "avb", "aes67", "madi", "spdif", "adat", "ultranet", "aes50", "stageconnect", "ydif", "soundgrid", "gigaace", "dx5", "dsnake", "slink", "fibreace", "digilink", "extron-exp", "pots", "blu-link"],
  "Network": ["ethernet", "fiber"],
  "Control / Data": ["dmx", "artnet", "sacn", "rs422", "rs485", "serial", "gpio", "contact-closure", "ir", "midi", "tally", "usb", "thunderbolt", "dxlink", "ebus", "control-voltage", "cresnet", "nlight", "dcp", "sensor"],
  "Sync / Clock": ["genlock", "wordclock", "timecode", "dars", "gps"],
  "Power": ["power", "power-l1", "power-l2", "power-l3", "power-neutral", "power-ground"],
  "Streaming": ["rtmp", "rtsp", "mpeg-ts", "rf"],
  "Other": ["custom"],
};

/** Connector types organized by functional group (for searchable dropdowns) */
export const CONNECTOR_GROUPS: Record<string, BuiltinConnectorType[]> = {
  "Video": ["bnc", "hd-bnc", "hdmi", "mini-hdmi", "micro-hdmi", "displayport", "mini-displayport", "dvi", "vga"],
  "Audio": ["xlr-3", "xlr-4", "xlr-5", "mini-xlr", "combo-xlr-trs", "trs-quarter", "ts-quarter", "trs-eighth", "trs-2.5mm", "rca", "din-5", "mini-din-4", "mini-din-7", "mini-din-8", "toslink"],
  "Network / Data": ["rj45", "ethercon", "sfp", "lc", "sc", "st", "opticalcon", "qsfp", "qsfp28", "qsfp-dd", "mpo", "rj11", "rj12"],
  "USB": ["usb-a", "usb-b", "usb-c", "usb-mini", "usb-micro"],
  "D-Sub / Serial": ["db9", "db15", "db25", "db37", "db7w2", "lemo-5pin"],
  "Power": ["iec", "iec-c5", "iec-c7", "iec-c15", "iec-c20", "powercon", "powercon-true1", "edison", "schuko", "french-power", "europlug", "uk-power", "cee17-16a-1p-230v", "cee17-32a-1p-230v", "cee17-63a-1p-230v", "cee17-125a-1p-230v", "cee17-16a-3p-400v", "cee17-32a-3p-400v", "cee17-63a-3p-400v", "cee17-125a-3p-400v", "barrel", "l5-20", "l6-20", "l6-30", "l21-30", "cam-lok", "socapex", "pcie-6pin", "lemo-2pin", "lemo-4pin", "kycon-4pin", "d-tap", "v-mount"],
  "Speaker": ["speakon", "sc32", "pa-com-8", "banana", "binding-post", "binding-post-banana"],
  "Terminal": ["phoenix", "terminal-block", "multipin", "solder-cup", "punch-down-110", "punch-down-66", "krone-idc"],
  "RF": ["reverse-tnc", "sma", "f-connector"],
  "Other": ["wireless", "digilink", "d-hole-insert", "none", "other"],
};
