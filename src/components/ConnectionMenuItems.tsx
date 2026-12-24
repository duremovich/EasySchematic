import { useEffect, useRef, type ReactNode } from "react";
import { useReactFlow } from "@xyflow/react";
import { useSchematicStore, GRID_SIZE } from "../store";
import { LINE_STYLE_LABELS, LINE_STYLE_DASHARRAY, type DeviceData, type LineStyle } from "../types";
import { toggleAdapterVisibility as nextAdapterVisibility } from "../adapterVisibility";
import { selectedConnectionEdges } from "../stubSelection";
import { DEFAULT_LINE_WIDTH, LINE_WIDTHS, lineWidthPatchValue } from "../lineWidth";
import { connectionMenuModel, connectionPatchTargets, HANDLE_PICK_RADIUS, type ConnectionTextField } from "../connectionMenu";
import { addTrunkHandle, trunkRouteId, withoutTrunkHandles } from "../bundles";
import type { ConnectionData } from "../types";
import MenuSubmenu from "./MenuSubmenu";
import { useSubmenuHold } from "../submenuLevel";

/** Project a point onto the nearest segment and return the projected point. */
function projectOntoSegments(
  px: number,
  py: number,
  waypoints: { x: number; y: number }[],
): { x: number; y: number; segIdx: number } {
  let bestX = px;
  let bestY = py;
  let bestDist = Infinity;
  let bestSeg = 0;

  for (let i = 0; i < waypoints.length - 1; i++) {
    const ax = waypoints[i].x, ay = waypoints[i].y;
    const bx = waypoints[i + 1].x, by = waypoints[i + 1].y;
    const dx = bx - ax, dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) continue;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const dist = (px - cx) ** 2 + (py - cy) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      bestX = cx;
      bestY = cy;
      bestSeg = i;
    }
  }

  return { x: bestX, y: bestY, segIdx: bestSeg };
}

interface Props {
  edgeId: string;
  /** The right-clicked point on the cable (flow coordinates); null when the items are
   *  shown away from the cable (a stub tag's "Connection" flyout), which drops the
   *  handle items. */
  at: { x: number; y: number } | null;
  /** Close whichever menu hosts these items. */
  close: () => void;
  /** Open the inline text editor for one of the connection's text fields. */
  onEditText: (field: ConnectionTextField) => void;
}

/** The connection menu's item list. Rendered by the connection's own right-click menu
 *  and, unchanged, inside a stub tag's "Connection" flyout (#441). */
