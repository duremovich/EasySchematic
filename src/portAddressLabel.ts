// The "Show IP addresses" view option (#494): a port's IP address, or "DHCP", printed just
// outside the device in the port's own row.
//
// planPortAddresses decides, from positions already known, what each port prints and where the
// cable labels sharing its row go. The canvas (PortAddressLayer, OffsetEdge) and the DXF export
// both draw that one plan, so they can't disagree. Its rules:
//  - An address is never partly covered. Short of room it is cut from the left, with a leading
//    ellipsis, down to its last two groups, then its last; failing that it isn't printed.
//  - The cable ID outranks the address. A short straight cable may show its ID once, not twice.

import { adapterLegs } from "./adapterVisibility";
import { strippedHandleId } from "./portHandles";
import { STUB_GAP } from "./stubPlacement";
import { estimateTextWidthPx } from "./textWidth";
import type { ConnectionEdge, DeviceData, Port, SchematicNode } from "./types";

interface Pt { x: number; y: number }

/** Centre of the port dot → near edge of the address. All reaches here are from that centre,
 *  where the cable starts too; it sits `DOT_OFFSET` px outside the device's border. */
export const PORT_ADDRESS_START = 6;
export const PORT_ADDRESS_PAD_X = 1;
export const PORT_ADDRESS_FONT_PX = 8;
const MIN_FONT_PX = 6;
const DOT_OFFSET = 4;
/** Height of a cable ID / custom label chip. */
const CHIP_HEIGHT = 15.5;
/** How far along its cable a label looks for a spot touching no other cable. */
const NEARBY = 200;
/** Room for the text between the port and a stub tag at its normal distance. */
const MAX_TEXT_WIDTH = STUB_GAP - DOT_OFFSET - PORT_ADDRESS_START - 2 * PORT_ADDRESS_PAD_X - 1;

const PORT_DOT = 5;
/** Labels whose rows are closer than this overlap (half an address plus half a cable ID chip). */
const ROW_CLEARANCE = 13;
const LABEL_SPACING = 3;
const CUSTOM_LABEL_GAP = 4;
/** Slack for the width estimates being a few percent out. */
const SLACK = 2;

/** What to print for a port, "" for nothing. As in the Network Report, any port can carry
 *  an address, cable accessories are skipped, and DHCP overrides a leftover static IP. */
export function portAddressText(data: DeviceData, port: Port): string {
  if (data.isCableAccessory) return "";
  const nc = port.networkConfig;
  return nc?.dhcp ? "DHCP" : (nc?.ip?.trim() ?? "");
}

/** The address to print at each port handle. A port with a handle on both sides prints on
 *  the side(s) its cable is on, or on the right while nothing is connected. */
export function portAddressesByHandle(
  data: DeviceData,
  connectedHandles: ReadonlySet<string>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const port of data.ports) {
    const text = portAddressText(data, port);
    if (!text) continue;
    const pair =
      port.direction === "bidirectional" ? [`${port.id}-in`, `${port.id}-out`]
      : port.direction === "passthrough" ? [`${port.id}-rear`, `${port.id}-front`]
      : null;
    if (!pair) {
      out.set(port.id, text);
      continue;
    }
    const connected = pair.filter((h) => connectedHandles.has(h));
    for (const h of connected.length ? connected : [pair[1]]) out.set(h, text);
  }
  return out;
}

/** An address as printed: possibly shortened, `end` px from the port to its far edge. */
export interface FittedAddress { text: string; fontPx: number; end: number }

/** Inter's ellipsis isn't in the shared width table. */
const textWidth = (text: string) =>
  text.startsWith("…") ? 0.87 + estimateTextWidthPx(text.slice(1), 1) : estimateTextWidthPx(text, 1);

function fitted(text: string, fontPx: number): FittedAddress {
  return { text, fontPx, end: PORT_ADDRESS_START + 2 * PORT_ADDRESS_PAD_X + textWidth(text) * fontPx };
}

