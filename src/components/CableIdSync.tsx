import { useEffect, useMemo } from "react";
import { cableIdInputs, deviceLabelInputs } from "../cableIdInputs";
import { useSchematicStore } from "../store";

/** Keeps the cable-ID map current whichever page is open (#460). Renders nothing, and is a
 *  component of its own so that a change re-renders this rather than the whole app. */
export default function CableIdSync() {
  const nodes = useSchematicStore((s) => s.nodes);
  const edges = useSchematicStore((s) => s.edges);
  const cableNamingScheme = useSchematicStore((s) => s.cableNamingScheme);
  const cableIdDigest = useMemo(() => cableIdInputs(edges), [edges]);
  const labelDigest = useMemo(() => deviceLabelInputs(nodes), [nodes]);
  const nodeCount = nodes.length;
  useEffect(() => {
    useSchematicStore.getState().recomputeCableIds();
  }, [cableIdDigest, labelDigest, cableNamingScheme, nodeCount]);
  return null;
}
