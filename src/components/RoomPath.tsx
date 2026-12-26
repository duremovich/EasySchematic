import { useMemo } from "react";
import { openTab } from "../paneStore";
import { roomPageId, roomPath, SCHEMATIC_PAGE } from "../roomViews";
import { useSchematicStore } from "../store";

/** Above a room's canvas: the rooms it sits in, each a way back up. */
export default function RoomPath({ paneId, roomId }: { paneId: string; roomId: string }) {
  const pathKey = useSchematicStore((s) => JSON.stringify(roomPath(roomId, s.nodes)));
  const path = useMemo(() => JSON.parse(pathKey) as ReturnType<typeof roomPath>, [pathKey]);
  const steps = [{ page: SCHEMATIC_PAGE, label: "Schematic" }, ...path.map((r) => ({ page: roomPageId(r.id), label: r.label || "Unnamed" }))];
  return (
    <nav
      data-print-hide
      aria-label="Room path"
      className="flex items-center gap-1 px-3 h-6 shrink-0 overflow-hidden whitespace-nowrap text-[11px] bg-[var(--color-surface)] border-b border-[var(--color-border)] text-[var(--color-text-muted)] select-none"
    >
      {steps.map((step, i) =>
        i === steps.length - 1 ? (
          <span key={step.page} aria-current="page" className="truncate font-semibold text-[var(--color-text)]">{step.label}</span>
        ) : (
          <span key={step.page} className="flex items-center gap-1 min-w-0">
            <button
              className="truncate cursor-pointer hover:underline"
              onClick={() => openTab(paneId, step.page, { preview: true })}
            >
              {step.label}
            </button>
            <span aria-hidden>›</span>
          </span>
        ),
      )}
    </nav>
  );
}
