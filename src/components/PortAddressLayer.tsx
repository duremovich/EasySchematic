import { useLayoutEffect } from "react";
import { EdgeLabelRenderer, useStoreApi } from "@xyflow/react";
import { useSchematicStore } from "../store";
import type { ConnectionEdge } from "../types";
import { endLabelsDrawn } from "../stubPlacement";
import { usePortAddressPlan } from "../portAddressStore";
import {
  nodeGeometry,
  planPortAddresses,
  PORT_ADDRESS_FONT_PX,
  PORT_ADDRESS_PAD_X,
  PORT_ADDRESS_START,
  type CableLabels,
} from "../portAddressLabel";

type State = ReturnType<typeof useSchematicStore.getState>;

/** The labels OffsetEdge draws on each cable, under the current view options. */
function drawnLabels(s: State): (edge: ConnectionEdge) => CableLabels {
  const tags = new Set(s.nodes.filter((n) => n.type === "stub-label").map((n) => n.id));
  return ({ id, source, target, data }) => {
    const ends = endLabelsDrawn(tags.has(source), tags.has(target));
    const custom = (text: string | undefined, drawn = true) => (s.showCustomLabels && drawn && text) || "";
    return {
      cableId: s.showCableIdLabels && !data?.hideCableId && !data?.hideLabel ? s.cableIdMap[id] ?? "" : "",
      source: custom(data?.sourceLabel, ends.source),
      middle: custom(data?.label),
      target: custom(data?.targetLabel, ends.target),
      midpoint: (data?.cableIdLabelMode ?? s.cableIdLabelMode) === "midpoint",
      midOffset: data?.cableIdMidOffset ?? s.cableIdMidOffset,
      gap: data?.cableIdGap ?? s.cableIdGap,
    };
  };
}

const PLAN_INPUTS = [
  "nodes", "edges", "routedEdges", "cableIdMap", "hiddenAdapterNodeIds", "showCableIdLabels", "showCustomLabels",
  "cableIdLabelMode", "cableIdMidOffset", "cableIdGap",
] as const satisfies readonly (keyof State)[];

/**
 * IP address / "DHCP" beside each configured port (#494). Drawn in the label layer, outside
 * every device's own box, so it can't change a device's size or move a port. Mounted only
 * while the view option is on.
 *
 * With several canvases open, the `lead` one plans for all of them; `shown` is the part of the
 * schematic this canvas draws, everything when omitted.
 */
export default function PortAddressLayer({ lead, shown }: { lead: boolean; shown?: ReadonlySet<string> }) {
  const flow = useStoreApi();
  const addresses = usePortAddressPlan((s) => s.addresses);

  useLayoutEffect(() => {
    if (!lead) return;
    let queued = false;
    let stopped = false;
    const publish = () => {
      queued = false;
      if (stopped) return;
      const s = useSchematicStore.getState();
      const { nodeLookup } = flow.getState();
      const plan = planPortAddresses({
        nodes: s.nodes,
        edges: s.edges,
        routedEdges: s.routedEdges,
        hiddenAdapterIds: s.hiddenAdapterNodeIds,
        geometry: (id) => nodeGeometry(nodeLookup.get(id)),
        cableLabels: drawnLabels(s),
      });
      usePortAddressPlan.setState({
        addresses: plan.addresses,
        cables: Object.fromEntries(Object.entries(plan.cables).map(([id, spots]) => [id, JSON.stringify(spots)])),
      });
    };
    // One pass per burst of updates. Not an animation frame: captures also run in hidden tabs.
    const schedule = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(publish);
    };
    publish();
    // React Flow holds the measured port positions. Panning and zooming don't change them.
    const stopFlow = flow.subscribe((s, prev) => {
      if (s.transform === prev.transform) schedule();
    });
    const stopStore = useSchematicStore.subscribe((s, prev) => {
      if (PLAN_INPUTS.some((k) => s[k] !== prev[k])) schedule();
    });
    return () => {
      stopped = true;
      stopFlow();
      stopStore();
      usePortAddressPlan.setState({ addresses: [], cables: {} });
    };
  }, [flow, lead]);

  return (
    <EdgeLabelRenderer>
      {addresses.filter((a) => !shown || shown.has(a.nodeId)).map(({ nodeId, handleId, text, fontPx, x, y, dir }) => (
        <div
          key={`${nodeId} ${handleId}`}
          data-port-address={handleId}
          data-port-address-device={nodeId}
          style={{
            position: "absolute",
            zIndex: 1, // over other cables' labels: an address must never read as a shorter one
            pointerEvents: "none",
            fontSize: PORT_ADDRESS_FONT_PX,
            // Shorter than a cable ID chip, so cables crossing a packed row still show between rows.
            lineHeight: "10px",
            fontFamily: "Inter, system-ui, sans-serif",
            color: "#374151",
            background: "rgba(255,255,255,0.92)",
            padding: `0 ${PORT_ADDRESS_PAD_X}px`,
            borderRadius: 2,
            whiteSpace: "nowrap",
            // A long address shrinks by scale, not font size: image export rounds a
            // fractional font size down to the next whole pixel.
            transformOrigin: dir < 0 ? "100% 50%" : "0% 50%",
            transform: `translate(${dir < 0 ? "-100%" : "0%"}, -50%) translate(${x + dir * PORT_ADDRESS_START}px, ${y}px) scale(${fontPx / PORT_ADDRESS_FONT_PX})`,
          }}
        >
          {text}
        </div>
      ))}
    </EdgeLabelRenderer>
  );
}
