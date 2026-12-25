/**
 * Who powers what over PoE, and what that means for wall power and heat (#404).
 * Shared by the PoE budget, the Power report and the rack totals so they can't disagree.
 * Pure functions, no store access.
 */
import type { ConnectionEdge, DeviceData, SchematicNode } from "./types";
// Power semantics are built-in behaviour, so this reads the built-in group directly.
// eslint-disable-next-line no-restricted-imports
import { SIGNAL_GROUPS } from "./types";
import { collapseStubEdges, networkLinks } from "./networkValidation";
import { findPortByHandle } from "./portHandles";
import { W_TO_BTUH, deriveThermalBtuh, effectiveThermalBtuh } from "./thermal";

const POWER_SIGNALS = new Set<string>(SIGNAL_GROUPS.Power);

/** Rounded to 0.01 W: figures like 12.95 would otherwise add up to 38.849999999999994. */
export const roundW = (w: number) => Math.round(w * 100) / 100;

/** One PoE supply: `sourceId` delivers `watts` to `poweredId`. */
export interface PoeFeed {
  poweredId: string;
  sourceId: string;
  watts: number;
}

/** A switch with PoE watts on three or more ports is listing what each port supplies, which
 *  several library switches do, not what the switch itself draws. */
function listsPoeSupplyPerPort(d: DeviceData): boolean {
  return (d.deviceType === "network-switch" || d.deviceType === "network-router")
    && d.ports.filter((p) => p.poeDrawW).length >= 3;
}

/**
 * Raise what a PoE-powered source receives when its own figure can't cover what it passes on.
 * A figure at least as large as its load already includes it; a smaller one is its own use
 * only, so the load comes on top. Works from the end of each chain back to the start.
 */
function withPassedOnLoad(feeds: PoeFeed[]): PoeFeed[] {
  const result = feeds.map((f) => ({ ...f }));
  const done = new Set<string>();
  const settle = (id: string, path: Set<string>) => {
    if (done.has(id) || path.has(id)) return;
    path.add(id);
    const out = result.filter((f) => f.sourceId === id);
    for (const f of out) settle(f.poweredId, path);
    path.delete(id);
    done.add(id);
    const into = result.filter((f) => f.poweredId === id);
    if (into.length === 0) return;
    const outW = out.reduce((s, f) => s + f.watts, 0);
    const inW = into.reduce((s, f) => s + f.watts, 0);
    if (outW > inW) into[0].watts = roundW(into[0].watts + outW);
  };
  for (const f of feeds) settle(f.sourceId, new Set());
  return result;
}

/** Only the supplies that trace back to a source not itself running on PoE. Two devices that
 *  each look like the other's supply power nothing. */
function groundedFeeds(feeds: PoeFeed[]): PoeFeed[] {
  const fed = new Set(feeds.map((f) => f.poweredId));
  const live = new Set(feeds.map((f) => f.sourceId).filter((id) => !fed.has(id)));
  for (let grew = true; grew;) {
    grew = false;
    for (const f of feeds) {
      if (live.has(f.sourceId) && !live.has(f.poweredId)) { live.add(f.poweredId); grew = true; }
    }
  }
  return feeds.filter((f) => live.has(f.sourceId));
}

/**
 * Every PoE supply on the schematic, and the devices whose own power input is wired.
 *
 * LOAD counts each powered device once, in one place (#252; the no-double-count rule of #404):
 * - A per-port "PoE (W)" figure wins. Every powered port that connects to the source adds
 *   its own draw, and the device-level figure is then ignored.
 * - The device-level "Powered by PoE" figure is the fallback for a device none of whose
 *   ports carry a figure. It is charged to exactly one PoE source. A source that is itself
 *   mains-powered (no PoE draw of its own) is preferred, so a PoE-powered switch bills its
 *   upstream switch, not its downstream one; connection order breaks remaining ties.
 *   A source with a budget always comes before a switch without one.
 * - The fallback is skipped when the device has a connected power input (e.g. a camera
 *   whose DC barrel is wired to a PSU) — it isn't drawing from PoE.
 *
 * A PoE-powered switch that passes on more than its own figure bills the difference upstream
 * in `feeds`; `rawFeeds` has the figures as entered.
 *
 * Stubbed connections and runs through patch panels or wall plates are followed to the
 * device at the far end, so the load still lands on its switch.
 */
