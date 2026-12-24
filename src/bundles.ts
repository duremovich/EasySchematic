import type { ConnectionEdge, BundleMeta, SchematicNode, BundleJunctionNode, WaypointNode } from "./types";
import { GRID_SIZE } from "./gridConstants";
import { parentOffsetFromMap } from "./snapUtils";

/** React Flow node type for a bundle's break-in / break-out anchor. */
export const BUNDLE_JUNCTION_TYPE = "bundle-junction" as const;

let bundleCounter = 0;
/** Fresh bundle id (mirrors the linked-connection id scheme). */
export function newBundleId(): string {
  bundleCounter += 1;
  return `bundle-${Date.now().toString(36)}-${bundleCounter}`;
}

/** Edges belonging to a bundle. */
export function bundleMembers(edges: ConnectionEdge[], id: string): ConnectionEdge[] {
  return edges.filter((e) => e.data?.bundleId === id);
}

/** The break-in / break-out anchor nodes for a bundle (either may be missing until the
 *  heal pass spawns it — see reconcileBundleJunctions). Pure; callers read positions off
 *  the returned nodes. */
export function bundleJunctionsFor(
  nodes: SchematicNode[],
  id: string,
): { in?: BundleJunctionNode; out?: BundleJunctionNode } {
  let inNode: BundleJunctionNode | undefined;
  let outNode: BundleJunctionNode | undefined;
  for (const n of nodes) {
    if (n.type !== BUNDLE_JUNCTION_TYPE) continue;
    const jn = n as BundleJunctionNode;
    if (jn.data.bundleId !== id) continue;
    if (jn.data.role === "in") inNode = jn;
    else if (jn.data.role === "out") outNode = jn;
  }
  return { in: inNode, out: outNode };
}

/** Deterministic id for a bundle's break-in / break-out anchor node. Deterministic so the
 *  heal pass is idempotent (existence check by id) and paste can derive the new id from the
 *  remapped bundle id. */
export function junctionNodeId(bundleId: string, role: "in" | "out"): string {
  return `bj-${bundleId}-${role}`;
}

/** Gap (px) between a member device cluster and its break-in/out anchor — mirrors
 *  computeBundleTrunk's default. Two routing cells. */
const JUNCTION_GAP = 2 * GRID_SIZE;
/** Match the waypoint-node z so junctions sit above (elevated) edges and stay clickable. */
const JUNCTION_Z_INDEX = 100;
/** Routing grid (px). Junction anchors are snapped to it so the drawn trunk — which the
 *  router A*-snaps to this grid — passes exactly through the handle (no few-px float). */
const snapGrid = (v: number) => Math.round(v / GRID_SIZE) * GRID_SIZE;

/** Absolute bounding box (left/right edge + vertical center) of a node, walking the parent
 *  chain so devices nested in rooms resolve correctly. measured size supersedes the 180×60
 *  device fallback once React Flow has measured. */
function absNodeBox(
  n: SchematicNode,
  nodeMap: Map<string, SchematicNode>,
): { left: number; right: number; centerY: number } {
  let x = n.position.x;
  let y = n.position.y;
  let pid = n.parentId;
  while (pid) {
    const p = nodeMap.get(pid);
    if (!p) break;
    x += p.position.x;
    y += p.position.y;
    pid = p.parentId;
  }
  const w = (n.measured?.width as number | undefined) ?? (n.width as number | undefined) ?? 144;
  const h = (n.measured?.height as number | undefined) ?? (n.height as number | undefined) ?? 48;
  return { left: x, right: x + w, centerY: y + h / 2 };
}

/** Resolves a member edge's actual connection-point Y at one end (e.g. from the live routed
 *  waypoints, whose first/last points are the exact pins). Return null when unknown. */
export type MemberEndpointY = (edge: ConnectionEdge, end: "source" | "target") => number | null;

/** Estimate a bundle's break-in (source side) / break-out (target side) anchor positions.
 *
 *  Trunk Y comes from the median of member CONNECTION-POINT Ys when the caller can resolve
 *  them (`endpointY` — the store passes routed-waypoint pins); otherwise from device-box
 *  centerY. The port-level Y matters: a bundle leaving 8 ports near the top of a 1400px-tall
 *  console must sit at those ports, not at the console's center — device centerY put the
 *  junction hundreds of px below every member cable (Esther Musical A001 bundle). X always
 *  comes from device boxes (cluster edge + gap). Returns null when fewer than 2 members
 *  resolve to both a source and target node (can't place a meaningful trunk). */
