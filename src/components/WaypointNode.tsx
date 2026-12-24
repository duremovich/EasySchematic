import { memo } from "react";
import type { NodeProps } from "@xyflow/react";
import type { WaypointNode as WaypointNodeType } from "../types";
import HandleDot from "./HandleDot";

function WaypointNodeComponent({ data, selected }: NodeProps<WaypointNodeType>) {
  return (
    <HandleDot
      lineId={data.edgeId}
      bundleId={data.bundleId}
      selected={selected}
      title={data.bundleId ? "Bundle handle" : undefined}
    />
  );
}

export default memo(WaypointNodeComponent);
