import { memo, useMemo } from "react";
import { EdgeLabelRenderer } from "@xyflow/react";
import { useShallow } from "zustand/react/shallow";
import { useDisplayLabel } from "../labelCaseUtils";
import { revealNodes } from "../paneStore";
import { leavingCableLabel, type LeavingCable } from "../roomViews";
import { getPortAbsolutePositions } from "../snapUtils";
import { useSchematicStore } from "../store";
import { edgesById, nodesById } from "../storeLookups";
import { STUB_GAP } from "../stubPlacement";
import { signalCssColor } from "../typeRegistry";
import { useTypeRegistryVersion } from "../hooks/useTypeRegistryVersion";
import type { SchematicNode } from "../types";

interface PortTags {
  key: string;
  x: number;
  y: number;
  right: boolean;
  tags: { edgeId: string; farNodeId: string; text: string; color: string; selected: boolean }[];
}

/**
 * In a room's tab, a tag at every port whose cable goes on to a device outside the room. It
 * looks like a stub tag but isn't one: the connection stays whole, and is drawn whole on the
 * Schematic page. A click goes to the other end; a right-click opens the cable's menu.
 */
function LeavingCableTags({ cables }: { cables: LeavingCable[] }) {
  useTypeRegistryVersion(); // community signal colours resolve once registered
  const displayLabel = useDisplayLabel();
  const s = useSchematicStore(
    useShallow((st) => ({
      nodes: st.nodes,
      edges: st.edges,
      signalColors: st.signalColors,
      hiddenSignalTypes: st.hiddenSignalTypes,
      showArrow: st.stubLabelShowArrow,
      showPort: st.stubLabelShowPort,
      useShortNames: st.useShortNames,
      wrapDeviceLabels: st.wrapDeviceLabels,
    })),
  );

  const ports = useMemo(() => {
    const nodes = nodesById(s.nodes);
    const edges = edgesById(s.edges);
    const hidden = new Set(s.hiddenSignalTypes ? s.hiddenSignalTypes.split(",") : []);
    const positions = new Map<string, ReturnType<typeof getPortAbsolutePositions>>();
    const byPort = new Map<string, PortTags>();
    for (const cable of cables) {
      const edge = edges.get(cable.edgeId);
      const device = nodes.get(cable.nodeId);
      if (!edge?.data || !device || hidden.has(edge.data.signalType)) continue;
      let at = positions.get(device.id);
      if (!at) {
        at = getPortAbsolutePositions(device, nodes as Map<string, SchematicNode>, s);
        positions.set(device.id, at);
      }
      const port = at.find((p) => p.handleId === cable.handleId);
      if (!port) continue;
      const right = port.side === "right";
      const key = `${device.id} ${port.handleId}`;
      const entry = byPort.get(key) ?? { key, x: port.absX, y: port.absY, right, tags: [] };
      entry.tags.push({
        edgeId: edge.id,
        farNodeId: cable.farNodeId,
        text: leavingCableLabel(cable, right, nodes, { showArrow: s.showArrow, showPort: s.showPort, displayLabel }),
        color: edge.data.color ?? s.signalColors?.[edge.data.signalType] ?? signalCssColor(edge.data.signalType),
        selected: !!edge.selected,
      });
      byPort.set(key, entry);
    }
    return [...byPort.values()];
  }, [cables, s, displayLabel]);

  return (
    <EdgeLabelRenderer>
      {ports.map(({ key, x, y, right, tags }) => (
        <div
          key={key}
          data-cable-label=""
          className="nodrag nopan"
          style={{
            position: "absolute",
            display: "flex",
            flexDirection: right ? "row" : "row-reverse",
            alignItems: "center",
            gap: 4,
            transform: `translate(${right ? "0%" : "-100%"}, -50%) translate(${x}px, ${y}px)`,
          }}
        >
          <div style={{ width: STUB_GAP / 2, height: 2, background: tags[0].color }} />
          {tags.map((tag) => (
            <button
              key={tag.edgeId}
              type="button"
              data-leaving-cable={tag.edgeId}
              title="Go to the other end"
              onClick={() => {
                useSchematicStore.getState().selectEdges([tag.edgeId]);
                revealNodes([tag.farNodeId], { elsewhere: true });
                // Moving to another tab drops the selection; this cable is the point of the trip.
                useSchematicStore.getState().selectEdges([tag.edgeId]);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                useSchematicStore.setState({
                  edgeContextMenu: { edgeId: tag.edgeId, screenX: e.clientX, screenY: e.clientY, flowX: x, flowY: y },
                });
              }}
              // The size and type of a stub tag (StubLabelNode), so the two read alike.
              style={{
                pointerEvents: "all",
                cursor: "pointer",
                boxSizing: "border-box",
                height: 14,
                display: "flex",
                alignItems: "center",
                fontSize: 9,
                lineHeight: 1,
                fontFamily: "'Inter', system-ui, sans-serif",
                fontWeight: 500,
                whiteSpace: "nowrap",
                padding: "0 4px",
                borderRadius: 2,
                border: `1px solid ${tag.selected ? "#1a73e8" : tag.color}`,
                backgroundColor: "white",
                color: "#374151",
              }}
            >
              {tag.text}
            </button>
          ))}
        </div>
      ))}
    </EdgeLabelRenderer>
  );
}

export default memo(LeavingCableTags);
