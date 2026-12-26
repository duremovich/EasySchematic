/**
 * Check panel: goes over the whole schematic and lists what is likely to fail on site.
 *
 * Connecting already guards signal, direction, connector and occupied ports, so none of that is
 * repeated here. This looks at what only shows on a whole run: cables that add up to more than
 * their signal can take, and runs that stop halfway. Pure functions — no store access.
 */

import { computeEdgeLengthEstimate } from "./cableLengthLabel";
import { NETWORK_SIGNAL_TYPES } from "./connectorTypes";
import { transformLabelNow } from "./labelCaseUtils";
import { normalLinks } from "./normalling";
import { jackFaceConnector, resolvableHops } from "./patchCircuits";
import { findPortByHandle } from "./portHandles";
import { signalLabel } from "./typeRegistry";
import type {
  BuiltinSignalType, ConnectionEdge, ConnectorType, DeviceData, DistanceSettings, Port, SchematicNode, SignalType,
} from "./types";
import { DEFAULT_DISTANCE_SETTINGS } from "./types";

type Unit = DistanceSettings["unit"];

interface LengthGuideline { meters: number; fix: string }

const NETWORK_GUIDELINE: LengthGuideline = {
  meters: 100, fix: "Add a network switch along the way, or run fiber.",
};

/** Usual maximum for one copper run, end to end. Signals that aren't listed aren't checked. */
const LENGTH_GUIDELINES: Partial<Record<BuiltinSignalType, LengthGuideline>> = {
  sdi: { meters: 100, fix: "Add a reclocking distribution amplifier along the way, or run fiber." },
  hdmi: { meters: 15, fix: "Use an HDMI extender, or convert to SDI for the long part." },
  usb: { meters: 5, fix: "Use a powered USB extender." },
  aes50: { meters: 100, fix: "Shorten the run, or use an AES50 fiber extender." },
};

export function lengthGuideline(signal: SignalType | undefined): LengthGuideline | undefined {
  if (!signal) return undefined;
  return LENGTH_GUIDELINES[signal as BuiltinSignalType] ?? (NETWORK_SIGNAL_TYPES.has(signal) ? NETWORK_GUIDELINE : undefined);
}

/** The guidelines are for copper, so runs over any of these aren't checked. */
const NOT_COPPER: Set<ConnectorType> = new Set<ConnectorType>([
  "lc", "sc", "st", "opticalcon", "mpo", "sfp", "qsfp", "qsfp28", "qsfp-dd", "wireless",
]);

export interface CheckIssue {
  /** Stays the same between checks while the problem does. */
  id: string;
  kind: "too-long" | "ends-at-panel" | "one-sided-converter";
  title: string;
  detail: string;
  fix: string;
  /** What to show on the canvas. */
  edgeIds: string[];
  nodeIds: string[];
}

export interface CheckResult {
  issues: CheckIssue[];
  /** Cables whose signal has a guideline but whose length nobody has given. */
  unmeasured: number;
}

export interface CheckInput {
  nodes: SchematicNode[];
  edges: ConnectionEdge[];
  roomDistances?: Record<string, number>;
  distanceSettings?: DistanceSettings;
}

const METERS_PER: Record<string, number> = {
  m: 1, meter: 1, meters: 1, metre: 1, metres: 1, cm: 0.01, mm: 0.001, km: 1000,
  ft: 0.3048, foot: 0.3048, feet: 0.3048, "'": 0.3048, in: 0.0254, inch: 0.0254, inches: 0.0254, '"': 0.0254,
};

/** Cable lengths are free text: "25 m", "1,5m", "80'", or a bare number in the schematic's unit.
 *  Undefined for anything that isn't one plain length. */