export function estimateBundleJunctionPositions(
  members: ConnectionEdge[],
  nodes: SchematicNode[],
  endpointY?: MemberEndpointY,
): { in: { x: number; y: number }; out: { x: number; y: number } } | null {
  const nodeMap = new Map(nodes.map((n) => [n.id, n] as const));
  const srcRights: number[] = [];
  const tgtLefts: number[] = [];
  const ys: number[] = [];
  for (const m of members) {
    const s = nodeMap.get(m.source);
    const t = nodeMap.get(m.target);
    if (!s || !t) continue;
    const sb = absNodeBox(s, nodeMap);
    const tb = absNodeBox(t, nodeMap);
    srcRights.push(sb.right);
    tgtLefts.push(tb.left);
    const sy = endpointY?.(m, "source");
    const ty = endpointY?.(m, "target");
    ys.push(sy ?? sb.centerY, ty ?? tb.centerY);
  }
  if (srcRights.length < 2) return null;
  ys.sort((a, b) => a - b);
  const medY = ys.length % 2
    ? ys[(ys.length - 1) / 2]
    : Math.round((ys[ys.length / 2 - 1] + ys[ys.length / 2]) / 2);
  const trunkY = snapGrid(medY);
  return {
    in: { x: snapGrid(Math.max(...srcRights) + JUNCTION_GAP), y: trunkY },
    out: { x: snapGrid(Math.min(...tgtLefts) - JUNCTION_GAP), y: trunkY },
  };
}

/** Heal a node set so every live bundle (≥2 member connections — matches gcBundles liveness)
 *  owns exactly its break-in and break-out anchors, and no orphan junctions (bundle dissolved
 *  or dropped below 2 members) linger.
 *
 *  Idempotent. Unlike fully-derived waypoint nodes, existing junctions are LEFT IN PLACE —
 *  their positions are user-owned (draggable, sticky). This pass only SPAWNS the missing
 *  anchors (from member device geometry) and REMOVES orphans; it never repositions a junction
 *  that already exists. Returns the same `nodes` reference when nothing changes. */
