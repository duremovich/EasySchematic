import { useState, useMemo, useRef, useCallback } from "react";
import { LINE_STYLE_DASHARRAY, type SignalType, type LineStyle, type Port } from "../types";
import { useSchematicStore } from "../store";
import { DEFAULT_SIGNAL_COLORS, loadSignalColors } from "../signalColors";
import { isBuiltinSignal, signalColor, signalCssColor, signalGroups, signalLabel, signalsByLabel } from "../typeRegistry";
import { useTypeRegistryVersion } from "../hooks/useTypeRegistryVersion";

const LINE_STYLES: LineStyle[] = ["solid", "dashed", "dotted", "dash-dot"];
const LINE_STYLE_TIPS: Record<LineStyle, string> = {
  solid: "Solid",
  dashed: "Dashed",
  dotted: "Dotted",
  "dash-dot": "Dash-Dot",
};

export default function ViewOptionsPanel({ mobile, onClose }: { mobile?: boolean; onClose?: () => void } = {}) {
  const registryVersion = useTypeRegistryVersion(); // community signals join the lists once registered
  const [collapsed, setCollapsed] = useState(true);
  const hiddenSignalTypesStr = useSchematicStore((s) => s.hiddenSignalTypes);
  const hiddenPinSignalTypesStr = useSchematicStore((s) => s.hiddenPinSignalTypes);
  const hideUnconnectedPorts = useSchematicStore((s) => s.hideUnconnectedPorts);
  const showPortCounts = useSchematicStore((s) => s.showPortCounts);
  const setShowPortCounts = useSchematicStore((s) => s.setShowPortCounts);
  const showPortAddresses = useSchematicStore((s) => s.showPortAddresses);
  const setShowPortAddresses = useSchematicStore((s) => s.setShowPortAddresses);
  const toggleSignalTypeVisibility = useSchematicStore((s) => s.toggleSignalTypeVisibility);
  const togglePinSignalTypeVisibility = useSchematicStore((s) => s.togglePinSignalTypeVisibility);
  const setHideUnconnectedPorts = useSchematicStore((s) => s.setHideUnconnectedPorts);
  const showLineJumps = useSchematicStore((s) => s.showLineJumps);
  const setShowLineJumps = useSchematicStore((s) => s.setShowLineJumps);
  const showFacePlateDetail = useSchematicStore((s) => s.showFacePlateDetail);
  const setShowFacePlateDetail = useSchematicStore((s) => s.setShowFacePlateDetail);
  const showCableIdLabels = useSchematicStore((s) => s.showCableIdLabels);
  const setShowCableIdLabels = useSchematicStore((s) => s.setShowCableIdLabels);
  const showCustomLabels = useSchematicStore((s) => s.showCustomLabels);
  const setShowCustomLabels = useSchematicStore((s) => s.setShowCustomLabels);
  const showCableLengthLabels = useSchematicStore((s) => s.showCableLengthLabels);
  const setShowCableLengthLabels = useSchematicStore((s) => s.setShowCableLengthLabels);
  const cableIdGap = useSchematicStore((s) => s.cableIdGap);
  const setCableIdGap = useSchematicStore((s) => s.setCableIdGap);
  const cableIdMidOffset = useSchematicStore((s) => s.cableIdMidOffset);
  const setCableIdMidOffset = useSchematicStore((s) => s.setCableIdMidOffset);
  const cableIdLabelMode = useSchematicStore((s) => s.cableIdLabelMode);
  const setCableIdLabelMode = useSchematicStore((s) => s.setCableIdLabelMode);
  const hideAdapters = useSchematicStore((s) => s.hideAdapters);
  const setHideAdapters = useSchematicStore((s) => s.setHideAdapters);
  const showAllSignalTypes = useSchematicStore((s) => s.showAllSignalTypes);
  const setSignalColors = useSchematicStore((s) => s.setSignalColors);
  const signalLineStyles = useSchematicStore((s) => s.signalLineStyles);
  const setSignalLineStyles = useSchematicStore((s) => s.setSignalLineStyles);
  const signalColors = useSchematicStore((s) => s.signalColors);

  // Compute which signal types are actually used in the current schematic
  const usedSignalTypesStr = useSchematicStore((s) => {
    const used = new Set<string>();
    for (const node of s.nodes) {
      const ports = (node.data as Record<string, unknown>)?.ports as Port[] | undefined;
      if (ports) {
        for (const port of ports) {
          if (port.signalType) used.add(port.signalType);
        }
      }
    }
    for (const edge of s.edges) {
      if (edge.data?.signalType) used.add(edge.data.signalType);
    }
    return [...used].sort().join(",");
  });

  const usedSignalTypes = useMemo(
    () => new Set(usedSignalTypesStr ? usedSignalTypesStr.split(",") : []),
    [usedSignalTypesStr],
  );

  const [showFullList, setShowFullList] = useState(false);

  const displayedSignalTypes = useMemo(() => {
    void registryVersion; // signalsByLabel() is module state; the version is what changed
    return showFullList
      ? signalsByLabel()
      : signalsByLabel().filter((t) => usedSignalTypes.has(t));
  }, [showFullList, usedSignalTypes, registryVersion]);

  const hiddenSet = useMemo(
    () => (hiddenSignalTypesStr ? new Set(hiddenSignalTypesStr.split(",")) : new Set<string>()),
    [hiddenSignalTypesStr],
  );

  const hiddenPinSet = useMemo(
    () => (hiddenPinSignalTypesStr ? new Set(hiddenPinSignalTypesStr.split(",")) : new Set<string>()),
    [hiddenPinSignalTypesStr],
  );

  const anyHidden = hiddenSet.size > 0 || hiddenPinSet.size > 0;

  // Discipline group toggles — each group scoped to the currently displayed
  // signal types so the buttons match the list shown below.
  const displayedSet = useMemo(() => new Set(displayedSignalTypes), [displayedSignalTypes]);
  const groupToggles = useMemo(
    () =>
      Object.entries(signalGroups())
        .map(([label, types]) => ({
          label,
          types: types.filter((t) => displayedSet.has(t)),
        }))
        .filter((g) => g.types.length > 0)
        .map((g) => {
          const hiddenCount = g.types.filter((t) => hiddenSet.has(t)).length;
          const allHidden = hiddenCount === g.types.length;
          const allVisible = hiddenCount === 0;
          return { ...g, allHidden, allVisible, mixed: !allHidden && !allVisible };
        }),
    [displayedSet, hiddenSet],
  );

  const toggleSignalGroup = useCallback(
    (types: SignalType[]) => {
      // Show all if any are hidden; otherwise hide all.
      const anyTypeHidden = types.some((t) => hiddenSet.has(t));
      for (const t of types) {
        const isHidden = hiddenSet.has(t);
        // We want to reach: show-all when anyTypeHidden, else hide-all.
        const shouldBeHidden = anyTypeHidden ? false : true;
        if (isHidden !== shouldBeHidden) toggleSignalTypeVisibility(t);
      }
    },
    [hiddenSet, toggleSignalTypeVisibility],
  );
  const hasCustomizations = !!(signalColors && Object.keys(signalColors).length > 0) ||
    !!(signalLineStyles && Object.keys(signalLineStyles).length > 0);

  // Color picker ref — shared across rows, opened programmatically
  const colorInputRef = useRef<HTMLInputElement>(null);
  const colorTargetRef = useRef<SignalType | null>(null);

  const handleColorClick = useCallback((type: SignalType, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!colorInputRef.current) return;
    colorTargetRef.current = type;
    // Get current computed color for this signal type
    const computed = getComputedStyle(document.documentElement).getPropertyValue(`--color-${type}`).trim();
    colorInputRef.current.value = computed || signalColor(type);
    colorInputRef.current.click();
  }, []);

  const handleColorChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const type = colorTargetRef.current;
    if (!type) return;
    const currentColors = loadSignalColors();
    currentColors[type] = e.target.value;
    setSignalColors(currentColors);
  }, [setSignalColors]);

  const handleLineStyleClick = useCallback((type: SignalType, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const current = signalLineStyles?.[type] ?? "solid";
    const idx = LINE_STYLES.indexOf(current);
    const next = LINE_STYLES[(idx + 1) % LINE_STYLES.length];
    const updated = { ...signalLineStyles, [type]: next };
    setSignalLineStyles(updated);
  }, [signalLineStyles, setSignalLineStyles]);

  const handleReset = useCallback(() => {
    setSignalColors({ ...DEFAULT_SIGNAL_COLORS });
    setSignalLineStyles({});
  }, [setSignalColors, setSignalLineStyles]);

  if (!mobile && collapsed) {
    return (
      <div className="w-8 bg-[var(--color-surface)] border-l border-[var(--color-border)] flex flex-col items-center h-full">
        <button
          onClick={() => setCollapsed(false)}
          className="py-3 cursor-pointer hover:bg-[var(--color-surface-hover)] w-full flex justify-center transition-colors"
          title="View options"
        >
          <svg viewBox="0 0 16 16" className="w-4 h-4 text-[var(--color-text-muted)]" fill="none" stroke="currentColor" strokeWidth={2}>
            <path d="M10 3l-5 5 5 5" />
          </svg>
        </button>
        <div
          className="text-[10px] uppercase tracking-widest text-[var(--color-text-muted)] mt-2 select-none"
          style={{ writingMode: "vertical-rl" }}
        >
          View
        </div>
      </div>
    );
  }

  return (
    <div className={`${mobile ? "w-full" : "w-48"} bg-[var(--color-surface)] ${mobile ? "" : "border-l"} border-[var(--color-border)] flex flex-col h-full overflow-hidden`}>
      {/* Hidden color picker input */}
      <input
        ref={colorInputRef}
        type="color"
        className="absolute w-0 h-0 opacity-0 pointer-events-none"
        tabIndex={-1}
        onChange={handleColorChange}
      />

      {/* Header */}
      <div className="px-3 py-2 border-b border-[var(--color-border)] flex items-center justify-between">
        <h2 className="text-xs font-semibold text-[var(--color-text-heading)] uppercase tracking-wider">
          View Options
        </h2>
        <button
          onClick={() => mobile ? onClose?.() : setCollapsed(true)}
          className="cursor-pointer hover:bg-[var(--color-surface-hover)] rounded p-0.5 transition-colors"
          title={mobile ? "Close" : "Collapse"}
        >
          <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 text-[var(--color-text-muted)]" fill="none" stroke="currentColor" strokeWidth={2}>
            <path d={mobile ? "M4 4l8 8M12 4l-8 8" : "M6 3l5 5-5 5"} />
          </svg>
        </button>
      </div>

      {/* Ports + Signal Types */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        <div className="text-[10px] uppercase tracking-wider text-[var(--color-text-muted)] mb-1">
          Ports
        </div>
        <label className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-[var(--color-surface-hover)] cursor-pointer">
          <input
            type="checkbox"
            checked={hideUnconnectedPorts}
            onChange={(e) => setHideUnconnectedPorts(e.target.checked)}
            className="w-3 h-3 accent-blue-500 cursor-pointer"
          />
          <span className="text-xs text-[var(--color-text)]">Hide unconnected ports</span>
        </label>
        <label className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-[var(--color-surface-hover)] cursor-pointer">
          <input
            type="checkbox"
            checked={showPortCounts}
            onChange={(e) => setShowPortCounts(e.target.checked)}
            className="w-3 h-3 accent-blue-500 cursor-pointer"
          />
          <span className="text-xs text-[var(--color-text)]">Show IO counts</span>
        </label>
        <label className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-[var(--color-surface-hover)] cursor-pointer">
          <input
            type="checkbox"
            checked={showPortAddresses}
            onChange={(e) => setShowPortAddresses(e.target.checked)}
            className="w-3 h-3 accent-blue-500 cursor-pointer"
          />
          <span className="text-xs text-[var(--color-text)]">Show IP addresses</span>
        </label>

        {/* Divider */}
        <div className="border-t border-[var(--color-border)] my-2" />

        <div className="flex items-center justify-between mb-1">
          <div className="text-[10px] uppercase tracking-wider text-[var(--color-text-muted)]">
            Signal Types
          </div>
          <div className="flex items-center gap-1">
            {hasCustomizations && (
              <button
                onClick={handleReset}
                className="text-[10px] text-[var(--color-text-muted)] hover:text-[var(--color-text)] cursor-pointer"
                title="Reset colors and line styles to defaults"
              >
                Reset
              </button>
            )}
            {hasCustomizations && usedSignalTypes.size < signalsByLabel().length && (
              <span className="text-[var(--color-text-muted)] text-[8px]">|</span>
            )}
            {usedSignalTypes.size < signalsByLabel().length && (
              <button
                onClick={() => setShowFullList((v) => !v)}
                className="text-[10px] text-[var(--color-text-muted)] hover:text-[var(--color-text)] cursor-pointer"
              >
                {showFullList ? "Used only" : `All (${signalsByLabel().length})`}
              </button>
            )}
          </div>
        </div>
        {groupToggles.length > 0 && (
          <div className="flex flex-wrap gap-1 mb-1.5 px-0.5">
            {groupToggles.map((g) => (
              <button
                key={g.label}
                onClick={() => toggleSignalGroup(g.types)}
                title={
                  g.allVisible
                    ? `Hide all ${g.label} signals`
                    : `Show all ${g.label} signals`
                }
                className={`text-[10px] px-1.5 py-0.5 rounded border transition-colors cursor-pointer ${
                  g.allVisible
                    ? "border-blue-500 bg-blue-500/15 text-[var(--color-text)]"
                    : g.mixed
                      ? "border-blue-500/40 border-dashed text-[var(--color-text-muted)]"
                      : "border-[var(--color-border)] text-[var(--color-text-muted)] opacity-60"
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        )}
        {displayedSignalTypes.length === 0 ? (
          <div className="text-[10px] text-[var(--color-text-muted)] italic px-1 py-1">
            No signal types in schematic
          </div>
        ) : (
          displayedSignalTypes.map((type) => {
            const ls = signalLineStyles?.[type] ?? "solid";
            const wireHidden = hiddenSet.has(type);
            const pinHidden = hiddenPinSet.has(type);
            return (
              <div
                key={type}
                className="flex items-center gap-1 px-1 py-0.5 rounded hover:bg-[var(--color-surface-hover)]"
              >
                {/* Wire visibility toggle */}
                <button
                  className="shrink-0 cursor-pointer rounded hover:bg-[var(--color-surface)] p-0.5 transition-colors"
                  onClick={() => toggleSignalTypeVisibility(type)}
                  title={wireHidden ? "Show wires" : "Hide wires"}
                >
                  <svg width="14" height="10" viewBox="0 0 14 10" className="block">
                    <path
                      d="M1 5 L5 5 L9 5 L13 5"
                      fill="none"
                      stroke={wireHidden ? "var(--color-text-muted)" : signalCssColor(type)}
                      strokeWidth="2"
                      strokeLinecap="round"
                      opacity={wireHidden ? 0.3 : 1}
                    />
                  </svg>
                </button>
                {/* Pin visibility toggle */}
                <button
                  className="shrink-0 cursor-pointer rounded hover:bg-[var(--color-surface)] p-0.5 transition-colors"
                  onClick={() => togglePinSignalTypeVisibility(type)}
                  title={pinHidden ? "Show pins" : "Hide pins"}
                >
                  <svg width="12" height="12" viewBox="0 0 12 12" className="block">
                    <rect
                      x="2" y="2" width="8" height="8" rx="1.5"
                      fill={pinHidden ? "none" : signalCssColor(type)}
                      stroke={pinHidden ? "var(--color-text-muted)" : signalCssColor(type)}
                      strokeWidth="1.5"
                      opacity={pinHidden ? 0.3 : 1}
                    />
                  </svg>
                </button>
                {isBuiltinSignal(type) ? (
                  <button
                    className="w-2.5 h-2.5 rounded-full shrink-0 cursor-pointer border border-transparent hover:border-[var(--color-text-muted)] transition-colors"
                    style={{ background: signalCssColor(type) }}
                    onClick={(e) => handleColorClick(type, e)}
                    title="Change color"
                  />
                ) : (
                  // Colour overrides ride the built-ins' --color-* variables; a community
                  // signal's colour is a literal set on the devices site, so it isn't overridable.
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0 border border-transparent"
                    style={{ background: signalCssColor(type) }}
                    title="Community signal: its colour is set on the devices site"
                  />
                )}
                <span className="text-xs text-[var(--color-text)] flex-1 truncate">
                  {signalLabel(type)}
                </span>
                <button
                  className="shrink-0 cursor-pointer rounded hover:bg-[var(--color-surface)] p-0.5 transition-colors"
                  onClick={(e) => handleLineStyleClick(type, e)}
                  title={`Line style: ${LINE_STYLE_TIPS[ls]} (click to cycle)`}
                >
                  <svg width="16" height="6" className="block">
                    <line
                      x1="0" y1="3" x2="16" y2="3"
                      stroke={signalCssColor(type)}
                      strokeWidth="2"
                      strokeDasharray={LINE_STYLE_DASHARRAY[ls] ?? "none"}
                    />
                  </svg>
                </button>
              </div>
            );
          })
        )}

        {/* Divider */}
        <div className="border-t border-[var(--color-border)] my-2" />

        {/* Connections */}
        <div className="text-[10px] uppercase tracking-wider text-[var(--color-text-muted)] mb-1">
          Connections
        </div>
        <label className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-[var(--color-surface-hover)] cursor-pointer">
          <input
            type="checkbox"
            checked={showLineJumps}
            onChange={(e) => setShowLineJumps(e.target.checked)}
            className="w-3 h-3 accent-blue-500 cursor-pointer"
          />
          <span className="text-xs text-[var(--color-text)]">Show line jumps at crossings</span>
        </label>
        <label className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-[var(--color-surface-hover)] cursor-pointer">
          <input
            type="checkbox"
            checked={showCableIdLabels}
            onChange={(e) => setShowCableIdLabels(e.target.checked)}
            className="w-3 h-3 accent-blue-500 cursor-pointer"
          />
          <span className="text-xs text-[var(--color-text)]">Show cable IDs</span>
        </label>
        <label className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-[var(--color-surface-hover)] cursor-pointer">
          <input
            type="checkbox"
            checked={showCustomLabels}
            onChange={(e) => setShowCustomLabels(e.target.checked)}
            className="w-3 h-3 accent-blue-500 cursor-pointer"
          />
          <span className="text-xs text-[var(--color-text)]">Show custom labels</span>
        </label>
        <label className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-[var(--color-surface-hover)] cursor-pointer">
          <input
            type="checkbox"
            checked={showCableLengthLabels}
            onChange={(e) => setShowCableLengthLabels(e.target.checked)}
            className="w-3 h-3 accent-blue-500 cursor-pointer"
          />
          <span className="text-xs text-[var(--color-text)]">Show cable lengths</span>
        </label>
        <div className="flex items-center gap-2 px-1 py-0.5">
          <span className="text-xs text-[var(--color-text)]">Cable ID position</span>
          <select
            value={cableIdLabelMode}
            onChange={(e) => setCableIdLabelMode(e.target.value as "endpoint" | "midpoint")}
            className="text-xs bg-[var(--color-surface)] border border-[var(--color-border)] rounded px-1 py-0.5 text-[var(--color-text)] cursor-pointer"
          >
            <option value="endpoint">At endpoints</option>
            <option value="midpoint">At midpoint</option>
          </select>
        </div>
        <div className="flex items-center gap-2 px-1 py-0.5">
          <span className="text-xs text-[var(--color-text)]">
            {cableIdLabelMode === "endpoint" ? "Cable ID spacing" : "Cable ID offset"}
          </span>
          <input
            type="range"
            min={cableIdLabelMode === "endpoint" ? 1 : -100}
            max={cableIdLabelMode === "endpoint" ? 40 : 100}
            step={1}
            value={cableIdLabelMode === "endpoint" ? cableIdGap : cableIdMidOffset}
            onChange={(e) => cableIdLabelMode === "endpoint"
              ? setCableIdGap(Number(e.target.value))
              : setCableIdMidOffset(Number(e.target.value))
            }
            className="w-16 h-3 accent-blue-500 cursor-pointer"
          />
          <span className="text-[10px] text-[var(--color-text-muted)] w-5 text-right">
            {cableIdLabelMode === "endpoint" ? cableIdGap : cableIdMidOffset}
          </span>
        </div>

        {/* Divider */}
        <div className="border-t border-[var(--color-border)] my-2" />

        {/* Adapters */}
        <div className="text-[10px] uppercase tracking-wider text-[var(--color-text-muted)] mb-1">
          Adapters
        </div>
        <label className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-[var(--color-surface-hover)] cursor-pointer">
          <input
            type="checkbox"
            checked={hideAdapters}
            onChange={(e) => setHideAdapters(e.target.checked)}
            className="w-3 h-3 accent-blue-500 cursor-pointer"
          />
          <span className="text-xs text-[var(--color-text)]">Hide all adapters</span>
        </label>

        {/* Divider */}
        <div className="border-t border-[var(--color-border)] my-2" />

        {/* Racks */}
        <div className="text-[10px] uppercase tracking-wider text-[var(--color-text-muted)] mb-1">
          Racks
        </div>
        <label className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-[var(--color-surface-hover)] cursor-pointer">
          <input
            type="checkbox"
            checked={showFacePlateDetail}
            onChange={(e) => setShowFacePlateDetail(e.target.checked)}
            className="w-3 h-3 accent-blue-500 cursor-pointer"
          />
          <span className="text-xs text-[var(--color-text)]">Show face-plate detail (advanced)</span>
        </label>

      </div>

      {/* Show All button */}
      {anyHidden && (
        <div className="px-2 py-2 border-t border-[var(--color-border)]">
          <button
            onClick={showAllSignalTypes}
            className="w-full text-[10px] text-[var(--color-text-muted)] hover:text-[var(--color-text)] cursor-pointer py-1 rounded hover:bg-[var(--color-surface-hover)] transition-colors"
          >
            Show all signal types
          </button>
        </div>
      )}
    </div>
  );
}
