import { memo } from "react";
import type { NodeProps } from "@xyflow/react";
import type { WaypointNode as WaypointNodeType } from "../types";
import { useSchematicStore } from "../store";
import { linesWithSelectedHandle } from "../waypointSync";

function WaypointNodeComponent({ data, selected }: NodeProps<WaypointNodeType>) {
  // A handle on a bundle's trunk shows with any of the bundle's connections (#399).
  const edgeSelected = useSchematicStore((s) => {
    if (data.bundleId) return s.edges.some((e) => e.data?.bundleId === data.bundleId && e.selected);
    const edge = s.edges.find((e) => e.id === data.edgeId);
    return edge?.selected === true;
  });

  // Picking one handle deselects its cable; the line's other handles stay, greyed out.
  const siblingSelected = useSchematicStore((s) => linesWithSelectedHandle(s.nodes).has(data.edgeId));

  const visible = selected || edgeSelected || siblingSelected;
  const dimmed = !selected && !edgeSelected;

  // r=5 visible dot when its edge, or another handle on it, is selected (matches the old in-edge circle).
  // When not visible, render an invisible point — React Flow still hit-tests
  // it for box-select via its internal rect, but we drop pointer-events so
  // clicks pass through to the edge underneath.
  const size = visible ? 10 : 6;
  const half = size / 2;

  // data-print-hide makes the existing PDF export CSS hide handles only during
  // actual capture (data-export-capturing). They stay visible/draggable in
  // print view (F9) so users can fine-tune routing while seeing page bounds.
  return (
    <div
      data-print-hide
      title={data.bundleId ? "Bundle handle" : undefined}
      style={{
        width: size,
        height: size,
        marginLeft: -half,
        marginTop: -half,
        borderRadius: "50%",
        background: visible ? "white" : "transparent",
        border: visible ? `2px solid ${selected ? "#0b57d0" : dimmed ? "#9ca3af" : data.bundleId ? "#475569" : "#1a73e8"}` : "none",
        opacity: dimmed ? 0.7 : 1,
        boxShadow: selected ? "0 0 0 2px rgba(26,115,232,0.25)" : "none",
        cursor: "grab",
        pointerEvents: visible ? "all" : "none",
      }}
    />
  );
}

export default memo(WaypointNodeComponent);