/** Shorter forms of an address: its last two groups, then its last one. */
function shortened(text: string): string[] {
  const starts = [...text.matchAll(/[.:]/g)].map((m) => m.index + 1);
  return [starts[starts.length - 2], starts[starts.length - 1]]
    .filter((i) => i !== undefined && i < text.length)
    .map((i) => `…${text.slice(i)}`);
}

/** The fullest form of an address that ends within `maxEnd` px of the port, or null.
 *  Printed at 8px, down to 6 when that makes it fit (a long IPv4 address beside a stub tag). */
export function fitPortAddress(text: string, maxEnd = Infinity): FittedAddress | null {
  const roomy = MAX_TEXT_WIDTH / textWidth(text);
  // An address too long for a stub leg at any size (IPv6) gains nothing from the smallest one.
  const natural = roomy < MIN_FONT_PX ? 7 : Math.min(PORT_ADDRESS_FONT_PX, roomy);
  for (const form of [text, ...shortened(text)]) {
    const fit = (maxEnd - PORT_ADDRESS_START - 2 * PORT_ADDRESS_PAD_X) / textWidth(form);
    const font = Math.floor(Math.min(form === text ? natural : PORT_ADDRESS_FONT_PX, fit) * 10) / 10;
    if (font >= MIN_FONT_PX) return fitted(form, font);
  }
  return null;
}

// ─── The plan ────────────────────────────────────────────────────────

export interface NodeGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Port centres; `dir` is the way the port faces (-1 left, 1 right). */
  handles: { id: string; x: number; y: number; dir: 1 | -1 }[];
}

/** React Flow's measured node → the geometry the plan needs. */
export function nodeGeometry(node: {
  measured?: { width?: number; height?: number };
  internals: {
    positionAbsolute: Pt;
    handleBounds?: Partial<Record<"source" | "target", { id?: string | null; x: number; y: number; width: number; height: number; position?: string }[] | null>>;
  };
} | undefined): NodeGeometry | undefined {
  if (!node) return undefined;
  const { positionAbsolute: pos, handleBounds } = node.internals;
  const width = node.measured?.width ?? 0;
  return {
    x: pos.x,
    y: pos.y,
    width,
    height: node.measured?.height ?? 0,
    handles: [...(handleBounds?.source ?? []), ...(handleBounds?.target ?? [])].flatMap((h) =>
      h.id
        ? [{
            id: h.id,
            x: pos.x + h.x + h.width / 2,
            y: pos.y + h.y + h.height / 2,
            dir: (h.x + h.width / 2 < width / 2 ? -1 : 1) as 1 | -1,
          }]
        : [],
    ),
  };
}

/** The labels a cable prints, "" for each that isn't drawn. */
export interface CableLabels {
  cableId: string;
  source: string;
  middle: string;
  target: string;
  /** One cable ID at the middle of the cable, `midOffset` px along, rather than one per end. */
  midpoint: boolean;
  midOffset: number;
  gap: number;
}

export interface PlanInput {
  nodes: SchematicNode[];
  edges: ConnectionEdge[];
  routedEdges: Record<string, { waypoints: Pt[] }>;
  hiddenAdapterIds: ReadonlySet<string>;
  geometry: (nodeId: string) => NodeGeometry | undefined;
  cableLabels: (edge: ConnectionEdge) => CableLabels;
}

/** Where a label goes: its near edge is at `x` and it runs in `dir`; 0 centres it on `x`. */
export interface LabelSpot extends Pt { dir: 1 | 0 | -1 }

/** Where a cable's labels go, for those that can't stay in their usual place. */
export interface CableLabelSpots {
  /** The one cable ID to draw, instead of the usual ones. */
  singleId?: LabelSpot;
  idSource?: LabelSpot;
  idTarget?: LabelSpot;
  source?: LabelSpot;
  middle?: LabelSpot;
  target?: LabelSpot;
}