export function reconcileBundleJunctions(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  endpointY?: MemberEndpointY,
): SchematicNode[] {
  const counts = new Map<string, number>();
  for (const e of edges) {
    const id = e.data?.bundleId;
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const live = new Set<string>();
  for (const [id, c] of counts) if (c >= 2) live.add(id);

  // Survey existing junctions: count orphans (bundle no longer live) and record which roles
  // each live bundle already has.
  const presentRoles = new Map<string, Set<"in" | "out">>();
  let orphanCount = 0;
  for (const n of nodes) {
    if (n.type !== BUNDLE_JUNCTION_TYPE) continue;
    const jn = n as BundleJunctionNode;
    if (!live.has(jn.data.bundleId)) {
      orphanCount++;
      continue;
    }
    let roles = presentRoles.get(jn.data.bundleId);
    if (!roles) {
      roles = new Set();
      presentRoles.set(jn.data.bundleId, roles);
    }
    roles.add(jn.data.role);
  }

  const missing: { bundleId: string; role: "in" | "out" }[] = [];
  for (const id of live) {
    const roles = presentRoles.get(id);
    if (!roles || !roles.has("in")) missing.push({ bundleId: id, role: "in" });
    if (!roles || !roles.has("out")) missing.push({ bundleId: id, role: "out" });
  }

  if (orphanCount === 0 && missing.length === 0) return nodes;

  const kept = orphanCount === 0
    ? nodes
    : nodes.filter(
        (n) => n.type !== BUNDLE_JUNCTION_TYPE || live.has((n as BundleJunctionNode).data.bundleId),
      );

  if (missing.length === 0) return kept;

  // Spawn missing anchors at estimated positions. A bundle whose geometry can't be resolved
  // (members reference missing nodes) is skipped — the router falls back to computeBundleTrunk.
  const posCache = new Map<string, ReturnType<typeof estimateBundleJunctionPositions>>();
  const spawned: BundleJunctionNode[] = [];
  for (const { bundleId, role } of missing) {
    let pos = posCache.get(bundleId);
    if (pos === undefined) {
      pos = estimateBundleJunctionPositions(bundleMembers(edges, bundleId), nodes, endpointY);
      posCache.set(bundleId, pos);
    }
    if (!pos) continue;
    const node: BundleJunctionNode = {
      id: junctionNodeId(bundleId, role),
      type: BUNDLE_JUNCTION_TYPE,
      position: { ...(role === "in" ? pos.in : pos.out) },
      data: { bundleId, role, placed: false },
      zIndex: JUNCTION_Z_INDEX,
    };
    spawned.push(node);
  }

  if (spawned.length === 0) return kept;
  return [...kept, ...spawned];
}

interface Pt { x: number; y: number }

/** Id of a bundle's synthetic trunk route in `routedEdges`. */
export const trunkRouteId = (bundleId: string) => `bundle:${bundleId}`;

/** reconcileBundleJunctions, plus the nodes for each trunk the user has routed (#399): one
 *  handle per inner point of `trunkWaypoints`, and the break-in / break-out anchors moved
 *  onto its ends so every handle sits on the drawn trunk. Bundles without `trunkWaypoints`
 *  are left exactly as reconcileBundleJunctions leaves them. */
export function reconcileBundleNodes(
  nodes: SchematicNode[],
  edges: ConnectionEdge[],
  bundles: Record<string, BundleMeta>,
  endpointY?: MemberEndpointY,
): SchematicNode[] {
  const base = reconcileBundleJunctions(nodes, edges, endpointY);
  const ends = new Map<string, Pt>();
  const handles = new Map<string, WaypointNode>();
  for (const [bundleId, meta] of Object.entries(bundles)) {
    const pts = meta.trunkWaypoints;
    if (!pts || pts.length < 2 || bundleMembers(edges, bundleId).length < 2) continue;
    ends.set(junctionNodeId(bundleId, "in"), pts[0]);
    ends.set(junctionNodeId(bundleId, "out"), pts[pts.length - 1]);
    pts.slice(1, -1).forEach((p, index) => {
      const edgeId = trunkRouteId(bundleId);
      const id = `wp-${edgeId}-${index}`;
      handles.set(id, {
        id, type: "waypoint", position: { x: p.x, y: p.y },
        data: { edgeId, index, bundleId }, zIndex: JUNCTION_Z_INDEX,
      });
    });
  }
  const isTrunkHandle = (n: SchematicNode) => n.type === "waypoint" && !!n.data.bundleId;
  if (ends.size === 0 && !base.some(isTrunkHandle)) return base;

  const nodeMap = new Map(base.map((n) => [n.id, n] as const));
  let changed = false;
  const out: SchematicNode[] = [];
  for (const n of base) {
    if (isTrunkHandle(n)) {
      const want = handles.get(n.id);
      handles.delete(n.id);
      if (want && want.position.x === n.position.x && want.position.y === n.position.y && !n.parentId) {
        out.push(n);
      } else {
        changed = true;
        if (want) out.push(n.selected ? { ...want, selected: true } : want);
      }
      continue;
    }
    const end = n.type === BUNDLE_JUNCTION_TYPE ? ends.get(n.id) : undefined;
    if (end) {
      const { dx, dy } = parentOffsetFromMap(n, nodeMap);
      if (n.position.x + dx !== end.x || n.position.y + dy !== end.y) {
        changed = true;
        out.push({ ...n, position: { x: end.x - dx, y: end.y - dy } });
        continue;
      }
    }
    out.push(n);
  }
  if (!changed && handles.size === 0) return base;
  return [...out, ...handles.values()];
}

/** Read moved trunk handles and break-in / break-out anchors back into each routed trunk
 *  (the bundle counterpart of syncEdgesFromWaypointNodes). A bundle without
 *  `trunkWaypoints` keeps routing from its anchors alone. Same reference when unchanged. */
export function syncBundlesFromNodes(
  bundles: Record<string, BundleMeta>,
  nodes: SchematicNode[],
): Record<string, BundleMeta> {
  let next = bundles;
  let nodeMap: Map<string, SchematicNode> | undefined;
  for (const [bundleId, meta] of Object.entries(bundles)) {
    const pts = meta.trunkWaypoints;
    if (!pts || pts.length < 2) continue;
    nodeMap ??= new Map(nodes.map((n) => [n.id, n] as const));
    let moved = false;
    const synced = pts.map((p, i) => {
      const n = nodeMap!.get(
        i === 0 ? junctionNodeId(bundleId, "in")
          : i === pts.length - 1 ? junctionNodeId(bundleId, "out")
          : `wp-${trunkRouteId(bundleId)}-${i - 1}`,
      );
      if (!n) return p;
      const { dx, dy } = parentOffsetFromMap(n, nodeMap!);
      const at = { x: n.position.x + dx, y: n.position.y + dy };
      if (at.x === p.x && at.y === p.y) return p;
      moved = true;
      return at;
    });
    if (!moved) continue;
    const { unfrozenTrunkWaypoints: own, ...rest } = meta;
    // Moving only the break-in / break-out leaves the frozen handles as they were, so the
    // trunk still unfreezes, between its new ends. Moving a handle makes them all the user's.
    const endsOnly = own && synced.every((p, i) => i === 0 || i === pts.length - 1 || p === pts[i]);
    next = {
      ...next,
      [bundleId]: {
        ...rest,
        trunkWaypoints: synced,
        ...(endsOnly ? { unfrozenTrunkWaypoints: [synced[0], ...own.slice(1, -1), synced[synced.length - 1]] } : {}),
      },
    };
  }
  return next;
}

/** `trunkWaypoints` with the given handles (indexes among the inner points) removed.
 *  Undefined once none are left: the trunk auto-routes between its anchors again. */
export function withoutTrunkHandles(pts: Pt[], removed: ReadonlySet<number>): Pt[] | undefined {
  const next = pts.filter((_, i) => i === 0 || i === pts.length - 1 || !removed.has(i - 1));
  return next.length > 2 ? next : undefined;
}

/** Drop the trunk handles whose nodes are being deleted. */
export function spliceTrunkHandles(
  bundles: Record<string, BundleMeta>,
  removedNodes: WaypointNode[],
): Record<string, BundleMeta> {
  const removed = new Map<string, Set<number>>();
  for (const { data } of removedNodes) {
    if (!data.bundleId) continue;
    removed.set(data.bundleId, (removed.get(data.bundleId) ?? new Set()).add(data.index));
  }
  let next = bundles;
  for (const [id, indexes] of removed) {
    const meta = bundles[id];
    if (!meta?.trunkWaypoints) continue;
    const { trunkWaypoints, unfrozenTrunkWaypoints: _own, ...rest } = meta;
    const kept = withoutTrunkHandles(trunkWaypoints, indexes);
    next = { ...next, [id]: kept ? { ...rest, trunkWaypoints: kept } : rest };
  }
  return next;
}

/** Nearest point on a polyline: how far off it is, how far along, and on which segment. */
function nearestOnPath(path: Pt[], at: Pt): { x: number; y: number; dist: number; along: number; seg: number } {
  let best = { x: at.x, y: at.y, dist: Infinity, along: 0, seg: 0 };
  let travelled = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len === 0) continue;
    const t = Math.max(0, Math.min(1, ((at.x - a.x) * (b.x - a.x) + (at.y - a.y) * (b.y - a.y)) / (len * len)));
    const x = a.x + t * (b.x - a.x), y = a.y + t * (b.y - a.y);
    const dist = Math.hypot(at.x - x, at.y - y);
    if (dist < best.dist) best = { x, y, dist, along: travelled + t * len, seg: i };
    travelled += len;
  }
  return best;
}