export default function ConnectionMenuItems({ edgeId, at, close, onEditText }: Props) {
  const { setCenter, getZoom, getInternalNode } = useReactFlow();

  const store = useSchematicStore.getState();
  const model = connectionMenuModel(store, edgeId, at);
  if (!model) return null;
  const { edge } = model;

  // One undo step; on a stubbed connection, both legs (source-leg-only fields to the
  // source leg) -- see connectionPatchTargets.
  const write = (data: Partial<ConnectionData>) => {
    const s = useSchematicStore.getState();
    s.batchPatchEdgeData(connectionPatchTargets(s.nodes, s.edges, edgeId, data));
  };
  const patch = (data: Partial<ConnectionData>) => {
    write(data);
    close();
  };
  const selectOnly = () => {
    useSchematicStore.setState({
      edges: useSchematicStore.getState().edges.map((e) => ({ ...e, selected: e.id === edgeId })),
    });
  };

  const addHandle = () => {
    if (!at) return;
    const s = useSchematicStore.getState();
    const current = s.edges.find((e) => e.id === edgeId);
    if (!current) return;

    const bundleId = current.data?.bundleId;
    if (model.onTrunk && bundleId) {
      const trunk = addTrunkHandle(
        s.routedEdges[trunkRouteId(bundleId)].waypoints, s.bundles[bundleId]?.trunkWaypoints, at,
      );
      if (trunk) s.setBundleTrunkWaypoints(bundleId, trunk);
      close();
      selectOnly();
      return;
    }

    s.pushSnapshot();
    const GRID = GRID_SIZE;
    const newPtSnapped = {
      x: Math.round(at.x / GRID) * GRID,
      y: Math.round(at.y / GRID) * GRID,
    };

    // For stubbed edges, add waypoint to the closer stub (source or target)
    if (current.data?.stubbed) {
      const srcNode = s.nodes.find((n) => n.id === current.source);
      const tgtNode = s.nodes.find((n) => n.id === current.target);
      const srcX = srcNode?.position.x ?? 0;
      const tgtX = tgtNode?.position.x ?? 0;
      const distToSrc = Math.abs(at.x - srcX);
      const distToTgt = Math.abs(at.x - tgtX);
      const field = distToSrc <= distToTgt ? "stubSourceWaypoints" : "stubTargetWaypoints";
      const existing = (field === "stubSourceWaypoints" ? current.data.stubSourceWaypoints : current.data.stubTargetWaypoints) ?? [];
      s.patchEdgeData(edgeId, { [field]: [...existing, newPtSnapped] });
      close();
      selectOnly();
      return;
    }

    // Get existing manual waypoints (just user-placed handles, not auto-route copies)
    const manualWps: { x: number; y: number }[] =
      current.data?.manualWaypoints?.map((p) => ({ ...p })) ?? [];

    // Get the current visual path to project the click onto it
    const route = s.routedEdges[edgeId];
    if (!route || route.waypoints.length < 2) return;

    // Project click position onto nearest segment of the current path
    const projected = projectOntoSegments(at.x, at.y, route.waypoints);

    // For orthogonal segments, lock the fixed axis and snap only the free axis.
    const segStart = route.waypoints[projected.segIdx];
    const segEnd = route.waypoints[projected.segIdx + 1];
    let newPt: { x: number; y: number };
    if (segStart && segEnd && Math.abs(segStart.y - segEnd.y) < 1) {
      newPt = { x: Math.round(projected.x / GRID) * GRID, y: segStart.y };
    } else if (segStart && segEnd && Math.abs(segStart.x - segEnd.x) < 1) {
      newPt = { x: segStart.x, y: Math.round(projected.y / GRID) * GRID };
    } else {
      newPt = {
        x: Math.round(projected.x / GRID) * GRID,
        y: Math.round(projected.y / GRID) * GRID,
      };
    }

    if (manualWps.length === 0) {
      manualWps.push(newPt);
    } else {
      // Find the correct insertion position by comparing the new point's
      // position along the routed path to each existing manual waypoint's
      // position. projected.segIdx indexes the routed path (many A* segments),
      // NOT the manual waypoints array — we need to map between the two.
      const manualSegIdxes = manualWps.map((wp) =>
        projectOntoSegments(wp.x, wp.y, route.waypoints).segIdx,
      );
      let insertIdx = manualWps.length; // default: after all existing
      for (let i = 0; i < manualSegIdxes.length; i++) {
        if (projected.segIdx <= manualSegIdxes[i]) {
          insertIdx = i;
          break;
        }
      }
      manualWps.splice(insertIdx, 0, newPt);
    }

    s.setManualWaypoints(edgeId, manualWps);
    close();
    selectOnly();
  };

  const removeHandle = () => {
    if (!at) return;
    const s = useSchematicStore.getState();
    const current = s.edges.find((e) => e.id === edgeId);
    if (!current) return;

    const bundleId = current.data?.bundleId;
    const trunk = bundleId ? s.bundles[bundleId]?.trunkWaypoints : undefined;
    if (model.trunkHandleIndex !== null && bundleId && trunk) {
      s.setBundleTrunkWaypoints(bundleId, withoutTrunkHandles(trunk, new Set([model.trunkHandleIndex])));
      close();
      return;
    }

    // For stubbed edges, find closest waypoint across both stubs
    if (current.data?.stubbed) {
      const srcWps = current.data.stubSourceWaypoints ?? [];
      const tgtWps = current.data.stubTargetWaypoints ?? [];
      let bestField: "stubSourceWaypoints" | "stubTargetWaypoints" | null = null;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < srcWps.length; i++) {
        const d = Math.abs(srcWps[i].x - at.x) + Math.abs(srcWps[i].y - at.y);
        if (d < bestDist) { bestDist = d; bestIdx = i; bestField = "stubSourceWaypoints"; }
      }
      for (let i = 0; i < tgtWps.length; i++) {
        const d = Math.abs(tgtWps[i].x - at.x) + Math.abs(tgtWps[i].y - at.y);
        if (d < bestDist) { bestDist = d; bestIdx = i; bestField = "stubTargetWaypoints"; }
      }
      if (!bestField || bestDist > HANDLE_PICK_RADIUS) {
        close();
        return;
      }
      s.pushSnapshot();
      const existing = bestField === "stubSourceWaypoints" ? srcWps : tgtWps;
      const newWps = existing.filter((_, i) => i !== bestIdx);
      s.patchEdgeData(edgeId, { [bestField]: newWps.length > 0 ? newWps : undefined });
      close();
      return;
    }

    if (!current.data?.manualWaypoints?.length) return;

    const wps = current.data.manualWaypoints;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < wps.length; i++) {
      const d = Math.abs(wps[i].x - at.x) + Math.abs(wps[i].y - at.y);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    if (bestDist > HANDLE_PICK_RADIUS) {
      close();
      return;
    }

    s.pushSnapshot();
    const newWps = wps.filter((_, i) => i !== bestIdx);
    if (newWps.length === 0) {
      s.clearManualWaypoints(edgeId);
    } else {
      s.setManualWaypoints(edgeId, newWps);
    }
    close();
  };

  const resetRoute = () => {
    useSchematicStore.getState().clearManualWaypoints(edgeId);
    close();
  };

  const resetBundleRoute = () => {
    const bid = edge.data?.bundleId;
    if (bid) useSchematicStore.getState().setBundleTrunkWaypoints(bid, undefined);
    close();
  };

  const toggleStubbed = () => {
    const s = useSchematicStore.getState();
    if (model.isStubbed) s.collapseStubsForEdge(edgeId);
    else s.convertEdgeToStubs(edgeId);
    close();
  };

  const stubSelection = () => {
    const s = useSchematicStore.getState();
    s.convertEdgesToStubs(selectedConnectionEdges(s.nodes, s.edges).map((e) => e.id));
    close();
  };

  const collapseSelection = () => {
    const s = useSchematicStore.getState();
    s.collapseStubsForEdges(selectedConnectionEdges(s.nodes, s.edges).map((e) => e.id));
    close();
  };

  const patchViaPanel = () => {
    const s = useSchematicStore.getState();
    const pageId = s.addPatchPanelPage();
    s.setPatchAssignEdge(model.patchEdge.id);
    s.setActivePage(pageId);
    close();
  };

  const removePatching = () => {
    useSchematicStore.getState().clearEdgePatchHops(model.patchEdge.id);
    close();
  };

  const bundleSelection = () => {
    const s = useSchematicStore.getState();
    s.createBundle(s.edges.filter((e) => e.selected).map((e) => e.id));
    close();
  };

  const selectBundleMembers = () => {
    const s = useSchematicStore.getState();
    const bid = edge.data?.bundleId;
    if (!bid) return;
    s.selectEdges(s.edges.filter((e) => e.data?.bundleId === bid).map((e) => e.id));
    close();
  };

  const removeFromBundle = () => {
    useSchematicStore.getState().removeFromBundle([edgeId]);
    close();
  };

  const dissolveBundle = () => {
    const bid = edge.data?.bundleId;
    if (bid) useSchematicStore.getState().dissolveBundle(bid);
    close();
  };

  const toggleAdapterVisibility = () => {
    const s = useSchematicStore.getState();
    if (!model.adapterId) return;
    const adapterData = s.nodes.find((n) => n.id === model.adapterId)?.data as DeviceData | undefined;
    s.patchDeviceData(model.adapterId, {
      adapterVisibility: nextAdapterVisibility(adapterData?.adapterVisibility, s.hideAdapters),
    });
    close();
  };

  // Drop the adapter's Show/Hide override so it follows View Options again (#409).
  const followAdapterViewSetting = () => {
    if (!model.adapterId) return;
    useSchematicStore.getState().patchDeviceData(model.adapterId, { adapterVisibility: undefined });
    close();
  };

  const goToNode = (nodeId: string) => {
    const internal = getInternalNode(nodeId);
    if (!internal) return;
    const { x, y } = internal.internals.positionAbsolute;
    const w = internal.measured?.width ?? 200;
    const h = internal.measured?.height ?? 100;
    setCenter(x + w / 2, y + h / 2, { zoom: getZoom(), duration: 300 });
    close();
  };

  const { bulkStubCount, bulkUnstubCount } = model;

  return (
    <>
      {model.offerAddHandle && <MenuItem label={model.onTrunk ? "Add Handle to Bundle" : "Add Handle"} onClick={addHandle} />}
      {model.offerRemoveHandle && <MenuItem label="Remove Handle" onClick={removeHandle} />}
      {(model.hasManual || model.hasTrunkRoute) && (
        <>
          {model.offerAddHandle && <Separator />}
          {model.hasManual && <MenuItem label="Reset Route" onClick={resetRoute} />}
          {model.hasTrunkRoute && <MenuItem label="Reset Bundle Route" onClick={resetBundleRoute} />}
        </>
      )}
      {(model.offerAddHandle || model.hasManual || model.hasTrunkRoute) && <Separator />}
      <MenuItem label="Set Source-end Label..." onClick={() => onEditText("source")} />
      <MenuItem label="Set Midpoint Label..." onClick={() => onEditText("label")} />
      <MenuItem label="Set Target-end Label..." onClick={() => onEditText("target")} />
      {model.isTrunkEdge && (
        <MenuItem label="Set Cable Label..." onClick={() => onEditText("multicable")} />
      )}
      {!model.isDirectAttach && (
        <MenuItem label="Set Cable Length..." onClick={() => onEditText("length")} />
      )}
      <MenuItem
        label={model.isCableIdHidden ? "Show Cable ID" : "Hide Cable ID"}
        onClick={() => patch({ hideCableId: model.isCableIdHidden ? undefined : true })}
      />
      <MenuItem
        label={model.cableIdMode === "endpoint" ? "Cable ID at Midpoint" : "Cable ID at Endpoints"}
        onClick={() => patch({ cableIdLabelMode: model.cableIdMode === "endpoint" ? "midpoint" : "endpoint" })}
      />
      <MenuItem
        label={model.isStubbed ? "Show Full Connection" : "Stub Connection"}
        onClick={toggleStubbed}
      />
      {(bulkStubCount > 0 || bulkUnstubCount > 0) && (
        // Separated from the single-connection item above: with a mixed selection both
        // items show, and without the rule they read as duplicates of "Stub Connection".
        <>
          <Separator />
          {bulkStubCount > 0 && (
            <MenuItem
              label={`Stub ${bulkStubCount} Selected Connection${bulkStubCount === 1 ? "" : "s"}`}
              onClick={stubSelection}
            />
          )}
          {bulkUnstubCount > 0 && (
            <MenuItem
              label={`Show ${bulkUnstubCount} Selected Connection${bulkUnstubCount === 1 ? "" : "s"} in Full`}
              onClick={collapseSelection}
            />
          )}
        </>
      )}
      {!model.isDirectAttach && (
        <>
          <MenuItem
            label={model.isPatched ? "Patch via Panel (Add Hop)..." : "Patch via Panel..."}
            onClick={patchViaPanel}
          />
          {model.isPatched && <MenuItem label="Remove Patching" onClick={removePatching} />}
        </>
      )}
      {model.bundleSelectionCount > 0 && (
        <>
          <Separator />
          <MenuItem label={`Bundle ${model.bundleSelectionCount} Connections`} onClick={bundleSelection} />
        </>
      )}
      {model.inBundle && (
        <>
          <Separator />
          <MenuItem label="Select Bundle Members" onClick={selectBundleMembers} />
          <MenuItem label="Remove from Bundle" onClick={removeFromBundle} />
          <MenuItem label="Dissolve Bundle" onClick={dissolveBundle} />
        </>
      )}
      {model.offerAllowIncompatible && (
        <MenuItem
          label={model.allowIncompatible ? "Disallow Incompatible" : "Allow Incompatible"}
          onClick={() => patch({ allowIncompatible: model.allowIncompatible ? undefined : true })}
        />
      )}
      {model.canToggleAdapter && (
        <MenuItem
          label={model.adapterIsHidden ? "Show Adapter" : "Hide Adapter"}
          onClick={toggleAdapterVisibility}
        />
      )}
      {model.adapterHasOverride && (
        <MenuItem label="Follow View Setting" onClick={followAdapterViewSetting} />
      )}
      {!model.isDirectAttach && (
        <>
          <Separator />
          <div className="px-3 py-1.5 flex items-center gap-2">
            <span className="text-xs text-gray-700 flex-1">Cable Color</span>
            <ColorInput
              initial={model.customColor || "#9ca3af"}
              onPick={(hex) => write({ color: hex })}
              title={model.customColor ? `Override: ${model.customColor}` : "Pick a custom cable color"}
            />
            {model.customColor && (
              <button
                onClick={() => patch({ color: undefined })}
                className="text-[10px] text-gray-500 hover:text-red-600 underline cursor-pointer"
                title="Reset to signal-type color"
              >
                reset
              </button>
            )}
          </div>
        </>
      )}
      <Separator />
      <MenuSubmenu label={`Line Style: ${LINE_STYLE_LABELS[model.lineStyle]}`} minWidth={180}>
        {(["solid", "dashed", "dotted", "dash-dot"] as LineStyle[]).map((ls) => (
          <OptionItem
            key={ls}
            current={model.lineStyle === ls}
            onClick={() => patch({ lineStyle: ls === "solid" ? undefined : ls })}
          >
            <svg width="24" height="8" className="shrink-0">
              <line
                x1="0" y1="4" x2="24" y2="4"
                stroke="currentColor"
                strokeWidth="2"
                strokeDasharray={LINE_STYLE_DASHARRAY[ls] ?? "none"}
              />
            </svg>
            <span>{LINE_STYLE_LABELS[ls]}</span>
          </OptionItem>
        ))}
      </MenuSubmenu>
      {/* Direct attach is a fixed hairline (like its fixed grey), so no width override there. */}
      {!model.isDirectAttach && (
        <MenuSubmenu label={`Line Width: ${model.lineWidth} px`} minWidth={150}>
          {LINE_WIDTHS.map((w) => (
            <OptionItem key={w} current={model.lineWidth === w} onClick={() => patch({ strokeWidth: lineWidthPatchValue(w) })}>
              <svg width="24" height="10" className="shrink-0">
                <line x1="0" y1="5" x2="24" y2="5" stroke="currentColor" strokeWidth={w} />
              </svg>
              <span>{w} px{w === DEFAULT_LINE_WIDTH ? " (default)" : ""}</span>
            </OptionItem>
          ))}
        </MenuSubmenu>
      )}
      <Separator />
      <MenuItem label="Go to Source" onClick={() => goToNode(model.sourceDeviceId)} />
      <MenuItem label="Go to Destination" onClick={() => goToNode(model.targetDeviceId)} />
    </>
  );
}

