import { useCallback, type PointerEvent } from "react";
import { resizePanes, usePanes } from "../paneStore";

/** The bar between two panes. Drag it, or focus it and use the arrow keys. */
export default function PaneDivider({ paneId }: { paneId: string }) {
  const share = usePanes((s) => {
    const at = s.panes.findIndex((p) => p.id === paneId);
    const right = s.panes[at + 1];
    return right ? s.panes[at].size / (s.panes[at].size + right.size) : 0.5;
  });

  const onPointerDown = useCallback((e: PointerEvent<HTMLDivElement>) => {
    const bar = e.currentTarget;
    const left = bar.previousElementSibling?.getBoundingClientRect();
    const right = bar.nextElementSibling?.getBoundingClientRect();
    if (e.button !== 0 || !left || !right) return;
    e.preventDefault();
    bar.setPointerCapture(e.pointerId);
    const onMove = (move: globalThis.PointerEvent) => {
      resizePanes(paneId, (move.clientX - left.left) / (left.width + right.width));
    };
    const onEnd = () => {
      bar.removeEventListener("pointermove", onMove);
      bar.removeEventListener("lostpointercapture", onEnd);
    };
    bar.addEventListener("pointermove", onMove);
    bar.addEventListener("lostpointercapture", onEnd); // also fires on pointerup and cancel
  }, [paneId]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize panes"
      aria-valuenow={Math.round(share * 100)}
      tabIndex={0}
      data-print-hide
      className="w-1.5 shrink-0 cursor-col-resize bg-[var(--color-border)] hover:bg-blue-400 focus-visible:bg-blue-400 outline-none transition-colors"
      style={{ touchAction: "none" }}
      onPointerDown={onPointerDown}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        resizePanes(paneId, share + (e.key === "ArrowLeft" ? -0.05 : 0.05));
      }}
    />
  );
}