export function parseMeters(text: string | undefined, unit: Unit): number | undefined {
  const m = /^\s*~?\s*(\d+(?:[.,]\d+)?)\s*([a-z'"]*)\.?\s*$/i.exec(text ?? "");
  if (!m) return undefined;
  const factor = METERS_PER[m[2].toLowerCase() || unit];
  return factor === undefined ? undefined : Number(m[1].replace(",", ".")) * factor;
}

const formatMeters = (meters: number, unit: Unit) => `${Number((meters / METERS_PER[unit]).toFixed(1))} ${unit}`;

interface End { nodeId: string; handle: string }

/** One drawn connection. A stubbed one is two drawn legs, and one patched in the Patch Bay is
 *  several physical cables, but both run from one port to another. */
interface Cable {
  edgeIds: string[];
  from: End;
  to: End;
  signal?: SignalType;
  /** What is known of its length; `complete` is false when part of it isn't given. */
  meters: number;
  complete: boolean;
  /** Plugs straight in, with no cable. */
  direct: boolean;
}

const keyOf = (end: End) => `${end.nodeId}|${end.handle}`;

function buildCables({ nodes, edges, roomDistances, distanceSettings }: CheckInput): Cable[] {
  const unit = (distanceSettings ?? DEFAULT_DISTANCE_SETTINGS).unit;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const isStub = (id: string) => nodeById.get(id)?.type === "stub-label";
  const legsByCable = new Map<string, ConnectionEdge[]>();
  for (const e of edges) {
    const cable = e.data?.linkedConnectionId ? `link:${e.data.linkedConnectionId}` : `edge:${e.id}`;
    const legs = legsByCable.get(cable);
    if (legs) legs.push(e);
    else legsByCable.set(cable, [e]);
  }

  const cables: Cable[] = [];
  for (const legs of legsByCable.values()) {
    const first = legs.find((e) => !isStub(e.source));
    const last = legs.find((e) => !isStub(e.target));
    if (!first?.sourceHandle || !last?.targetHandle) continue;

    // Patched in the Patch Bay: the lengths are on its segments, as in the cable schedule.
    // A stale hop shifts the segments, and then they are ignored there too.
    const patched = legs.find((e) => {
      const hops = resolvableHops(e, nodes).length;
      return hops > 0 && hops === e.data!.patchHops!.length;
    });
    const segments = patched
      ? Array.from({ length: patched.data!.patchHops!.length + 1 }, (_, i) => parseMeters(patched.data!.patchSegments?.[i]?.cableLength, unit))
      : [];
    const known = segments.filter((m) => m !== undefined);
    const whole = legs.map((e) => parseMeters(e.data?.cableLength, unit)).find((m) => m !== undefined)
      ?? parseMeters(computeEdgeLengthEstimate(
        nodeById.get(first.source)?.parentId, nodeById.get(last.target)?.parentId, nodes, roomDistances, distanceSettings), unit);
    const bySegment = known.length > 0;

    cables.push({
      edgeIds: legs.map((e) => e.id),
      from: { nodeId: first.source, handle: first.sourceHandle },
      to: { nodeId: last.target, handle: last.targetHandle },
      signal: first.data?.signalType,
      meters: bySegment ? known.reduce((sum, m) => sum + m, 0) : whole ?? 0,
      complete: bySegment ? known.length === segments.length : whole !== undefined,
      direct: legs.some((e) => e.data?.directAttach),
    });
  }
  return cables;
}

/** Cables in a row between two ends, with nothing on the way that renews the signal. */
interface Run { cables: Cable[]; from: End; to: End }

export function checkSchematic(input: CheckInput): CheckResult {
  const unit = (input.distanceSettings ?? DEFAULT_DISTANCE_SETTINGS).unit;
  const devices = new Map<string, DeviceData>();
  for (const n of input.nodes) if (n.type === "device") devices.set(n.id, n.data as DeviceData);

  const portAt = (end: End): Port | undefined => {
    const device = devices.get(end.nodeId);
    return device && findPortByHandle(device, end.handle);
  };
  const cables = buildCables(input).filter((c) => portAt(c.from) && portAt(c.to));
  const cablesAt = new Map<string, Cable[]>();
  const endsOf = new Map<string, { cable: Cable; end: End }[]>();
  for (const cable of cables) {
    for (const end of [cable.from, cable.to]) {
      cablesAt.set(keyOf(end), [...(cablesAt.get(keyOf(end)) ?? []), cable]);
      endsOf.set(end.nodeId, [...(endsOf.get(end.nodeId) ?? []), { cable, end }]);
    }
  }
  const isPatched = (end: End) => cablesAt.has(keyOf(end));
  const isJack = (end: End) => portAt(end)?.direction === "passthrough";
  const farEnd = (cable: Cable, near: End) => (keyOf(cable.from) === keyOf(near) ? cable.to : cable.from);
  const deviceName = (nodeId: string) => transformLabelNow(devices.get(nodeId)?.label || "Unnamed device");
  const portName = (end: End) => transformLabelNow(portAt(end)?.label || end.handle);
  const endName = (end: End) => `${deviceName(end.nodeId)} (${portName(end)})`;

  /** Where the signal carries on, untouched, past this end of a cable. */
  const beyond = (end: End, cable: Cable): End[] => {
    const device = devices.get(end.nodeId)!;
    const port = portAt(end)!;
    if (port.direction !== "passthrough") {
      if (device.deviceType !== "adapter") return [];
      const others = endsOf.get(end.nodeId)!.filter((o) => o.cable !== cable && o.cable.signal === cable.signal);
      return others.length === 1 ? [others[0].end] : [];
    }
    const face = (id: string, side: "rear" | "front"): End => ({ nodeId: end.nodeId, handle: `${id}-${side}` });
    if (end.handle.endsWith("-front")) return [face(port.id, "rear")];
    const out = [face(port.id, "front")];
    const link = normalLinks(device.ports).get(port.id);
    if (link && link.type !== "none") {
      const [source, destination] = link.role === "source" ? [port.id, link.partnerId] : [link.partnerId, port.id];
      // Patching the destination always breaks the normal; patching the source only breaks a full one.
      const broken = isPatched(face(destination, "front")) || (link.type === "full" && isPatched(face(source, "front")));
      if (!broken) out.push(face(link.partnerId, "rear"));
    }
    return out;
  };
  const nextCables = (end: End, cable: Cable) =>
    beyond(end, cable).flatMap((jack) => (cablesAt.get(keyOf(jack)) ?? []).filter((c) => c !== cable).map((c) => ({ cable: c, jack })));

  /** Every run that starts at this end of this cable. More than one where a half-normal splits. */
  const runsFrom = (start: End, first: Cable): Run[] => {
    const runs: Run[] = [];
    const walk = (cable: Cable, near: End, before: Cable[]) => {
      const path = [...before, cable];
      const end = farEnd(cable, near);
      const next = nextCables(end, cable).filter((n) => !path.includes(n.cable));
      if (next.length === 0) runs.push({ cables: path, from: start, to: end });
      for (const n of next) walk(n.cable, n.jack, path);
    };
    walk(first, start, []);
    return runs;
  };

  const tooLong: CheckIssue[] = [];
  const loose = new Map<string, { jacks: Set<string>; edgeIds: Set<string> }>();
  const seen = new Set<string>();
  for (const cable of cables) {
    for (const start of [cable.from, cable.to]) {
      if (nextCables(start, cable).length > 0) continue;
      const runs = runsFrom(start, cable);

      // Stops at a panel. Unused tie lines, with a panel at both ends, are left alone.
      if (isJack(start) && runs.some((r) => !isJack(r.to))) {
        const entry = loose.get(start.nodeId) ?? { jacks: new Set(), edgeIds: new Set() };
        entry.jacks.add(portName(start));
        for (const id of cable.edgeIds) entry.edgeIds.add(id);
        loose.set(start.nodeId, entry);
      }

      for (const run of runs) {
        // Each run is found from both of its ends.
        const id = run.cables.map((c) => c.edgeIds[0]).sort().join("+");
        if (seen.has(id)) continue;
        seen.add(id);
        const guideline = lengthGuideline(cable.signal);
        const meters = run.cables.reduce((sum, c) => sum + c.meters, 0);
        if (!guideline || meters <= guideline.meters + 1e-6 || run.cables.some(isNotCopper)) continue;
        const [from, to] = portAt(run.from)!.direction === "input" || portAt(run.to)!.direction === "output"
          ? [run.to, run.from] : [run.from, run.to];
        const signal = signalLabel(cable.signal!);
        const total = `${run.cables.every((c) => c.complete) ? "" : "at least "}${formatMeters(meters, unit)}`;
        tooLong.push({
          id: `too-long:${id}`,
          kind: "too-long",
          title: `${signal} run too long: ${formatMeters(meters, unit)}`,
          detail: `${endName(from)} to ${endName(to)} is ${total}${run.cables.length > 1 ? `, adding up ${run.cables.length} connections` : ""}. `
            + `The usual maximum for ${signal} over copper is ${formatMeters(guideline.meters, unit)}.`,
          fix: guideline.fix,
          edgeIds: run.cables.flatMap((c) => c.edgeIds),
          nodeIds: [],
        });
      }
    }
  }

  function isNotCopper(cable: Cable): boolean {
    return [cable.from, cable.to].some((end) => {
      const port = portAt(end)!;
      const connector = port.direction === "passthrough"
        ? jackFaceConnector(port, end.handle.endsWith("-front") ? "front" : "rear") : port.connectorType;
      return !!connector && NOT_COPPER.has(connector);
    });
  }

  const endsAtPanel = [...loose].map(([nodeId, { jacks, edgeIds }]): CheckIssue => ({
    id: `ends-at-panel:${nodeId}`,
    kind: "ends-at-panel",
    title: jacks.size === 1 ? `Run ends at ${deviceName(nodeId)}` : `${jacks.size} runs end at ${deviceName(nodeId)}`,
    detail: `Nothing carries on from ${[...jacks].join(", ")}.`,
    fix: "Patch it on to its destination, or ignore this if it is a spare.",
    edgeIds: [...edgeIds],
    nodeIds: [nodeId],
  }));

  const oneSided: CheckIssue[] = [];
  const isPower = (port: Port) => port.signalType.startsWith("power");
  for (const [nodeId, device] of devices) {
    if (device.deviceType !== "converter") continue;
    const covers = (ports: Port[], side: "input" | "output") =>
      ports.some((p) => !isPower(p) && (p.direction === side || p.direction === "bidirectional"));
    const connected = (endsOf.get(nodeId) ?? []).map((e) => portAt(e.end)!);
    const [hasIn, hasOut] = [covers(connected, "input"), covers(connected, "output")];
    if (hasIn === hasOut || !covers(device.ports, "input") || !covers(device.ports, "output")) continue;
    oneSided.push({
      id: `one-sided-converter:${nodeId}`,
      kind: "one-sided-converter",
      title: `${deviceName(nodeId)} is only half connected`,
      detail: hasIn ? "A signal goes into this converter, but nothing is connected to its output."
        : "This converter feeds something, but no signal goes into it.",
      fix: hasIn ? "Connect its output." : "Connect its input.",
      edgeIds: [],
      nodeIds: [nodeId],
    });
  }

  return {
    issues: [...tooLong, ...endsAtPanel, ...oneSided],
    unmeasured: cables.filter((c) => !c.complete && !c.direct && lengthGuideline(c.signal) && !isNotCopper(c)).length,
  };
}