export interface PlacedAddress extends FittedAddress { nodeId: string; handleId: string; x: number; y: number; dir: 1 | -1 }

export interface PortAddressPlan {
  addresses: PlacedAddress[];
  cables: Record<string, CableLabelSpots>;
}

export const EMPTY_PLAN: PortAddressPlan = { addresses: [], cables: {} };

/** Width of a 9px cable ID / custom label chip: as the canvas or the DXF export draws it,
 *  whichever is wider. */
const chipWidth = (text: string) =>
  text ? Math.max(estimateTextWidthPx(text, 9, "bold"), text.length * 9 * 0.58) + 8 : 0;

interface PortRef { nodeId: string; id: string; x: number; y: number; dir: 1 | -1; address: string; cables: Cable[] }
interface Cable {
  id: string;
  bundleId?: string;
  labels: CableLabels;
  source?: PortRef;
  target?: PortRef;
  tagId: string | null;
  waypoints: Pt[];
  /** One level run between two ports facing each other. */
  straight: boolean;
  /** Which ends print the cable ID in the port's row. */
  idInRow: { source: boolean; target: boolean };
}

function pathLength(pts: Pt[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return len;
}

function pointAlong(pts: Pt[], dist: number): Pt {
  let left = Math.max(0, dist);
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (seg > 0 && left <= seg) {
      const t = left / seg;
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
    }
    left -= seg;
  }
  return pts[pts.length - 1];
}

/** The labels in one port's row: each one's offset past the address, and their total reach. */
function rowLabels(cable: Cable, end: "source" | "target", withId = cable.idInRow[end]) {
  const { cableId, middle, gap } = cable.labels;
  const id = withId ? cableId : "";
  const custom = cable.labels[end];
  const mid = cable.tagId !== null ? middle : ""; // a stub leg has no midpoint to spare
  let at = id ? gap : CUSTOM_LABEL_GAP;
  const offsets = { id: 0, custom: 0, middle: 0 };
  for (const [key, text] of [["id", id], ["custom", custom], ["middle", mid]] as const) {
    offsets[key] = at;
    if (text) at += chipWidth(text) + LABEL_SPACING;
  }
  return { ...offsets, hasId: id !== "", hasMiddle: mid !== "", reach: id || custom || mid ? at - LABEL_SPACING : 0 };
}

/** Split `room` between two addresses: neither gets less than half unless it needs less. */
function share(room: number, need: number, otherNeed: number): number {
  if (need + otherNeed <= room) return need;
  return otherNeed <= room / 2 ? room - otherNeed : Math.min(need, room / 2);
}

/** How far a port's address reaches; just the port dot when it prints none. */
const reachOf = (a: FittedAddress | null) => a?.end ?? PORT_DOT;
const fullReach = (p: PortRef) => (p.address ? reachOf(fitPortAddress(p.address)) : PORT_DOT);

interface Rect { x1: number; y1: number; x2: number; y2: number }

/** What a cable label must not cover, bucketed so that a lookup only sees what's near. */
class Obstacles {
  private readonly cells = new Map<number, { rect: Rect; owner: string }[]>();

  /** Runs `visit` on each bucket the rectangle touches, until one returns true. */
  private static some({ x1, y1, x2, y2 }: Rect, visit: (key: number) => boolean | void): boolean {
    for (let cx = Math.floor(x1 / 64); cx <= Math.floor(x2 / 64); cx++) {
      for (let cy = Math.floor(y1 / 64); cy <= Math.floor(y2 / 64); cy++) if (visit(cx * 1e6 + cy)) return true;
    }
    return false;
  }

