import { useSchematicStore } from "../store";
import { trunkRouteId } from "../bundles";
import { linesWithSelectedHandle } from "../waypointSync";

interface HandleDotProps {
  /** The connection or bundle trunk (see trunkRouteId) the handle shapes. */
  lineId: string;
  /** Set for a handle that belongs to a whole bundle. */
  bundleId?: string;
  /** Where cables join or leave a bundle: solid, because it can be moved but not removed. */
  end?: boolean;
  selected?: boolean;
  title?: string;
}

/** The dot drawn for every routing handle: a cable's own, a bundle's, and a bundle's two
 *  ends. Hidden and click-through unless its cable, or another handle beside it, is picked. */
export default function HandleDot({ lineId, bundleId, end, selected, title }: HandleDotProps) {
  // A bundle's handles show with any of its connections (#399).
  const edgeSelected = useSchematicStore((s) =>
    bundleId
      ? s.edges.some((e) => e.data?.bundleId === bundleId && e.selected)
      : s.edges.find((e) => e.id === lineId)?.selected === true,
  );
  // Picking one handle deselects its cable; the handles beside it stay, greyed out.
  const siblingSelected = useSchematicStore((s) =>
    linesWithSelectedHandle(s.nodes, s.edges).has(bundleId ? trunkRouteId(bundleId) : lineId),
  );

  const visible = selected || edgeSelected || siblingSelected;
  const dimmed = !selected && !edgeSelected;
  const color = selected ? "#0b57d0" : dimmed ? "#9ca3af" : bundleId ? "#475569" : "#1a73e8";
  // When hidden, an invisible point: React Flow still hit-tests it for box-select, but
  // clicks pass through to the cable underneath.
  const size = visible ? (end ? 12 : 10) : 6;

  // data-print-hide keeps handles out of exports; they stay usable in print view (F9).
  return (
    <div
      data-print-hide
      title={title}
      style={{
        width: size,
        height: size,
        marginLeft: -size / 2,
        marginTop: -size / 2,
        borderRadius: "50%",
        background: !visible ? "transparent" : end ? color : "white",
        border: visible ? `2px solid ${end ? "white" : color}` : "none",
        opacity: dimmed ? 0.7 : 1,
        boxShadow: selected
          ? "0 0 0 2px rgba(26,115,232,0.25)"
          : visible && end ? `0 0 0 1px ${color}` : "none",
        cursor: "grab",
        pointerEvents: visible ? "all" : "none",
      }}
    />
  );
}
