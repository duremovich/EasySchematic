import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { placeSubmenu } from "../contextMenuPlacement";
import { SubmenuLevel, SubmenuLevelContext, type SubmenuHandle } from "../submenuLevel";

interface Props {
  /** The label shown on the parent-menu row. */
  label: ReactNode;
  /** The submenu body — typically a series of buttons. */
  children: ReactNode;
  /** Optional min-width for the submenu panel (defaults to 160px to match the parent menu). */
  minWidth?: number;
}

const HOVER_CLOSE_GRACE_MS = 250;
// Slack (px) used to bridge the hair-line seam between the trigger and the
// flyout, and to forgive imprecise pointer positions right on an edge.
const HOVER_TOLERANCE = 6;
// A sibling submenu's trigger must be rested on this long before it takes over
// from the one that is open. Without it, the diagonal traverse from a trigger
// into its flyout grazes the next trigger row and opens that submenu on top.
const SIBLING_OPEN_INTENT_MS = 200;

/** Hover-to-open submenu used inside context menus. The submenu panel renders
 *  as its own fixed-position div (not nested visually inside the parent), and
 *  uses the same flip/clamp logic as the top-level menu so it never escapes
 *  the viewport.
 *
 *  Staying open is governed geometrically (#177): while the flyout is open we
 *  watch the real pointer position and keep it open as long as the cursor is
 *  over the trigger row, over the flyout, or in the corridor bridging the two.
 *  Only once the pointer has actually left that whole region for a short grace
 *  period does it close. This survives the two cases a relatedTarget/onMouseLeave
 *  scheme misses: the sub-pixel (or scrollbar-width) seam between the trigger and
 *  the flyout, and a slow diagonal traverse that grazes sibling menu rows on the
 *  way in. */
export default function MenuSubmenu({ label, children, minWidth = 160 }: Props) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const intentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selfHandle = useRef<SubmenuHandle>({ close: () => {} });
  const level = useContext(SubmenuLevelContext);
  const [childLevel] = useState(() => new SubmenuLevel(level));
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number; maxHeight?: number; ready: boolean }>({
    x: 0,
    y: 0,
    ready: false,
  });

  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  const scheduleClose = () => {
    if (closeTimer.current) return; // a close is already pending
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      setOpen(false);
    }, HOVER_CLOSE_GRACE_MS);
  };

  const cancelIntent = () => {
    if (intentTimer.current) {
      clearTimeout(intentTimer.current);
      intentTimer.current = null;
    }
  };

  const openNow = () => {
    cancelClose();
    cancelIntent();
    level.claim(selfHandle.current);
    // Reset ready only when opening from closed so the panel hides until the
    // layout effect re-measures (prevents a flash at the previous position).
    // Re-entering the trigger while already open must NOT hide it — a hidden
    // panel stops receiving pointer events and would then close on us.
    if (!open) setPos((p) => ({ ...p, ready: false }));
    setOpen(true);
  };

  // Entering the trigger opens at once, unless a sibling submenu is open: then the
  // pointer has to rest here briefly, so merely passing over this row doesn't steal it.
  const onTriggerEnter = () => {
    if (level.isFree(selfHandle.current)) {
      openNow();
      return;
    }
    cancelIntent();
    intentTimer.current = setTimeout(() => {
      intentTimer.current = null;
      openNow();
    }, SIBLING_OPEN_INTENT_MS);
  };

  useEffect(() => {
    const handle = selfHandle.current;
    handle.close = () => {
      cancelClose();
      setOpen(false);
    };
    return () => {
      cancelIntent();
      level.release(handle);
    };
  }, [level]);

  useEffect(() => {
    if (!open) level.release(selfHandle.current);
  }, [open, level]);

  // Keep-open region = trigger rect ∪ flyout rect ∪ the horizontal corridor at
  // the trigger's row that spans across to the flyout (bridges any seam/gap,
  // whatever its width). Everything is padded by HOVER_TOLERANCE.
  const pointerIsInside = (x: number, y: number): boolean => {
    const t = triggerRef.current?.getBoundingClientRect();
    const s = submenuRef.current?.getBoundingClientRect();
    const tol = HOVER_TOLERANCE;
    const within = (r: DOMRect) =>
      x >= r.left - tol && x <= r.right + tol && y >= r.top - tol && y <= r.bottom + tol;
    if (t && within(t)) return true;
    if (s && within(s)) return true;
    if (t && s) {
      // Corridor: a band at the trigger's vertical extent spanning horizontally
      // from the leftmost to the rightmost edge of the two rects, so the pointer
      // can never fall "between" the trigger and the flyout.
      const bandTop = t.top - tol;
      const bandBottom = t.bottom + tol;
      const bandLeft = Math.min(t.left, s.left) - tol;
      const bandRight = Math.max(t.right, s.right) + tol;
      if (y >= bandTop && y <= bandBottom && x >= bandLeft && x <= bandRight) return true;
    }
    return false;
  };

  // While open, drive open/close purely from the pointer's real position.
  useEffect(() => {
    if (!open) return;
    const onMove = (e: MouseEvent) => {
      // A nested flyout renders inside this one's panel but is positioned outside its
      // rect, so the pointer being over any of the panel's DOM also counts as inside.
      const overPanel = e.target instanceof Node && !!submenuRef.current?.contains(e.target);
      if (childLevel.held || overPanel || pointerIsInside(e.clientX, e.clientY)) cancelClose();
      else scheduleClose();
    };
    document.addEventListener("mousemove", onMove);
    return () => {
      document.removeEventListener("mousemove", onMove);
      cancelClose();
    };
  }, [open, childLevel]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !submenuRef.current) return;
    const { x, y, maxHeight, side } = placeSubmenu(
      triggerRef.current.getBoundingClientRect(),
      submenuRef.current.getBoundingClientRect(),
      window.innerWidth,
      window.innerHeight,
      level.side,
    );
    childLevel.openedOn(side);

    // Measure-then-position pattern: we have to read DOM rects first, then
    // commit the resolved coordinates as state so the panel rerenders in place.
    setPos({ x, y, maxHeight, ready: true });
  }, [open, level, childLevel]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-blue-50 hover:text-blue-700 cursor-pointer flex items-center justify-between gap-2"
        onMouseEnter={onTriggerEnter}
        onMouseLeave={cancelIntent}
        onClick={(e) => e.stopPropagation()}
      >
        <span>{label}</span>
        <span className="text-gray-400">▶</span>
      </button>
      {open && (
        <div
          ref={submenuRef}
          className="fixed z-50 bg-white border border-gray-300 rounded shadow-lg py-1"
          style={{
            left: pos.x,
            top: pos.y,
            minWidth,
            maxHeight: pos.maxHeight,
            overflowY: pos.maxHeight ? "auto" : undefined,
            visibility: pos.ready ? "visible" : "hidden",
          }}
          onMouseEnter={cancelClose}
          onClick={(e) => e.stopPropagation()}
        >
          <SubmenuLevelContext.Provider value={childLevel}>{children}</SubmenuLevelContext.Provider>
        </div>
      )}
    </>
  );
}