/** Whether a point picked on a member connection is on the section it shares with the rest
 *  of its bundle, rather than on its own split-out end. */
export function isOnTrunk(at: Pt, memberRoute: Pt[] | undefined, trunkRoute: Pt[] | undefined): boolean {
  if (!memberRoute || !trunkRoute || trunkRoute.length < 2) return false;
  return nearestOnPath(trunkRoute, at).dist <= nearestOnPath(memberRoute, at).dist + 0.5;
}

/** The route's points that are not on the trunk (see frozenHandles in store.ts). */
export function withoutTrunkPoints(points: Pt[], trunkRoute: Pt[]): Pt[] {
  return points.filter((p) => nearestOnPath(trunkRoute, p).dist >= 0.5);
}

/** A bundle with its trunk replaced by the user: undefined goes back to auto-routing. */
export function withTrunk(meta: BundleMeta, trunkWaypoints: Pt[] | undefined): BundleMeta {
  const { trunkWaypoints: _old, unfrozenTrunkWaypoints: _own, ...rest } = meta;
  return trunkWaypoints ? { ...rest, trunkWaypoints } : rest;
}

/** A bundle with every stored trunk point moved, for copy and paste. */
export function mapTrunk(meta: BundleMeta, move: (p: Pt) => Pt): BundleMeta {
  return {
    ...meta,
    ...(meta.trunkWaypoints ? { trunkWaypoints: meta.trunkWaypoints.map(move) } : {}),
    ...(meta.unfrozenTrunkWaypoints ? { unfrozenTrunkWaypoints: meta.unfrozenTrunkWaypoints.map(move) } : {}),
  };
}

/** Auto-route going off: hold a hand-routed trunk to its drawn route. */
export function freezeBundle(meta: BundleMeta, trunkRoute: Pt[] | undefined): BundleMeta {
  const own = meta.trunkWaypoints;
  if (!own || own.length < 3 || !trunkRoute || trunkRoute.length < 2) return meta;
  const frozen = freezeTrunk(own, trunkRoute);
  return frozen.length === own.length ? meta : { ...meta, trunkWaypoints: frozen, unfrozenTrunkWaypoints: own };
}

