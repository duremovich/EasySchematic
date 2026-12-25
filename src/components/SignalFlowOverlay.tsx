import { useDeferredValue, useEffect, useState, type CSSProperties } from "react";
import { computeSignalFlow } from "../signalFlow";
import { useSignalFlowView } from "../signalFlowView";
import { useSchematicStore } from "../store";

/** Keeps the directions up to date while View ▸ Show Signal Flow is on. Mounted once. */
export function SignalFlowDriver() {
  const on = useSignalFlowView((s) => s.on);
  return on ? <ActiveDriver /> : null;
}

function ActiveDriver() {
  // Deferred so dragging devices stays smooth; directions don't depend on positions anyway.
  const nodes = useDeferredValue(useSchematicStore((s) => s.nodes));
  const edges = useDeferredValue(useSchematicStore((s) => s.edges));
  const [capturing, setCapturing] = useState(false);

  // Exports leave the dots out. Hiding them with CSS isn't enough: html-to-image still copies
  // the elements, and their computed styles come out as black blobs.
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setCapturing(root.hasAttribute("data-export-capturing")));
    observer.observe(root, { attributeFilter: ["data-export-capturing"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    useSignalFlowView.setState({ flow: capturing ? new Map() : computeSignalFlow(nodes, edges) });
  }, [nodes, edges, capturing]);
  return null;
}

/** Dots that run along a connection the way the signal goes, plus a still arrow halfway. */
export default function SignalFlowOverlay({ id, path, color }: { id: string; path: string; color?: string }) {
  const flow = useSignalFlowView((s) => s.flow.get(id));
  if (!flow || !path) return null;
  return (
    <g className={`signal-flow signal-flow-${flow}`} data-print-hide style={{ color }}>
      <path className="signal-flow-dots" d={path} />
      {flow === "both" ? (
        <path className="signal-flow-dots signal-flow-return" d={path} />
      ) : (
        <path
          className="signal-flow-arrow"
          d={flow === "back" ? "M6,-6 L-6,0 L6,6 Z" : "M-6,-6 L6,0 L-6,6 Z"}
          style={{ offsetPath: `path("${path}")` } as CSSProperties}
        />
      )}
    </g>
  );
}
