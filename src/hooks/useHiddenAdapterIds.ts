import { useMemo } from "react";
import { resolveHiddenAdapterIds } from "../adapterVisibility";
import { useSchematicStore } from "../store";

/** The adapters hidden right now, for pages and reports. The store's own
 *  `hiddenAdapterNodeIds` is only refreshed when the schematic page routes, so it can be
 *  stale while another page is open. */
export function useHiddenAdapterIds(): ReadonlySet<string> {
  const nodes = useSchematicStore((s) => s.nodes);
  const edges = useSchematicStore((s) => s.edges);
  const hideAdapters = useSchematicStore((s) => s.hideAdapters);
  return useMemo(() => resolveHiddenAdapterIds(nodes, hideAdapters, edges), [nodes, hideAdapters, edges]);
}
