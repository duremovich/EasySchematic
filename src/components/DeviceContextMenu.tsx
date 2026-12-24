import { useCallback, useMemo } from "react";
import { useUpdateNodeInternals } from "@xyflow/react";
import { useSchematicStore } from "../store";
import type { DeviceData, RackElevationPage } from "../types";
import { useContextMenuPosition } from "../hooks/useContextMenuPosition";
import { useContextMenuDismiss } from "../hooks/useContextMenuDismiss";
import { hasRackHeight, inferRackForm } from "../rackUtils";
import { findRackSlot, noRackSpaceMessage, TOO_WIDE_FOR_RACK } from "../rackLink";
import { canHideAdapter, isAdapterNodeHidden, toggleAdapterVisibility } from "../adapterVisibility";

const closeMenu = () => useSchematicStore.setState({ deviceContextMenu: null });

export default function DeviceContextMenu() {
  const menu = useSchematicStore((s) => s.deviceContextMenu);
  const allPages = useSchematicStore((s) => s.pages);
  const pages = useMemo(() => allPages.filter((p): p is RackElevationPage => p.type === "rack-elevation"), [allPages]);
  const setActivePage = useSchematicStore((s) => s.setActivePage);
  const nodes = useSchematicStore((s) => s.nodes);
  const edges = useSchematicStore((s) => s.edges);
  const hideAdapters = useSchematicStore((s) => s.hideAdapters);
  const updateNodeInternals = useUpdateNodeInternals();
  const { ref: menuRef, pos: menuPos } = useContextMenuPosition(
    menu?.screenX ?? 0,
    menu?.screenY ?? 0,
  );

  // One menu at a time; a press or right-click outside it, or Escape, closes it (#411).
  useContextMenuDismiss(!!menu, closeMenu);

  const editProperties = useCallback(() => {
    if (!menu) return;
    useSchematicStore.getState().setEditingNodeId(menu.nodeId);
    useSchematicStore.setState({ deviceContextMenu: null });
  }, [menu]);

  const swapDevice = useCallback(() => {
    if (!menu) return;
    useSchematicStore.setState({
      deviceSwapTarget: { nodeId: menu.nodeId },
      deviceContextMenu: null,
    });
  }, [menu]);

  const deleteDevice = useCallback(() => {
    if (!menu) return;
    useSchematicStore.setState({ deviceContextMenu: null });
    useSchematicStore.getState().deleteNode(menu.nodeId);
  }, [menu]);

  const toggleShowOnlyConnected = useCallback(() => {
    if (!menu) return;
    const { patchDeviceData, nodes: ns } = useSchematicStore.getState();
    const node = ns.find((n) => n.id === menu.nodeId);
    if (!node || node.type !== "device") return;
    const cur = (node.data as DeviceData).showOnlyConnectedPorts;
    patchDeviceData(menu.nodeId, { showOnlyConnectedPorts: cur ? undefined : true });
    // Handle count changes when ports are filtered — re-measure so edges stay routed.
    updateNodeInternals(menu.nodeId);
    useSchematicStore.setState({ deviceContextMenu: null });
  }, [menu, updateNodeInternals]);

  /** Devices a width action applies to: the whole selection when the right-clicked
   *  device is part of it, otherwise just that device. */
  const widthTargets = useCallback((): string[] => {
    if (!menu) return [];
    const ns = useSchematicStore.getState().nodes;
    const clicked = ns.find((n) => n.id === menu.nodeId);
    if (!clicked || clicked.type !== "device") return [];
    if (!clicked.selected) return [clicked.id];
    return ns.filter((n) => n.selected && n.type === "device").map((n) => n.id);
  }, [menu]);

  const setFitWidth = useCallback((fit: boolean) => {
    const ids = widthTargets();
    useSchematicStore.getState().setDevicesFitWidth(ids, fit);
    // Right-side handles move with the box edge — re-measure so connections follow.
    for (const id of ids) updateNodeInternals(id);
    useSchematicStore.setState({ deviceContextMenu: null });
  }, [widthTargets, updateNodeInternals]);

  const toggleAdapterHidden = useCallback(() => {
    if (!menu) return;
    const store = useSchematicStore.getState();
    const node = store.nodes.find((n) => n.id === menu.nodeId);
    if (!node || node.type !== "device") return;
    const data = node.data as DeviceData;
    const newVisibility = toggleAdapterVisibility(data.adapterVisibility, store.hideAdapters);
    store.patchDeviceData(menu.nodeId, { adapterVisibility: newVisibility });
    useSchematicStore.setState({ deviceContextMenu: null });
  }, [menu]);

  // Drop the adapter's Show/Hide override so it follows View Options again (#409).
  const followAdapterViewSetting = useCallback(() => {
    if (!menu) return;
    useSchematicStore.getState().patchDeviceData(menu.nodeId, { adapterVisibility: undefined });
    useSchematicStore.setState({ deviceContextMenu: null });
  }, [menu]);

  if (!menu) return null;

  const { nodeId } = menu;
  const node = nodes.find((n) => n.id === nodeId);
  const deviceData = node?.type === "device" ? (node.data as DeviceData) : null;

  const placement = pages
    .flatMap((p) => p.placements.map((pl) => ({ page: p, placement: pl })))
    .find((x) => x.placement.deviceNodeId === nodeId);

  const isAdapter = deviceData?.deviceType === "adapter";
  // Same resolved rule the canvas draws by (#425). An adapter without a leg on each side
  // can't be drawn hidden, so it offers no Hide.
  const adapterIsHidden = isAdapterNodeHidden(node, hideAdapters, edges);
  const canToggleAdapter = isAdapter && (adapterIsHidden || canHideAdapter(nodeId, edges));
  const adapterHasOverride =
    isAdapter && !!deviceData?.adapterVisibility && deviceData.adapterVisibility !== "default";

  // Fit-width state across the devices the action would touch (#418).
  const widthTargetData = node?.type === "device"
    ? (node.selected
        ? nodes.filter((n) => n.selected && n.type === "device")
        : [node]
      ).map((n) => n.data as DeviceData)
    : [];
  const anyStandardWidth = widthTargetData.some((d) => !d.fitWidth);
  const anyFitWidth = widthTargetData.some((d) => d.fitWidth);

  return (
    <div
      ref={menuRef}
      data-context-menu=""
      className="fixed z-50 bg-white border border-gray-300 rounded shadow-lg py-1 min-w-[160px]"
      style={{
        left: menuPos.x,
        top: menuPos.y,
        maxHeight: menuPos.maxHeight,
        overflowY: menuPos.maxHeight ? "auto" : undefined,
        visibility: menuPos.ready ? "visible" : "hidden",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <MenuItem label="Edit Properties..." onClick={editProperties} />
      <MenuItem label="Swap Device..." onClick={swapDevice} />

      {deviceData && (
        <>
          <div className="border-t border-gray-200 my-1" />
          <MenuItem
            label="Show Only Connected Ports"
            onClick={toggleShowOnlyConnected}
            checked={!!deviceData.showOnlyConnectedPorts}
          />
          {anyStandardWidth && (
            <MenuItem label="Fit Width to Labels" onClick={() => setFitWidth(true)} />
          )}
          {anyFitWidth && (
            <MenuItem label="Reset to Standard Width" onClick={() => setFitWidth(false)} />
          )}
          {canToggleAdapter && (
            <MenuItem
              label={adapterIsHidden ? "Show Adapter" : "Hide Adapter"}
              onClick={toggleAdapterHidden}
            />
          )}
          {adapterHasOverride && (
            <MenuItem label="Follow View Setting" onClick={followAdapterViewSetting} />
          )}
          {(placement || pages.length > 0) && (
            <div className="border-t border-gray-200 my-1" />
          )}
          {placement ? (
            <MenuItem
              label={`Show in Rack (${placement.page.label})`}
              onClick={() => {
                setActivePage(placement.page.id);
                useSchematicStore.setState({ deviceContextMenu: null });
              }}
            />
          ) : pages.length > 0 ? (
            <>
              <div className="px-3 py-1 text-neutral-400 text-[10px] uppercase tracking-wider">
                Place in Rack
              </div>
              {pages.map((page) =>
                page.racks.map((rack) => (
                  <MenuItem
                    key={`${page.id}-${rack.id}`}
                    label={`${rack.label} (${rack.heightU}U)`}
                    indent
                    onClick={() => {
                      const state = useSchematicStore.getState();
                      const slot = findRackSlot(page, rack, deviceData, (id) =>
                        state.nodes.find((n) => n.id === id)?.data as DeviceData | undefined);
                      if (inferRackForm(deviceData) === "oversize") {
                        state.addToast(TOO_WIDE_FOR_RACK, "error");
                      } else if (!slot) {
                        state.addToast(noRackSpaceMessage(rack, deviceData), "error");
                      } else {
                        state.addPlacementSmart(page.id, rack.id, nodeId, slot.uPosition, "front", slot.halfRackSide);
                        state.addToast(
                          `Placed ${deviceData.label} in ${rack.label} at U${slot.uPosition}`
                            + (slot.mode === "shelf-only" ? " on a new shelf" : slot.halfRackSide ? `, ${slot.halfRackSide} half` : "")
                            + (hasRackHeight(deviceData) ? "" : `. It has no height data, so it's shown as ${slot.heightU}U.`),
                          "success",
                        );
                      }
                      useSchematicStore.setState({ deviceContextMenu: null });
                    }}
                  />
                ))
              )}
            </>
          ) : null}
        </>
      )}

      <div className="border-t border-gray-200 my-1" />
      <MenuItem label="Delete Device" onClick={deleteDevice} danger />
    </div>
  );
}

function MenuItem({
  label,
  onClick,
  danger,
  indent,
  checked,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  indent?: boolean;
  checked?: boolean;
}) {
  return (
    <button
      className={`w-full text-left py-1.5 text-xs cursor-pointer ${indent ? "px-5" : "px-3"} ${
        checked != null ? "flex items-center gap-1.5" : "block"
      } ${
        danger
          ? "text-red-600 hover:bg-red-50 hover:text-red-700"
          : "text-gray-700 hover:bg-blue-50 hover:text-blue-700"
      }`}
      onClick={onClick}
    >
      {checked != null && (
        <span className="w-3 text-center shrink-0 text-[10px]">{checked ? "✓" : ""}</span>
      )}
      {checked != null ? <span className="flex-1">{label}</span> : label}
    </button>
  );
}
