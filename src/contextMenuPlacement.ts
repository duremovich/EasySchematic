/** Where a context menu or one of its flyout submenus lands, given its measured size.
 *  Pure maths, shared by useContextMenuPosition (top-level menus) and MenuSubmenu. */

export interface MenuPlacement {
  x: number;
  y: number;
  /** Set only when the menu fits neither below nor above: it then sticks to the top of
   *  the viewport and scrolls. */
  maxHeight?: number;
}

interface Size {
  width: number;
  height: number;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const VIEWPORT_MARGIN = 8;

/** A top-level menu opens at the click point; it slides left when it would clip the
 *  right edge, opens upward when it would clip the bottom, and falls back to a
 *  top-anchored scrolling menu when it fits neither way. */
export function placeContextMenu(
  desiredX: number,
  desiredY: number,
  menu: Size,
  vw: number,
  vh: number,
  m = VIEWPORT_MARGIN,
): MenuPlacement {
  let x = desiredX;
  let y = desiredY;
  let maxHeight: number | undefined;

  if (x + menu.width + m > vw) x = Math.max(m, vw - menu.width - m);
  if (menu.width + 2 * m > vw) x = m;

  const spaceBelow = vh - desiredY - m;
  const spaceAbove = desiredY - m;
  if (menu.height > spaceBelow) {
    if (menu.height <= spaceAbove) {
      y = desiredY - menu.height;
    } else {
      y = m;
      maxHeight = vh - 2 * m;
    }
  }
  return { x, y, maxHeight };
}

export type FlyoutSide = "right" | "left";

/** A flyout opens beside its trigger row, top-aligned with it: on the `prefer` side
 *  (right by default; a nested flyout passes the side its parent opened on, so a chain
 *  that had to flip keeps stepping away from the edge instead of doubling back over
 *  its parent). It takes the other side when the preferred one has no room, clamps to
 *  the viewport when neither does, and bottom-aligns with the trigger when it would
 *  clip the bottom edge. */
export function placeSubmenu(
  trigger: Box,
  sub: Size,
  vw: number,
  vh: number,
  prefer: FlyoutSide = "right",
  m = VIEWPORT_MARGIN,
): MenuPlacement & { side: FlyoutSide } {
  const right = trigger.right;
  const left = trigger.left - sub.width;
  const fitsRight = right + sub.width + m <= vw;
  const fitsLeft = left >= m;
  let x: number;
  let side: FlyoutSide;
  if (prefer === "right" ? fitsRight : !fitsLeft && fitsRight) {
    x = right;
    side = "right";
  } else if (fitsLeft) {
    x = left;
    side = "left";
  } else {
    x = Math.max(m, vw - sub.width - m);
    side = prefer;
  }

  let y = trigger.top;
  let maxHeight: number | undefined;
  if (y + sub.height + m > vh) {
    const flipped = trigger.bottom - sub.height;
    if (flipped >= m) {
      y = flipped;
    } else {
      y = m;
      maxHeight = vh - 2 * m;
    }
  }
  return { x, y, maxHeight, side };
}
