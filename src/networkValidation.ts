import type { SchematicNode, DeviceData, DhcpServerConfig, SignalType } from "./types";
import type { ConnectionEdge } from "./types";
import { NETWORK_SIGNAL_TYPES } from "./connectorTypes";
import { findPortByHandle, oppositeFaceHandle } from "./portHandles";

/** Returns true if `ip` is a valid IPv4 address (4 octets, each 0-255). */
export function isValidIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    if (!/^\d{1,3}$/.test(p)) return false;
    const n = Number(p);
    return n >= 0 && n <= 255;
  });
}

/** Returns true if `mask` is a valid subnet mask (contiguous 1s then 0s). */
export function isValidSubnetMask(mask: string): boolean {
  if (!isValidIpv4(mask)) return false;
  const bits = mask
    .split(".")
    .map((o) => Number(o).toString(2).padStart(8, "0"))
    .join("");
  return /^1*0*$/.test(bits);
}

/** Returns true if `vlan` is in the valid range 1-4094. */
export function isValidVlan(vlan: number): boolean {
  return Number.isInteger(vlan) && vlan >= 1 && vlan <= 4094;
}

/**
 * Auto-format an IP-like string as the user types.
 * Inserts a period after 3 digits per octet. On paste (when raw differs
 * from prev by more than 1 char), reformat the whole string.
 */
export function formatIpInput(raw: string, prev: string): string {
  // Strip anything that isn't a digit or period
  const cleaned = raw.replace(/[^\d.]/g, "");

  // Detect paste: big jump in length
  const isPaste = Math.abs(cleaned.length - prev.length) > 1;
  if (isPaste) {
    // Strip all dots and reformat from scratch
    const digits = cleaned.replace(/\./g, "");
    return reformatDigits(digits);
  }

  // Normal typing: auto-insert dot after 3 digits per octet
  const parts = cleaned.split(".");
  const rebuilt: string[] = [];
  for (let i = 0; i < parts.length && i < 4; i++) {
    const part = parts[i];
    if (part.length > 3) {
      // Overflow: push first 3 as this octet, rest into next
      rebuilt.push(part.slice(0, 3));
      if (i < 3) {
        const overflow = part.slice(3);
        if (i + 1 < parts.length) {
          parts[i + 1] = overflow + parts[i + 1];
        } else {
          parts.push(overflow);
        }
      }
    } else {
      rebuilt.push(part);
    }
  }

  return rebuilt.join(".");
}

function reformatDigits(digits: string): string {
  // Take up to 12 digits, split into groups of 3
  const capped = digits.slice(0, 12);
  const parts: string[] = [];
  for (let i = 0; i < capped.length; i += 3) {
    parts.push(capped.slice(i, i + 3));
    if (parts.length === 4) break;
  }
  return parts.join(".");
}

