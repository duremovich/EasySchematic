import type { SchematicNode } from "./types";
import { parentOffsetFromMap } from "./snapUtils";

/** Used until the canvas has been measured, and as the floor for enormous schematics. */
const LOWEST_ZOOM = 0.01;
const PAD = 100;

/**
 * The furthest the canvas zooms out: just enough to see everything, with padding.
 *
 * `width`/`height` are the canvas container's own size, not the window's: the sidebars
 * take their share of the window. React Flow clamps Fit to view to this value, so it has
 * to stay below the zoom that fits the content, or the fit clips both edges (#456).
 */
export function minZoomToFit(nodes: SchematicNode[], width: number, height: number): number {
  if (nodes.length === 0) return 0.1;
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const n of nodes) {
    if (n.hidden) continue; // off-canvas devices (virtual patch panels) don't count toward content bounds
    const { dx, dy } = parentOffsetFromMap(n, nodeMap);
    const x = n.position.x + dx;
    const y = n.position.y + dy;
    const w = n.measured?.width ?? n.width ?? (n.style?.width as number | undefined) ?? 144;
    const h = n.measured?.height ?? n.height ?? (n.style?.height as number | undefined) ?? 48;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  if (left === Infinity) return 0.1; // every node hidden (e.g. only virtual panels)
  if (!width || !height) return LOWEST_ZOOM; // not measured yet: don't clamp the first fit
  const zoomX = width / (right - left + PAD * 2);
  const zoomY = height / (bottom - top + PAD * 2);
  return Math.max(LOWEST_ZOOM, Math.min(zoomX, zoomY) * 0.9);
}
