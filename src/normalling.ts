/**
 * Patchbay normalling: which passthrough circuit feeds which while nothing is patched in.
 *
 * The link is stored on the SOURCE circuit only (the top jack of a patchbay column):
 * `source.normalledTo = destination.id`, `source.normalling = "full" | "half" | "none"`.
 * The direction matters for half-normal, where patching the source taps the signal and
 * patching the destination breaks it. "none" keeps a pair together while it is programmed
 * non-normal, as on a programmable bay.
 */

import type { Port } from "./types";

export type Normalling = NonNullable<Port["normalling"]>;

export const NORMALLING_LABELS: Record<Normalling, string> = {
  full: "Full normal",
  half: "Half normal",
  none: "Non-normal",
};

export interface NormalLink {
  /** The other circuit of the pair. */
  partnerId: string;
  type: Normalling;
  /** Which end of the link this circuit is. */
  role: "source" | "destination";
}

/** Every normalled circuit's link, seen from both ends. Links that point at a port which is
 *  gone or isn't a passthrough circuit are ignored, and a circuit has one partner at most. */
export function normalLinks(ports: readonly Port[]): Map<string, NormalLink> {
  const passthrough = new Set(ports.filter((p) => p.direction === "passthrough").map((p) => p.id));
  const links = new Map<string, NormalLink>();
  for (const p of ports) {
    const to = p.normalledTo;
    if (!to || to === p.id || !passthrough.has(p.id) || !passthrough.has(to)) continue;
    if (links.has(p.id) || links.has(to)) continue;
    const type = p.normalling ?? "none";
    links.set(p.id, { partnerId: to, type, role: "source" });
    links.set(to, { partnerId: p.id, type, role: "destination" });
  }
  return links;
}

export function unlinked<T extends Port>(port: T): T {
  const { normalledTo: _n, normalling: _m, ...rest } = port;
  return rest as T;
}

/**
 * Carry links over to new port ids. `ports` already have their new ids; `idMap` is old id →
 * new id and must cover every port a link may still point at. A link is dropped when its other
 * end didn't come along, or when either end is no longer a passthrough circuit.
 */
export function remapNormals<T extends Port>(ports: T[], idMap: ReadonlyMap<string, string>): T[] {
  const circuits = new Set(ports.filter((p) => p.direction === "passthrough").map((p) => p.id));
  return ports.map((p) => {
    if (!p.normalledTo) return p;
    const to = idMap.get(p.normalledTo);
    return to && circuits.has(p.id) && circuits.has(to) ? { ...p, normalledTo: to } : unlinked(p);
  });
}

/** Drop links to ports that no longer exist or are no longer passthrough circuits (the editor keeps them until Apply, so that
 *  undoing a delete brings the pair back). */
export function pruneNormals<T extends Port>(ports: T[]): T[] {
  return remapNormals(ports, new Map(ports.map((p) => [p.id, p.id])));
}

/** Normal `sourceId` to `destinationId`, or clear the source's pair when there is no
 *  destination. Both circuits leave whatever pair they were in first. */
export function setNormal<T extends Port>(
  ports: T[],
  sourceId: string,
  destinationId: string | undefined,
  type: Normalling,
): T[] {
  const touched = new Set([sourceId, ...(destinationId ? [destinationId] : [])]);
  return ports.map((p) => {
    if (p.id === sourceId && destinationId) return { ...p, normalledTo: destinationId, normalling: type };
    return touched.has(p.id) || (p.normalledTo && touched.has(p.normalledTo)) ? unlinked(p) : p;
  });
}

/**
 * Wire the passthrough circuits as a two-row patchbay: the first half of the list is the top
 * row, the second half the bottom row, and each top jack normals to the one below it. An odd
 * circuit out stays unpaired. Replaces any pairing already there.
 */
export function normalTopToBottom<T extends Port>(ports: T[], type: Normalling): T[] {
  const circuits = ports.filter((p) => p.direction === "passthrough");
  const half = Math.floor(circuits.length / 2);
  const below = new Map(circuits.slice(0, half).map((p, i) => [p.id, circuits[half + i].id]));
  return ports.map((p) => {
    if (p.direction !== "passthrough") return p;
    const to = below.get(p.id);
    return to ? { ...p, normalledTo: to, normalling: type } : unlinked(p);
  });
}
