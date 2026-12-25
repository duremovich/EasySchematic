/**
 * Which way the signal travels along each drawn connection.
 *
 * A connection is drawn source → target, but that isn't always the way the signal goes: two
 * bidirectional ports, or a cable landing on a patch panel, say nothing by themselves. So the
 * answer comes from the ports: an output (or an input at the other end) settles it, and a
 * passthrough jack takes it from whatever is wired beyond it. Pure functions — no store access.
 */

import { NETWORK_SIGNAL_TYPES } from "./connectorTypes";
import { normalLinks } from "./normalling";
import { findPortByHandle } from "./portHandles";
import type { BuiltinSignalType, ConnectionEdge, DeviceData, SchematicNode, SignalType } from "./types";

/** Relative to how the connection is drawn: forward = source → target. */
export type SignalFlow = "forward" | "back" | "both";

/** Links that carry data both ways over one cable, on top of the network types. */
const TWO_WAY_SIGNALS: Set<SignalType> = new Set<BuiltinSignalType>([
  "usb", "thunderbolt", "aes50", "gigaace", "dx5", "slink", "dsnake", "fibreace", "soundgrid", "digilink",
  "stageconnect", "ebus", "dxlink", "serial", "rs422", "rs485", "blu-link", "cresnet",
]);

const isTwoWay = (signal: SignalType | undefined) =>
  !!signal && (NETWORK_SIGNAL_TYPES.has(signal) || TWO_WAY_SIGNALS.has(signal));

interface End { nodeId: string; handle: string }
/** One physical cable. A stubbed connection is two drawn legs of the same cable. */
interface Cable { edgeIds: string[]; from: End; to: End; signal?: SignalType }
/** `either` is a two-way port: the other end decides, and two of them run both ways. */
type Role = "sends" | "receives" | "either";

const keyOf = (end: End) => `${end.nodeId}|${end.handle}`;

function buildCables(nodes: SchematicNode[], edges: ConnectionEdge[]): Cable[] {
  const stubs = new Set(nodes.filter((n) => n.type === "stub-label").map((n) => n.id));
  const legsByCable = new Map<string, ConnectionEdge[]>();
  for (const e of edges) {
    const cable = e.data?.linkedConnectionId ? `link:${e.data.linkedConnectionId}` : `edge:${e.id}`;
    const legs = legsByCable.get(cable);
    if (legs) legs.push(e);
    else legsByCable.set(cable, [e]);
  }
  const cables: Cable[] = [];
  for (const legs of legsByCable.values()) {
    const first = legs.find((e) => !stubs.has(e.source));
    const last = legs.find((e) => !stubs.has(e.target));
    if (!first?.sourceHandle || !last?.targetHandle) continue;
    cables.push({
      edgeIds: legs.map((e) => e.id),
      from: { nodeId: first.source, handle: first.sourceHandle },
      to: { nodeId: last.target, handle: last.targetHandle },
      signal: first.data?.signalType,
    });
  }
  return cables;
}

/** The direction of the signal in every connection, by edge id. Connections whose ends can't
 *  be resolved to ports are left out. */
export function computeSignalFlow(nodes: SchematicNode[], edges: ConnectionEdge[]): Map<string, SignalFlow> {
  const devices = new Map<string, DeviceData>();
  for (const n of nodes) if (n.type === "device") devices.set(n.id, n.data as DeviceData);

  const cables = buildCables(nodes, edges);
  const cablesAt = new Map<string, Cable[]>();
  for (const c of cables) {
    for (const end of [c.from, c.to]) {
      const there = cablesAt.get(keyOf(end));
      if (there) there.push(c);
      else cablesAt.set(keyOf(end), [c]);
    }
  }
  const isPatched = (end: End) => cablesAt.has(keyOf(end));

  const portAt = (end: End) => {
    const device = devices.get(end.nodeId);
    return device && findPortByHandle(device, end.handle);
  };

  /** The jacks a signal at this passthrough jack also reaches inside the panel: the other face
   *  of the circuit and, from the rear, the circuit it is normalled to. */
  const throughPanel = (end: End, portId: string): End[] => {
    const face = (id: string, side: "rear" | "front"): End => ({ nodeId: end.nodeId, handle: `${id}-${side}` });
    if (end.handle.endsWith("-front")) return [face(portId, "rear")];
    const out = [face(portId, "front")];
    const link = normalLinks(devices.get(end.nodeId)!.ports).get(portId);
    if (link && link.type !== "none") {
      const [source, destination] = link.role === "source" ? [portId, link.partnerId] : [link.partnerId, portId];
      // Patching the destination always breaks the normal; patching the source only breaks a full one.
      const broken = isPatched(face(destination, "front")) || (link.type === "full" && isPatched(face(source, "front")));
      if (!broken) out.push(face(link.partnerId, "rear"));
    }
    return out;
  };

  /** What this end does to the cable plugged into it, or null when nothing settles it. */
  const roleOf = (end: End, cable: Cable, seen: Set<string>): Role | null => {
    const port = portAt(end);
    if (!port) return null;
    if (port.direction === "output") return "sends";
    if (port.direction === "input") return "receives";
    if (port.direction === "bidirectional") return "either";
    if (port.direction !== "passthrough" || seen.has(keyOf(end))) return null;
    seen.add(keyOf(end));
    let undecided: Role | null = null;
    for (const jack of throughPanel(end, port.id)) {
      for (const next of cablesAt.get(keyOf(jack)) ?? []) {
        if (next === cable) continue;
        const far = keyOf(next.from) === keyOf(jack) ? next.to : next.from;
        const role = roleOf(far, next, seen);
        if (role === "either") undecided = role;
        else if (role) return role;
      }
    }
    return undecided;
  };

  const flow = new Map<string, SignalFlow>();
  for (const cable of cables) {
    if (!portAt(cable.from) || !portAt(cable.to)) continue;
    const from = roleOf(cable.from, cable, new Set());
    const to = roleOf(cable.to, cable, new Set());
    const forward = from === "sends" || to === "receives";
    const back = to === "sends" || from === "receives";
    // Nothing settles it (or the two ends disagree): two-way links and links between two-way
    // ports run both ways, and anything else goes the way it was drawn.
    const twoWay = isTwoWay(cable.signal) || (from === "either" && to === "either");
    const result: SignalFlow = forward !== back ? (forward ? "forward" : "back") : twoWay ? "both" : "forward";
    for (const id of cable.edgeIds) flow.set(id, result);
  }
  return flow;
}