/** Convert an IPv4 string to a 32-bit number. Returns null if invalid. */
export function ipToNumber(ip: string): number | null {
  if (!isValidIpv4(ip)) return null;
  const parts = ip.split(".").map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

/** Convert a 32-bit number back to an IPv4 string. */
export function numberToIp(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
}

export interface DuplicateIpInfo {
  nodeId: string;
  portId: string;
  deviceLabel: string;
  portLabel: string;
}

/**
 * Scans all device nodes and returns a map of IP → list of ports using that IP.
 * Only includes IPs that appear on 2+ ports.
 */
export function findDuplicateIps(
  nodes: SchematicNode[],
): Map<string, DuplicateIpInfo[]> {
  const ipMap = new Map<string, DuplicateIpInfo[]>();

  for (const node of nodes) {
    if (node.type !== "device") continue;
    const data = node.data as DeviceData;
    for (const port of data.ports) {
      const ip = port.networkConfig?.ip?.trim();
      if (!ip) continue;
      const entry: DuplicateIpInfo = {
        nodeId: node.id,
        portId: port.id,
        deviceLabel: data.label,
        portLabel: port.label,
      };
      const existing = ipMap.get(ip);
      if (existing) existing.push(entry);
      else ipMap.set(ip, [entry]);
    }
  }

  // Only keep duplicates (2+ entries)
  const dupes = new Map<string, DuplicateIpInfo[]>();
  for (const [ip, entries] of ipMap) {
    if (entries.length > 1) dupes.set(ip, entries);
  }
  return dupes;
}

/** Returns true if `ip` falls within [rangeStart, rangeEnd] (inclusive numeric range). */
export function isIpInDhcpRange(ip: string, rangeStart: string, rangeEnd: string): boolean {
  const n = ipToNumber(ip);
  const start = ipToNumber(rangeStart);
  const end = ipToNumber(rangeEnd);
  if (n === null || start === null || end === null) return false;
  return n >= start && n <= end;
}

export interface ReachableDhcpServer {
  nodeId: string;
  deviceLabel: string;
  config: DhcpServerConfig;
}

/** Resolve handleId to a Port on a device node. */
function resolvePort(node: SchematicNode | undefined, handleId: string | null | undefined) {
  if (!handleId || !node || node.type !== "device") return undefined;
  return findPortByHandle(node.data as DeviceData, handleId);
}

/** A raw or reassembled connection with real device endpoints on both ends. */
interface LogicalEdge {
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  signalType: SignalType;
}

/**
 * Collapse stub-leg edges back into logical A→B edges.
 *
 * Stubbed connections split the original A→B edge into two legs joined by a
 * shared linkedConnectionId, each terminating at a stub-label node (A→stubA,
 * stubB→B). The stub node isn't a device, so graph walks and port lookups
 * dead-end there (#220). Reassemble each pair of legs into one logical edge
 * with the real device endpoints and handles; other edges pass through as-is.
 */
export function collapseStubEdges(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
): LogicalEdge[] {
  const stubNodeIds = new Set(
    nodes.filter((n) => n.type === "stub-label").map((n) => n.id),
  );
  const logical: LogicalEdge[] = [];
  const stubLegsByLink = new Map<string, Partial<LogicalEdge>>();

  for (const e of edges) {
    if (!e.data) continue;
    const link = e.data.linkedConnectionId;
    if (!link) {
      logical.push({
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        signalType: e.data.signalType,
      });
      continue;
    }
    // The source-side leg keeps the real source (its target is the stub node);
    // the target-side leg keeps the real target.
    const entry = stubLegsByLink.get(link) ?? { signalType: e.data.signalType };
    if (stubNodeIds.has(e.target)) {
      entry.source = e.source;
      entry.sourceHandle = e.sourceHandle;
    }
    if (stubNodeIds.has(e.source)) {
      entry.target = e.target;
      entry.targetHandle = e.targetHandle;
    }
    stubLegsByLink.set(link, entry);
  }

  for (const entry of stubLegsByLink.values()) {
    if (entry.source != null && entry.target != null) {
      logical.push(entry as LogicalEdge);
    }
  }
  return logical;
}

/**
 * Every network link between two real devices. Stub legs are rejoined, and a run cabled
 * through patch panels or wall plates (A → rear of jack 5, front of jack 5 → B) becomes one
 * A→B link, however many panels it crosses. A run that ends at a jack with nothing on the
 * other face reaches no device, so it is left out. (Patches made in the Patch Bay need
 * nothing here: those stay one A→B edge.)
 */
export function networkLinks(nodes: SchematicNode[], edges: ConnectionEdge[]): LogicalEdge[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const isNetwork = (e: LogicalEdge) => NETWORK_SIGNAL_TYPES.has(e.signalType);
  const key = (nodeId: string, handle: string | null | undefined) => `${nodeId}|${handle ?? ""}`;

  /** The jack's other face when this end lands on a passthrough port, else undefined. */
  const throughJack = (nodeId: string, handle: string | null | undefined) => {
    const port = resolvePort(nodeMap.get(nodeId), handle);
    return port?.direction === "passthrough" ? { handle: oppositeFaceHandle(port, handle!) } : undefined;
  };

  const segments = collapseStubEdges(nodes, edges);
  const byEnd = new Map<string, LogicalEdge[]>();
  for (const e of segments) {
    for (const k of [key(e.source, e.sourceHandle), key(e.target, e.targetHandle)]) {
      byEnd.set(k, [...(byEnd.get(k) ?? []), e]);
    }
  }

  const links: LogicalEdge[] = [];
  const joined = new Set<string>();
  for (const first of segments) {
    const sourceJack = throughJack(first.source, first.sourceHandle);
    const targetJack = throughJack(first.target, first.targetHandle);
    if (!sourceJack && !targetJack) {
      if (isNetwork(first)) links.push(first);
      continue;
    }
    if (sourceJack && targetJack) continue; // panel to panel: picked up from the run's device end

    const forward = !sourceJack;
    const start = forward
      ? { node: first.source, handle: first.sourceHandle }
      : { node: first.target, handle: first.targetHandle };
    const seen = new Set<LogicalEdge>([first]);
    let node = forward ? first.target : first.source;
    let handle = forward ? first.targetHandle : first.sourceHandle;
    let signal = isNetwork(first) ? first.signalType : undefined;
    let jack = forward ? targetJack : sourceJack;
    while (jack) {
      const from = key(node, jack.handle);
      const next = jack.handle ? byEnd.get(from)?.find((e) => !seen.has(e)) : undefined;
      if (!next) break;
      seen.add(next);
      if (isNetwork(next)) signal ??= next.signalType;
      const atSource = key(next.source, next.sourceHandle) === from;
      node = atSource ? next.target : next.source;
      handle = atSource ? next.targetHandle : next.sourceHandle;
      jack = throughJack(node, handle);
    }
    if (jack || !signal) continue; // dead end, or not a network run

    // Each run is walked from both of its ends; keep it once.
    const run = [key(start.node, start.handle), key(node, handle)].sort().join("~");
    if (joined.has(run)) continue;
    joined.add(run);
    const near = { source: start.node, sourceHandle: start.handle, target: node, targetHandle: handle };
    const far = { source: node, sourceHandle: handle, target: start.node, targetHandle: start.handle };
    links.push({ ...(forward ? near : far), signalType: signal });
  }
  return links;
}

/**
 * BFS from startNodeId across network-type edges only, collecting all reachable
 * device nodes that have dhcpServer.enabled === true.
 *
 * VLAN-aware: if both endpoint ports of an edge have VLANs set and they differ,
 * the edge is not traversed (different broadcast domains).
 */
export function findReachableDhcpServers(
  startNodeId: string,
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
): ReachableDhcpServer[] {
  const nodeMap = new Map<string, SchematicNode>(nodes.map((n) => [n.id, n]));

  // Build adjacency map from network links, filtering by VLAN compatibility. The links
  // cross stubbed connections (#220) and patch panels, jack by jack: two devices on the
  // same panel aren't on the same network just because they share it.
  const adj = new Map<string, Set<string>>();
  for (const edge of networkLinks(nodes, edges)) {
    const s = edge.source;
    const t = edge.target;

    // Check VLAN compatibility: if both ports have VLANs and they differ, skip
    const srcPort = resolvePort(nodeMap.get(s), edge.sourceHandle);
    const tgtPort = resolvePort(nodeMap.get(t), edge.targetHandle);
    const srcVlan = srcPort?.networkConfig?.vlan;
    const tgtVlan = tgtPort?.networkConfig?.vlan;
    if (srcVlan != null && tgtVlan != null && srcVlan !== tgtVlan) continue;

    if (!adj.has(s)) adj.set(s, new Set());
    if (!adj.has(t)) adj.set(t, new Set());
    adj.get(s)!.add(t);
    adj.get(t)!.add(s);
  }

  const visited = new Set<string>();
  const queue: string[] = [startNodeId];
  const results: ReachableDhcpServer[] = [];

  while (queue.length > 0) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);

    const node = nodeMap.get(id);
    if (node?.type === "device") {
      const data = node.data as DeviceData;
      if (data.dhcpServer?.enabled) {
        results.push({ nodeId: id, deviceLabel: data.label, config: data.dhcpServer });
      }
    }

    for (const neighbor of adj.get(id) ?? []) {
      if (!visited.has(neighbor)) queue.push(neighbor);
    }
  }

  return results;
}