  add(rect: Rect, owner: string) {
    Obstacles.some(rect, (key) => {
      const cell = this.cells.get(key);
      // The cables of a bundle lie on top of each other: once is enough.
      if (!cell) this.cells.set(key, [{ rect, owner }]);
      else if (!cell.some((o) => o.owner === owner && o.rect.x1 === rect.x1 && o.rect.y1 === rect.y1
        && o.rect.x2 === rect.x2 && o.rect.y2 === rect.y2)) cell.push({ rect, owner });
    });
  }

  remove(rect: Rect, owner: string) {
    Obstacles.some(rect, (key) => {
      this.cells.set(key, (this.cells.get(key) ?? []).filter((o) => o.owner !== owner));
    });
  }

  /** Whether anything but `owner`'s own is in the way. */
  hit(r: Rect, owner: string): boolean {
    return Obstacles.some(r, (key) => this.cells.get(key)?.some(({ rect, owner: o }) =>
      rect.x1 < r.x2 && rect.x2 > r.x1 && rect.y1 < r.y2 && rect.y2 > r.y1 && o !== owner));
  }
}

const chipRect = ({ x, y, dir }: LabelSpot, w: number): Rect => {
  const x1 = dir > 0 ? x : dir < 0 ? x - w : x - w / 2;
  return { x1, x2: x1 + w, y1: y - CHIP_HEIGHT / 2, y2: y + CHIP_HEIGHT / 2 };
};

/** Spots along a cable's line, in order, where a chip `w` wide sits squarely on one run of it. */
function* spotsOnLine(pts: Pt[], w: number): Generator<{ at: number; spot: LabelSpot }> {
  let travelled = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const half = (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? w : CHIP_HEIGHT) / 2;
    for (let d = half; d <= len - half; d += 2) {
      yield { at: travelled + d, spot: { x: a.x + ((b.x - a.x) * d) / len, y: a.y + ((b.y - a.y) * d) / len, dir: 0 } };
    }
    travelled += len;
  }
}

/** Room for two facing ports' addresses. `gap` is the distance between the two.
 *  `shared` is set when one straight cable joins them and must drop to a single ID. */
function facingBudget(port: PortRef, other: PortRef, gap: number): { max: number; shared: Cable | null } {
  const need = fullReach(port);
  const otherNeed = fullReach(other);
  const width = gap - SLACK;
  const cable = port.cables.find((c) => c.straight && (c.source === other || c.target === other));
  if (cable) {
    const { cableId, middle, midpoint, midOffset } = cable.labels;
    const [end, otherEnd] = cable.source === port ? (["source", "target"] as const) : (["target", "source"] as const);
    const lo = need + rowLabels(cable, end).reach;
    const hi = width - otherNeed - rowLabels(cable, otherEnd).reach;
    const midW = chipWidth(middle);
    const idW = chipWidth(cableId);
    // What sits around the middle of the cable, as an extent in the direction port → other.
    const sign = end === "source" ? 1 : -1;
    const idAt = sign * (midOffset + (middle ? midW / 2 + idW / 2 + 6 : 0));
    const extents = [
      ...(middle ? [[-midW / 2, midW / 2]] : []),
      ...(midpoint && cableId ? [[idAt - idW / 2, idAt + idW / 2]] : []),
    ];
    const roomy = lo + SLACK <= hi && extents.every(([a, b]) => width / 2 + a >= lo && width / 2 + b <= hi);
    if (roomy) return { max: need, shared: null };
    const group = idW + midW + (idW && midW ? 6 : 0) + 2 * SLACK;
    const room = width - rowLabels(cable, end, false).reach - rowLabels(cable, otherEnd, false).reach - group;
    return { max: share(room, need, otherNeed), shared: cable };
  }
  const labels = (p: PortRef) =>
    Math.max(0, ...p.cables.map((c) => rowLabels(c, c.source === p ? "source" : "target").reach));
  const room = width - labels(port) - labels(other) - SLACK;
  return { max: share(room, need, otherNeed), shared: null };
}