/** Auto-route coming on: back to the user's own trunk handles. */
export function unfreezeBundle(meta: BundleMeta): BundleMeta {
  return meta.unfrozenTrunkWaypoints ? withTrunk(meta, meta.unfrozenTrunkWaypoints) : meta;
}

/** `trunkWaypoints` with a handle on every bend of the drawn trunk as well as the user's own,
 *  so the trunk keeps its drawn shape once auto-routing stops choosing the bends. */
export function freezeTrunk(current: Pt[], trunkRoute: Pt[]): Pt[] {
  const own = current.slice(1, -1).map((p) => ({ p, hit: nearestOnPath(trunkRoute, p) }));
  if (own.some(({ hit }) => hit.dist >= 0.5)) return current; // not the route these handles drew
  const bends = trunkRoute.slice(1, -1)
    .filter((b) => !own.some(({ p }) => p.x === b.x && p.y === b.y))
    .map((p) => ({ p, hit: nearestOnPath(trunkRoute, p) }));
  const inner = [...own, ...bends].sort((a, b) => a.hit.along - b.hit.along);
  return [current[0], ...inner.map(({ p }) => ({ x: p.x, y: p.y })), current[current.length - 1]];
}

/** `trunkWaypoints` with a handle added where the user picked the drawn trunk. The ends are
 *  taken from the drawn trunk, so adding a handle does not move it. Null when the spot is
 *  already taken by another handle or by the break-in / break-out. */
export function addTrunkHandle(trunkRoute: Pt[], current: Pt[] | undefined, at: Pt): Pt[] | null {
  const hit = nearestOnPath(trunkRoute, at);
  const a = trunkRoute[hit.seg], b = trunkRoute[hit.seg + 1];
  const point = {
    x: Math.abs(a.x - b.x) < 1 ? a.x : snapGrid(hit.x),
    y: Math.abs(a.y - b.y) < 1 ? a.y : snapGrid(hit.y),
  };
  const handles = (current ?? []).slice(1, -1);
  const first = trunkRoute[0], last = trunkRoute[trunkRoute.length - 1];
  if ([first, ...handles, last].some((p) => p.x === point.x && p.y === point.y)) return null;
  const at0 = handles.findIndex((h) => nearestOnPath(trunkRoute, h).along > hit.along);
  handles.splice(at0 === -1 ? handles.length : at0, 0, point);
  return [first, ...handles, last].map((p) => ({ x: p.x, y: p.y }));
}

/** Split a bundled member's manual waypoints into the run that shapes its GATHER leg
 *  (source → break-in) and the run that shapes its FAN leg (break-out → target). A member
 *  always travels break-in → trunk → break-out; user waypoints customize the legs on either
 *  side. Order-preserving: the fan run starts at the first waypoint that sits closer
 *  (Manhattan) to the break-out than to the break-in — waypoints are an ordered path
 *  source→target, so re-sorting them would scramble a deliberate detour. Pure. */
export function splitMemberWaypoints(
  wps: { x: number; y: number }[] | undefined,
  entry: { x: number; y: number },
  exit: { x: number; y: number },
): { gather: { x: number; y: number }[]; fan: { x: number; y: number }[] } {
  if (!wps?.length) return { gather: [], fan: [] };
  const d = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const k = wps.findIndex((w) => d(w, exit) < d(w, entry));
  if (k === -1) return { gather: [...wps], fan: [] };
  return { gather: wps.slice(0, k), fan: wps.slice(k) };
}

/** Drop bundleId from edges whose bundle has <2 members or no meta, and delete those
 *  bundles. Returns the cleaned edges + bundles (pure; callers set()). */
export function gcBundles(
  edges: ConnectionEdge[],
  bundles: Record<string, BundleMeta>,
): { edges: ConnectionEdge[]; bundles: Record<string, BundleMeta> } {
  const counts = new Map<string, number>();
  for (const e of edges) {
    const id = e.data?.bundleId;
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const liveBundles: Record<string, BundleMeta> = {};
  for (const [id, meta] of Object.entries(bundles)) {
    if ((counts.get(id) ?? 0) >= 2) liveBundles[id] = meta;
  }
  const cleanedEdges = edges.map((e) => {
    const id = e.data?.bundleId;
    if (id && !liveBundles[id]) {
      const { bundleId: _b, ...rest } = e.data!;
      return { ...e, data: rest as ConnectionEdge["data"] };
    }
    return e;
  });
  return { edges: cleanedEdges, bundles: liveBundles };
}