export interface DhcpWarning {
  nodeId: string;
  portId: string;
  type: "no-server" | "ip-in-range" | "subnet-conflict";
  message: string;
}

/**
 * Produce DHCP warnings for a set of network report rows:
 * - "no-server": port has dhcp: true (client) but no reachable DHCP server
 * - "ip-in-range": port has a static IP inside a reachable DHCP server's pool
 */
export function computeDhcpWarnings(
  rows: { nodeId: string; portId: string; ip: string; dhcp: boolean }[],
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
): DhcpWarning[] {
  const cache = new Map<string, ReachableDhcpServer[]>();
  const warnings: DhcpWarning[] = [];

  for (const row of rows) {
    if (!cache.has(row.nodeId)) {
      cache.set(row.nodeId, findReachableDhcpServers(row.nodeId, nodes, edges));
    }
    const servers = cache.get(row.nodeId)!;

    if (row.dhcp) {
      if (servers.length === 0) {
        warnings.push({
          nodeId: row.nodeId,
          portId: row.portId,
          type: "no-server",
          message: "DHCP client with no reachable DHCP server",
        });
      }
    } else if (row.ip) {
      for (const srv of servers) {
        const { rangeStart, rangeEnd } = srv.config;
        if (rangeStart && rangeEnd && isIpInDhcpRange(row.ip, rangeStart, rangeEnd)) {
          warnings.push({
            nodeId: row.nodeId,
            portId: row.portId,
            type: "ip-in-range",
            message: `Static IP ${row.ip} is inside DHCP pool of ${srv.deviceLabel} (${rangeStart}–${rangeEnd})`,
          });
          break;
        }
      }
    }
  }

  return warnings;
}

