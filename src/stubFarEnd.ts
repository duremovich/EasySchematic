// The far end of a stubbed connection, seen from one of its legs.
//
// A stubbed connection is two legs sharing a linkedConnectionId, each running from a
// device port to a stub-label tag. Whatever stands at one leg's device end — a stub tag,
// a continuation pill, a patch panel jack — names the device at the OTHER leg's device
// end. Every surface that does so walks here, so they can't drift apart.

import { hopHiddenAdapters, type RunEnd } from "./adapterVisibility";
import type { ConnectionEdge, SchematicNode } from "./types";

export interface StubLegFarEnd {
  /** The other leg of the connection. */
  partnerLeg: ConnectionEdge;
  /** The device — and port on it — the partner leg runs to. */
  far: RunEnd;
}

/**
 * Follow `ownLeg` across its stub to the far device.
 *
 * `side` is the side of the connection `ownLeg` is: "source" when it runs from the
 * connection's source device to its tag, "target" when it runs from its tag to the
 * target device — the same `side` the leg's own stub tag carries. The far device then
 * sits at the partner leg's target or source respectively.
 *
 * When that end is an inline adapter in `hiddenAdapterIds`, the walk continues to the
 * device the reader sees beyond it (#348). Callers that draw every adapter omit it.
 *
 * Null when no partner leg shares the link.
 */
export function resolveStubLegFarEnd(
  ownLeg: ConnectionEdge,
  linkedConnectionId: string,
  side: "source" | "target",
  nodes: readonly SchematicNode[],
  edges: readonly ConnectionEdge[],
  hiddenAdapterIds?: ReadonlySet<string>,
): StubLegFarEnd | null {
  const partnerLeg = edges.find(
    (e) => e.data?.linkedConnectionId === linkedConnectionId && e.id !== ownLeg.id,
  );
  if (!partnerLeg) return null;
  const far = hopHiddenAdapters(
    {
      nodeId: side === "source" ? partnerLeg.target : partnerLeg.source,
      handleId: (side === "source" ? partnerLeg.targetHandle : partnerLeg.sourceHandle) ?? null,
    },
    partnerLeg.id,
    nodes,
    edges,
    hiddenAdapterIds,
  );
  return { partnerLeg, far };
}
