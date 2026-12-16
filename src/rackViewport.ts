/** Pan/zoom math for the rack elevation canvas. Screen = canvas * zoom + offset. */

export const RACK_MIN_ZOOM = 0.1;
export const RACK_MAX_ZOOM = 4;

export interface Rect { x: number; y: number; width: number; height: number }
export interface Size { width: number; height: number }
export interface Viewport { x: number; y: number; zoom: number }

export function clampZoom(zoom: number): number {
  return Math.min(RACK_MAX_ZOOM, Math.max(RACK_MIN_ZOOM, zoom));
}

export function unionRects(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  };
}

/** Zoom by `factor`, keeping the canvas point in the middle of the view where it is. */
export function zoomAboutCenter(view: Viewport, size: Size, factor: number): Viewport {
  const zoom = clampZoom(view.zoom * factor);
  const k = zoom / view.zoom;
  const cx = size.width / 2;
  const cy = size.height / 2;
  return { x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k, zoom };
}

/** Put a canvas point in the middle of the view without changing zoom. */
export function centerOn(view: Viewport, size: Size, point: { x: number; y: number }): Viewport {
  return { x: size.width / 2 - point.x * view.zoom, y: size.height / 2 - point.y * view.zoom, zoom: view.zoom };
}

/** Center `bounds` in the view, at the largest zoom (up to 100%) that shows all of it. */
export function fitViewport(bounds: Rect, size: Size, padding = 0.1): Viewport {
  const zoom = clampZoom(Math.min(
    1,
    size.width / (bounds.width * (1 + padding)),
    size.height / (bounds.height * (1 + padding)),
  ));
  return centerOn({ x: 0, y: 0, zoom }, size, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
}