/** Compute the network address from an IP and subnet mask (IP & mask). */
function computeNetworkAddress(ip: string, mask: string): number | null {
  const ipNum = ipToNumber(ip);
  const maskNum = ipToNumber(mask);
  if (ipNum === null || maskNum === null) return null;
  return (ipNum & maskNum) >>> 0;
}

export interface SubnetConflict {
  nodeId: string;
  portId: string;
  message: string;
}

/**
 * For each network edge, if both endpoint ports have IP + subnet configured,
 * check that they're on the same network. Different network addresses across
 * a direct connection is almost always a misconfiguration.
 */
export function computeSubnetConflicts(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
): SubnetConflict[] {
  const nodeMap = new Map<string, SchematicNode>(nodes.map((n) => [n.id, n]));
  const conflicts: SubnetConflict[] = [];
  const seen = new Set<string>();

  // Links between real devices, through stubs (#220) and patch panels
  for (const edge of networkLinks(nodes, edges)) {
    const srcPort = resolvePort(nodeMap.get(edge.source), edge.sourceHandle);
    const tgtPort = resolvePort(nodeMap.get(edge.target), edge.targetHandle);
    if (!srcPort?.networkConfig || !tgtPort?.networkConfig) continue;

    const srcIp = srcPort.networkConfig.ip;
    const srcMask = srcPort.networkConfig.subnetMask;
    const tgtIp = tgtPort.networkConfig.ip;
    const tgtMask = tgtPort.networkConfig.subnetMask;

    if (!srcIp || !srcMask || !tgtIp || !tgtMask) continue;
    if (!isValidIpv4(srcIp) || !isValidSubnetMask(srcMask)) continue;
    if (!isValidIpv4(tgtIp) || !isValidSubnetMask(tgtMask)) continue;

    const srcNet = computeNetworkAddress(srcIp, srcMask);
    const tgtNet = computeNetworkAddress(tgtIp, tgtMask);
    if (srcNet === null || tgtNet === null) continue;
    if (srcNet === tgtNet && srcMask === tgtMask) continue;

    const srcNode = nodeMap.get(edge.source);
    const tgtNode = nodeMap.get(edge.target);
    const srcLabel = srcNode?.type === "device" ? (srcNode.data as DeviceData).label : "?";
    const tgtLabel = tgtNode?.type === "device" ? (tgtNode.data as DeviceData).label : "?";

    // Warn on source port (deduplicate)
    const srcKey = `${edge.source}:${srcPort.id}`;
    if (!seen.has(srcKey)) {
      seen.add(srcKey);
      conflicts.push({
        nodeId: edge.source,
        portId: srcPort.id,
        message: `Subnet mismatch with ${tgtLabel} (${tgtPort.label}) — ${srcIp}/${srcMask} vs ${tgtIp}/${tgtMask}`,
      });
    }
    // Warn on target port (deduplicate)
    const tgtKey = `${edge.target}:${tgtPort.id}`;
    if (!seen.has(tgtKey)) {
      seen.add(tgtKey);
      conflicts.push({
        nodeId: edge.target,
        portId: tgtPort.id,
        message: `Subnet mismatch with ${srcLabel} (${srcPort.label}) — ${tgtIp}/${tgtMask} vs ${srcIp}/${srcMask}`,
      });
    }
  }

  return conflicts;
}