export function computePoeFeeds(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
): { feeds: PoeFeed[]; rawFeeds: PoeFeed[]; mainsPowered: Set<string> } {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const deviceData = (id: string): DeviceData | undefined => {
    const n = nodeMap.get(id);
    return n?.type === "device" ? (n.data as DeviceData) : undefined;
  };
  const hasBudget = (id: string) => !!deviceData(id)?.poeBudgetW;
  const isPoeSource = (id: string) => hasBudget(id) || deviceData(id)?.deviceType === "network-switch";
  const logical = collapseStubEdges(nodes, edges);

  // Devices with a power input that is actually wired to something.
  const mainsPowered = new Set<string>();
  for (const edge of logical) {
    for (const [id, handle] of [[edge.source, edge.sourceHandle], [edge.target, edge.targetHandle]] as const) {
      const data = deviceData(id);
      if (!data || !handle) continue;
      const port = findPortByHandle(data, handle);
      if (port && POWER_SIGNALS.has(port.signalType) && port.direction !== "output") mainsPowered.add(id);
    }
  }

  const feeds: PoeFeed[] = [];
  // Candidate PoE sources (in connection order) for each device-level-powered device.
  const deviceDrawCandidates = new Map<string, string[]>();

  for (const edge of networkLinks(nodes, edges)) {
    // Each end is a candidate powered device when the other end is a PoE source.
    const ends: [string, string | null | undefined, string][] = [
      [edge.target, edge.targetHandle, edge.source],
      [edge.source, edge.sourceHandle, edge.target],
    ];
    for (const [poweredId, poweredHandle, sourceId] of ends) {
      if (!isPoeSource(sourceId)) continue;
      const powered = deviceData(poweredId);
      if (!powered || !poweredHandle || listsPoeSupplyPerPort(powered)) continue;

      if (powered.ports.some((p) => p.poeDrawW)) {
        const port = findPortByHandle(powered, poweredHandle);
        if (port?.poeDrawW) feeds.push({ poweredId, sourceId, watts: port.poeDrawW });
      } else if (powered.poeDrawW && !mainsPowered.has(poweredId)) {
        const list = deviceDrawCandidates.get(poweredId) ?? [];
        if (!list.includes(sourceId)) list.push(sourceId);
        deviceDrawCandidates.set(poweredId, list);
      }
    }
  }

  for (const [poweredId, all] of deviceDrawCandidates) {
    const budgeted = all.filter(hasBudget);
    const candidates = budgeted.length > 0 ? budgeted : all;
    const chosen = candidates.find((id) => !deviceData(id)?.poeDrawW || mainsPowered.has(id)) ?? candidates[0];
    feeds.push({ poweredId, sourceId: chosen, watts: deviceData(poweredId)!.poeDrawW! });
  }

  return { feeds: withPassedOnLoad(feeds), rawFeeds: feeds, mainsPowered };
}

export interface DevicePower {
  /** Watts drawn from the wall (or distro). 0 for a device running on PoE. */
  wallW: number;
  /** Heat given off where the device is. */
  thermal?: { value: number; isDerived: boolean };
  /** Watts this device receives over PoE, when that is what powers it. */
  poeInW: number;
  /** Watts it passes on to other devices over PoE. */
  poeOutW: number;
  /** False when nothing says how much power it uses. */
  known: boolean;
}

/**
 * Wall power and heat for every device. PoE is counted once: the wall power at the source,
 * the heat at the device that uses it.
 *
 * - A device running on PoE takes nothing from the wall. Only sources with a budget entered
 *   count; otherwise nothing says the switch can supply PoE, and the device keeps its own
 *   figure. A device also keeps its own figure when its power input is wired, or when it has
 *   a power input and lists more than twice what it gets over PoE (an amplifier with a PoE
 *   control port). Below that it's a device with a DC option, such as a PTZ camera.
 * - A source takes its own use plus what it delivers. Most switches list a maximum that
 *   includes the full PoE budget and a few list only their own use, so a figure above the
 *   budget has the budget taken off, and any other is read as own use.
 * - A source that itself runs on PoE keeps only the part it doesn't pass on as heat.
 */
export function computeDevicePower(nodes: SchematicNode[], edges: ConnectionEdge[]): Map<string, DevicePower> {
  const devices = new Map<string, DeviceData>();
  for (const n of nodes) if (n.type === "device") devices.set(n.id, n.data as DeviceData);

  const { rawFeeds, mainsPowered } = computePoeFeeds(nodes, edges);
  const sum = (feeds: PoeFeed[], by: "poweredId" | "sourceId") => {
    const m = new Map<string, number>();
    for (const f of feeds) m.set(f[by], (m.get(f[by]) ?? 0) + f.watts);
    return m;
  };
  const candidates = rawFeeds.filter((f) => {
    const source = devices.get(f.sourceId);
    // Cable accessories aren't in the reports, so power billed to one would disappear.
    return source?.poeBudgetW && !source.isCableAccessory && !mainsPowered.has(f.poweredId);
  });
  const offered = sum(candidates, "poweredId");
  const onOwnSupply = (id: string) => {
    const d = devices.get(id)!;
    return (d.powerDrawW ?? 0) > offered.get(id)! * 2
      && d.ports.some((p) => POWER_SIGNALS.has(p.signalType) && p.direction !== "output");
  };
  const real = withPassedOnLoad(groundedFeeds(candidates.filter((f) => !onOwnSupply(f.poweredId))));
  const poeIn = sum(real, "poweredId");
  const poeOut = sum(real, "sourceId");

  const result = new Map<string, DevicePower>();
  for (const [id, d] of devices) {
    const inW = roundW(poeIn.get(id) ?? 0);
    const outW = roundW(poeOut.get(id) ?? 0);
    const listed = d.powerDrawW ?? 0;
    const budget = d.poeBudgetW || 0;
    const explicit = d.thermalBtuh != null && d.thermalBtuh > 0;

    if (inW > 0) {
      const keptBtuh = deriveThermalBtuh(roundW(Math.max(0, inW - outW)));
      const thermal = explicit
        ? { value: d.thermalBtuh!, isDerived: false }
        : keptBtuh != null ? { value: keptBtuh, isDerived: true } : undefined;
      result.set(id, { wallW: 0, thermal, poeInW: inW, poeOutW: outW, known: true });
      continue;
    }

    const includesPoe = budget > 0 && listed > budget;
    const own = includesPoe ? roundW(listed - budget) : listed;
    // A heat figure as large as the whole budget is the same all-in maximum.
    const heatIncludesPoe = includesPoe && explicit && d.thermalBtuh! >= budget * W_TO_BTUH;
    const thermal = effectiveThermalBtuh({ powerDrawW: own, thermalBtuh: heatIncludesPoe ? undefined : d.thermalBtuh });
    result.set(id, {
      wallW: roundW(own + outW), thermal, poeInW: 0, poeOutW: outW, known: d.powerDrawW != null,
    });
  }
  return result;
}