/**
 * The cable colour swatch. Its native picker (a browser popup, or the macOS colour panel,
 * a separate window) takes the pointer outside the menu, and a hover-managed flyout
 * would close and unmount the input mid-pick. So from the press that opens the picker
 * until the input loses focus, it holds every flyout it sits in open (useSubmenuHold).
 * Each pick is written on `input` (React's onChange), so nothing waits for the picker
 * to close. Uncontrolled: the menu doesn't re-render on store changes, and a controlled
 * value would be reset to the stale prop after every pick.
 */
function ColorInput({ initial, onPick, title }: { initial: string; onPick: (hex: string) => void; title: string }) {
  const level = useSubmenuHold();
  const held = useRef(false);
  const hold = () => {
    if (held.current) return;
    held.current = true;
    level.holdOpen();
  };
  const release = () => {
    if (!held.current) return;
    held.current = false;
    level.releaseHold();
  };
  // Unmounting (menu dismissed with Escape or an outside press) must not leave a hold.
  useEffect(() => () => {
    if (held.current) level.releaseHold();
  }, [level]);
  return (
    <input
      type="color"
      defaultValue={initial}
      onPointerDown={hold}
      onFocus={hold}
      onBlur={release}
      onChange={(e) => onPick(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      className="w-6 h-5 cursor-pointer border border-gray-300 rounded p-0.5 bg-white"
      title={title}
    />
  );
}

function Separator() {
  return <div className="h-px bg-gray-200 my-1" />;
}

/** `block`, not the button default inline-block: a menu sizes to its widest line, and a
 *  run of inline-block rows measures as one line — the whole run side by side (#446). */
function MenuItem({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      className="block w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-blue-50 hover:text-blue-700 cursor-pointer"
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function OptionItem({ current, onClick, children }: { current: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      className={`w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 cursor-pointer ${
        current ? "text-blue-700 bg-blue-50" : "text-gray-700 hover:bg-blue-50 hover:text-blue-700"
      }`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
