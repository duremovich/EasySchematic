import { memo } from "react";
import type { NodeProps } from "@xyflow/react";
import type { BundleJunctionNode as BundleJunctionNodeType } from "../types";
import { trunkRouteId } from "../bundles";
import HandleDot from "./HandleDot";

/**
 * A bundle's draggable break-in / break-out point — the gather (role "in") and fan
 * (role "out") ends of the shared trunk. Pure POSITION ANCHOR: no edges attach, the
 * router reads its position as the comb's gather/fan point, and dragging it reroutes
 * the comb via the node digest.
 */
function BundleJunctionNodeComponent({ data, selected }: NodeProps<BundleJunctionNodeType>) {
  return (
    <HandleDot
      lineId={trunkRouteId(data.bundleId)}
      bundleId={data.bundleId}
      end
      selected={selected}
      title={data.role === "in" ? "Where the cables join the bundle" : "Where the cables leave the bundle"}
    />
  );
}

export default memo(BundleJunctionNodeComponent);
