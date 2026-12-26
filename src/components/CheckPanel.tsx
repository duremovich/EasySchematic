import { useDeferredValue, useMemo } from "react";
import { useReactFlow } from "@xyflow/react";
import { toggleCheckPanel, useCheckView } from "../checkView";
import { checkSchematic, type CheckIssue } from "../schematicCheck";
import { useSchematicStore } from "../store";

/** Beside the canvas, or over it on a phone. Takes no room while it is closed. */
export default function CheckPanel() {
  const open = useCheckView((s) => s.open);
  if (!open) return null;
  return (
    <div
      data-print-hide
      className="fixed inset-0 z-[100] md:static md:z-auto md:w-64 md:border-l bg-[var(--color-surface)] border-[var(--color-border)] flex flex-col md:h-full overflow-hidden"
    >
      <div className="px-3 py-2 border-b border-[var(--color-border)] flex items-center justify-between">
        <h2 className="text-xs font-semibold text-[var(--color-text-heading)] uppercase tracking-wider">
          Check
        </h2>
        <button
          onClick={toggleCheckPanel}
          className="cursor-pointer hover:bg-[var(--color-surface-hover)] rounded p-0.5 transition-colors"
          title="Close"
        >
          <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 text-[var(--color-text-muted)]" fill="none" stroke="currentColor" strokeWidth={2}>
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      <Results />
    </div>
  );
}

/** Mounted only while the panel is open, so a closed panel costs nothing. */
function Results() {
  // Deferred so dragging devices stays smooth.
  const nodes = useDeferredValue(useSchematicStore((s) => s.nodes));
  const edges = useDeferredValue(useSchematicStore((s) => s.edges));
  const roomDistances = useSchematicStore((s) => s.roomDistances);
  const distanceSettings = useSchematicStore((s) => s.distanceSettings);
  const { fitView } = useReactFlow();
  const { issues, unmeasured } = useMemo(
    () => checkSchematic({ nodes, edges, roomDistances, distanceSettings }),
    [nodes, edges, roomDistances, distanceSettings],
  );

  const show = (issue: CheckIssue) => {
    const edgeIds = new Set(issue.edgeIds);
    const nodeIds = new Set(issue.nodeIds);
    const inView = new Set(issue.nodeIds);
    for (const e of useSchematicStore.getState().edges) {
      if (edgeIds.has(e.id)) inView.add(e.source).add(e.target);
    }
    useSchematicStore.setState((s) => ({
      nodes: s.nodes.map((n) => (!!n.selected === nodeIds.has(n.id) ? n : { ...n, selected: nodeIds.has(n.id) })),
      edges: s.edges.map((e) => (!!e.selected === edgeIds.has(e.id) ? e : { ...e, selected: edgeIds.has(e.id) })),
    }));
    // On a phone the panel covers the canvas.
    if (window.matchMedia("(max-width: 767px)").matches) toggleCheckPanel();
    void fitView({ nodes: [...inView].map((id) => ({ id })), duration: 300, padding: 0.2, maxZoom: 1.2 });
  };

  return (
    <div className="flex-1 overflow-y-auto p-2 space-y-2 text-xs text-[var(--color-text)]">
      {issues.length === 0 && <p className="px-1 py-1">No problems found.</p>}
      {issues.map((issue) => (
        <button
          key={issue.id}
          onClick={() => show(issue)}
          title="Show on the canvas"
          className="block w-full text-left rounded border border-[var(--color-border)] px-2 py-1.5 space-y-1 leading-snug break-words cursor-pointer hover:bg-[var(--color-surface-hover)] transition-colors"
        >
          <span className="block font-semibold text-[var(--color-text-heading)]">{issue.title}</span>
          <span className="block">{issue.detail}</span>
          <span className="block text-[var(--color-text-muted)]">{issue.fix}</span>
        </button>
      ))}
      {unmeasured > 0 && (
        <p className="px-1 pt-1 text-[var(--color-text-muted)]">
          {unmeasured === 1 ? "1 connection has" : `${unmeasured} connections have`} no cable length, so{" "}
          {unmeasured === 1 ? "it" : "they"} can't be fully checked.
        </p>
      )}
      <p className="px-1 text-[var(--color-text-muted)]">Looks at cable lengths and incomplete runs.</p>
    </div>
  );
}