export function planPortAddresses(input: PlanInput): PortAddressPlan {
  const { nodes, edges, routedEdges, hiddenAdapterIds } = input;

  // ── Ports, and the boxes a label can run into ──
  const boxes: ({ id: string } & NodeGeometry)[] = [];
  const ports = new Map<string, PortRef[]>();
  const connected = new Map<string, Set<string>>();
  const devices = new Map<string, DeviceData>();
  for (const n of nodes) {
    if (n.type !== "device" && n.type !== "stub-label" && n.type !== "text-stub") continue;
    if (hiddenAdapterIds.has(n.id)) continue;
    const g = input.geometry(n.id);
    if (!g) continue;
    boxes.push({ id: n.id, ...g });
    if (n.type !== "device") continue;
    devices.set(n.id, n.data as DeviceData);
    ports.set(n.id, g.handles.map((h) => ({ nodeId: n.id, ...h, address: "", cables: [] })));
  }
  const boxById = new Map(boxes.map((b) => [b.id, b]));
  // Same healing as the router: a stored id may predate the port becoming two-sided, or not.
  const portAt = (nodeId: string, handle: string | null | undefined): PortRef | undefined => {
    const list = ports.get(nodeId);
    if (!list || !handle) return undefined;
    for (const id of [handle, `${handle}-out`, `${handle}-in`, strippedHandleId(handle)]) {
      const hit = list.find((p) => p.id === id);
      if (hit) return hit;
    }
    return undefined;
  };

  // ── Cables ──
  const cables: Cable[] = [];
  for (const edge of edges) {
    if (hiddenAdapterIds.has(edge.source)) continue; // drawn by the leg arriving at the adapter
    // With the inline adapter hidden, that leg is drawn on to the device beyond it.
    const far = hiddenAdapterIds.has(edge.target) ? adapterLegs(edge.target, edges).outbound ?? edge : edge;
    const source = portAt(edge.source, edge.sourceHandle);
    const target = portAt(far.target, far.targetHandle);
    for (const p of [source, target]) {
      if (!p) continue;
      if (!connected.has(p.nodeId)) connected.set(p.nodeId, new Set());
      connected.get(p.nodeId)!.add(p.id);
    }
    const waypoints = routedEdges[edge.id]?.waypoints ?? [];
    if (waypoints.length < 2) continue;
    const tagId = !source && boxById.has(edge.source) ? edge.source : !target && boxById.has(far.target) ? far.target : null;
    const labels = input.cableLabels(edge);
    const rows = !labels.midpoint || tagId !== null;
    const cable: Cable = {
      id: edge.id, bundleId: edge.data?.bundleId, labels, source, target, tagId, waypoints,
      straight: !!source && !!target && source.dir !== target.dir
        && (target.x - source.x) * source.dir > 0
        && waypoints.every((p) => Math.abs(p.y - waypoints[0].y) <= 0.5),
      idInRow: { source: rows && !!source, target: rows && !!target },
    };
    cables.push(cable);
    source?.cables.push(cable);
    target?.cables.push(cable);
  }

  for (const [nodeId, list] of ports) {
    const texts = portAddressesByHandle(devices.get(nodeId)!, connected.get(nodeId) ?? new Set());
    if (texts.size) for (const p of list) p.address = texts.get(p.id) ?? "";
  }

  // A midpoint cable ID landing on the address of a short cable joins that port's row.
  for (const c of cables) {
    if (!c.labels.midpoint || !c.labels.cableId || c.tagId !== null || c.straight) continue;
    const mid = pointAlong(c.waypoints, pathLength(c.waypoints) / 2 + c.labels.midOffset);
    for (const end of ["source", "target"] as const) {
      const p = c[end];
      if (!p?.address || Math.abs(mid.y - p.y) >= ROW_CLEARANCE) continue;
      const off = (mid.x - p.x) * p.dir;
      if (off >= 0 && off < fullReach(p) + chipWidth(c.labels.cableId) / 2) {
        c.idInRow[end] = true;
        break;
      }
    }
  }

  // ── What each port prints ──
  /** Nearest box in a row, going `dir` from `x`, and its distance. */
  const nextBox = (x: number, y: number, dir: 1 | -1, except: string) => {
    let best: { box: (typeof boxes)[number]; dist: number } | null = null;
    for (const box of boxes) {
      if (box.id === except || y <= box.y - ROW_CLEARANCE / 2 || y >= box.y + box.height + ROW_CLEARANCE / 2) continue;
      const near = dir > 0 ? box.x - x : x - (box.x + box.width);
      if (near + box.width <= 0) continue; // behind
      if (!best || near < best.dist) best = { box, dist: near };
    }
    return best;
  };
  const legOfTag = new Map(cables.filter((c) => c.tagId !== null).map((c) => [c.tagId!, c]));
  const tagLegEnd = (c: Cable) => (c.source ? "source" : "target");
  /** Labels standing past a stub tag, on its far side. */
  const pastTagReach = (tagId: string) => {
    const leg = legOfTag.get(tagId);
    return leg && leg[tagLegEnd(leg)]?.address ? rowLabels(leg, tagLegEnd(leg)).reach : 0;
  };
  const facingPorts = (nodeId: string, y: number, dir: 1 | -1) =>
    (ports.get(nodeId) ?? []).filter((p) => p.dir !== dir && Math.abs(p.y - y) < ROW_CLEARANCE);

  const printed = new Map<PortRef, FittedAddress | null>();
  const singles = new Map<Cable, number>();
  const facing: [PortRef, PortRef][] = [];
  for (const list of ports.values()) {
    for (const port of list) {
      const next = port.address || port.cables.some((c) => c.straight) ? nextBox(port.x, port.y, port.dir, port.nodeId) : null;
      let max = Infinity;
      if (next) {
        const { box, dist } = next;
        const own = Math.max(0, ...port.cables.map((c) => rowLabels(c, c.source === port ? "source" : "target").reach));
        if (port.cables.some((c) => c.tagId === box.id)) {
          max = dist - SLACK / 2;
          if (own && fullReach(port) + own + SLACK / 2 > max) {
            // The cable ID goes past the tag if there's room there, else it shares the leg.
            const beyondX = port.dir > 0 ? box.x + box.width : box.x;
            const beyond = nextBox(beyondX, port.y, port.dir, box.id);
            const taken = beyond
              ? pastTagReach(beyond.box.id)
                + Math.max(0, ...facingPorts(beyond.box.id, port.y, port.dir)
                  .map((p) => PORT_DOT + Math.max(0, ...p.cables.map((c) => rowLabels(c, c.source === p ? "source" : "target").reach))))
              : 0;
            if (beyond && own + taken + SLACK > beyond.dist) max -= own + SLACK / 2;
          }
        } else {
          const others = facingPorts(box.id, port.y, port.dir).filter((other) => port.address || other.address);
          for (const other of others) facing.push([port, other]);
          const budgets = others.map((other) => ({ ...facingBudget(port, other, Math.abs(other.x - port.x)), gap: Math.abs(other.x - port.x) }));
          for (const { shared, gap } of budgets) if (shared) singles.set(shared, gap);
          max = budgets.length
            ? Math.min(...budgets.map((b) => b.max))
            : dist - own - pastTagReach(box.id) - SLACK;
        }
      }
      printed.set(port, port.address ? fitPortAddress(port.address, max) : null);
    }
  }
  // "…24" at both ends of a gap would make two different addresses look like one.
  for (const [a, b] of facing) {
    const text = printed.get(a)?.text;
    if (!text || a.address === b.address || printed.get(b)?.text !== text) continue;
    printed.set(a, null);
    printed.set(b, null);
  }

  // ── Where the cable labels go ──
  const spots: Record<string, CableLabelSpots> = {};
  /** Labels whose cable turns off before reaching them in the port's row. */
  const offLine: { cable: Cable; out: CableLabelSpots; key: keyof CableLabelSpots; text: string; pts: Pt[]; from: number }[] = [];
  for (const c of cables) {
    const gap = singles.get(c);
    const out: CableLabelSpots = {};
    if (gap !== undefined && c.source && c.target) {
      const { cableId, middle, midpoint, midOffset } = c.labels;
      const { source, target } = c;
      const at = (d: number, dir: LabelSpot["dir"]): LabelSpot => ({ x: source.x + source.dir * d, y: source.y, dir });
      const srcReach = reachOf(printed.get(source) ?? null);
      const tgtReach = reachOf(printed.get(target) ?? null);
      const idW = chipWidth(cableId);
      const midW = chipWidth(middle);
      const group = idW + midW + (idW && midW ? 6 : 0);
      const lo = srcReach + rowLabels(c, "source", false).reach + group / 2;
      const hi = gap - tgtReach - rowLabels(c, "target", false).reach - group / 2;
      const wanted = midpoint && cableId ? gap / 2 + midOffset + (middle ? midW / 2 + 3 : 0) : gap / 2;
      const centre = lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, wanted));
      if (cableId) out.singleId = at(centre + (group - idW) / 2, 0);
      if (middle) out.middle = at(centre - (group - midW) / 2, 0);
      if (c.labels.source) out.source = at(srcReach + CUSTOM_LABEL_GAP, source.dir);
      if (c.labels.target) out.target = at(gap - tgtReach - CUSTOM_LABEL_GAP, target.dir);
    } else {
      for (const end of ["source", "target"] as const) {
        const port = c[end];
        const address = port && printed.get(port);
        if (!port || !address) continue;
        const row = rowLabels(c, end);
        if (!row.reach) continue;
        let { x, y, dir } = port as { x: number; y: number; dir: 1 | -1 };
        const tag = c.tagId !== null ? boxById.get(c.tagId) : undefined;
        const pts = end === "source" ? c.waypoints : [...c.waypoints].reverse();
        /** How far the cable stays in the port's row. */
        let run = Infinity;
        if (tag && address.end + row.reach + SLACK > pathLength(c.waypoints)) {
          const last = pts[pts.length - 1];
          dir = last.x >= pts[pts.length - 2].x ? 1 : -1;
          x = dir > 0 ? tag.x + tag.width : tag.x;
          y = last.y;
        } else {
          x += dir * address.end;
          const turn = pts.findIndex((p, i) => i > 0 && (Math.abs(p.y - y) > 0.5 || (p.x - pts[i - 1].x) * dir < 0));
          run = Math.abs((turn < 0 ? pts[pts.length - 1] : pts[turn - 1]).x - pts[0].x) - address.end;
        }
        const place = (key: keyof CableLabelSpots, offset: number, text: string, from = 0) => {
          out[key] = spot(offset);
          if (offset + chipWidth(text) > run) offLine.push({ cable: c, out, key, text, pts, from });
        };
        const spot = (offset: number): LabelSpot => ({ x: x + dir * offset, y, dir });
        if (row.hasId) {
          const middleOut = pathLength(pts) / 2 + (end === "source" ? 1 : -1) * c.labels.midOffset;
          if (tag) place("singleId", row.id, c.labels.cableId);
          else if (c.labels.midpoint) place("singleId", row.id, c.labels.cableId, middleOut);
          else place(end === "source" ? "idSource" : "idTarget", row.id, c.labels.cableId);
        }
        if (c.labels[end]) place(end, row.custom, c.labels[end]);
        if (row.hasMiddle) place("middle", row.middle, c.labels.middle);
      }
    }
    if (Object.keys(out).length) spots[c.id] = out;
  }

  const addresses: PlacedAddress[] = [];
  for (const [port, a] of printed) {
    if (a) addresses.push({ ...a, nodeId: port.nodeId, handleId: port.id, x: port.x, y: port.y, dir: port.dir });
  }

  // A label left standing off its cable moves along it, to the first clear spot past the turn.
  if (offLine.length) {
    const obstacles = new Obstacles();
    const lines = new Obstacles();
    for (const { x, y, width, height } of boxes) {
      obstacles.add({ x1: x - 2 * PORT_DOT, y1: y, x2: x + width + 2 * PORT_DOT, y2: y + height }, "");
    }
    for (const { x, y, dir, end } of addresses) {
      obstacles.add({ x1: Math.min(x, x + dir * end) - 2, y1: y - 5, x2: Math.max(x, x + dir * end) + 2, y2: y + 5 }, "");
    }
    // Cables in a bundle share its trunk, so they count as one line.
    const lineOf = (c: Cable) => (c.bundleId ? `bundle ${c.bundleId}` : c.id);
    const textOf = (c: Cable, key: keyof CableLabelSpots) =>
      key === "source" || key === "target" || key === "middle" ? c.labels[key] : c.labels.cableId;
    for (const c of cables) {
      for (let i = 1; i < c.waypoints.length; i++) {
        const [a, b] = [c.waypoints[i - 1], c.waypoints[i]];
        lines.add({
          x1: Math.min(a.x, b.x) - 1, y1: Math.min(a.y, b.y) - 1, x2: Math.max(a.x, b.x) + 1, y2: Math.max(a.y, b.y) + 1,
        }, lineOf(c));
      }
      const placed = spots[c.id] ?? {};
      for (const key of Object.keys(placed) as (keyof CableLabelSpots)[]) {
        obstacles.add(chipRect(placed[key]!, chipWidth(textOf(c, key))), `${key} ${c.id}`);
      }
      // IDs at ends without an address stay by their port.
      for (const end of ["source", "target"] as const) {
        const port = c[end];
        if (!port || printed.get(port) || placed.singleId || !c.idInRow[end] || !c.labels.cableId) continue;
        obstacles.add(chipRect({ x: port.x + port.dir * c.labels.gap, y: port.y, dir: port.dir }, chipWidth(c.labels.cableId)), "");
      }
    }
    for (const { cable, out, key, text, pts, from } of offLine) {
      const w = chipWidth(text);
      const owner = `${key} ${cable.id}`;
      obstacles.remove(chipRect(out[key]!, w), owner);
      const candidates = from > 0
        ? [...spotsOnLine(pts, w)].sort((p, q) => Math.abs(p.at - from) - Math.abs(q.at - from))
        : spotsOnLine(pts, w);
      // Best is a spot nearby that touches no other cable; next, any that hides no text.
      let found: LabelSpot | undefined;
      for (const { at, spot } of candidates) {
        const near = Math.abs(at - from) <= NEARBY;
        if (found && !near) break;
        const { x1, x2, y1, y2 } = chipRect(spot, w);
        const rect = { x1: x1 - 2, x2: x2 + 2, y1, y2 };
        if (obstacles.hit(rect, owner)) continue;
        found ??= spot;
        if (!near) break;
        if (lines.hit(rect, lineOf(cable))) continue;
        found = spot;
        break;
      }
      if (found) out[key] = found;
      obstacles.add(chipRect(out[key]!, w), owner);
    }
  }
  return { addresses, cables: spots };
}

/** Grow an image export's bounds so an address on an outermost port isn't cut off. */
export function boundsWithPortAddresses<R extends { x: number; width: number }>(
  bounds: R,
  addresses: PlacedAddress[],
  nodeIds: ReadonlySet<string>,
): R {
  const ends = addresses.filter((a) => nodeIds.has(a.nodeId)).map((a) => a.x + a.dir * a.end);
  const left = Math.min(bounds.x, ...ends);
  return { ...bounds, x: left, width: Math.max(bounds.x + bounds.width, ...ends) - left };
}
