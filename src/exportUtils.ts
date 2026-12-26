import { type ReactFlowInstance, getViewportForBounds } from "@xyflow/react";
import { toBlob, toSvg } from "html-to-image";
import { freezeSvgColors } from "./freezeSvgColors";
import { ensureInterFont } from "./interFont";
import { describeExportError, scrubXmlIllegalDom } from "./exportCapturePrep";
import { useSchematicStore } from "./store";
import { boundsWithPortAddresses } from "./portAddressLabel";
import { usePortAddressPlan } from "./portAddressStore";
import { activeViewportElement } from "./paneStore";
import { OUTSIDE_VIEW_CLASS } from "./roomViews";
import { abortable, installFrameFallback, runExclusiveCapture, stallSignal } from "./captureGuards";

export const EXPORT_PADDING = 40;

export interface RasterBudget {
  /** Longest allowed side of the output bitmap. */
  maxDimensionPx: number;
  /** Total allowed pixels of the output bitmap. */
  maxAreaPx: number;
}

// Image-download budget: caps the raster so a large capture can't demand a
// multi-gigapixel canvas — pixelRatio 4 over the full schematic bounds was
// allocating GBs and near-crashing 8GB machines (#383). Kept deliberately
// tighter than the PDF page budget (pdfExport.ts): full-schematic bounds are
// unbounded in a way paper sizes never are. The area cap additionally bounds
// captures big in BOTH dimensions (12000×12000 alone would be a 576MB bitmap).
const IMAGE_RASTER_BUDGET: RasterBudget = {
  maxDimensionPx: 12000,
  maxAreaPx: 64_000_000,
};

/** Largest pixelRatio that keeps a widthPx×heightPx capture inside the budget.
 *  One formula shared by image and PDF export — the budgets differ on purpose
 *  (see each budget's rationale), the math must not. May fall below 1 for
 *  outsized captures — downsampling the output is the point. */
export function capExportPixelRatio(
  target: number,
  widthPx: number,
  heightPx: number,
  budget: RasterBudget = IMAGE_RASTER_BUDGET,
): number {
  return Math.min(
    target,
    budget.maxDimensionPx / Math.max(widthPx, heightPx),
    Math.sqrt(budget.maxAreaPx / (widthPx * heightPx)),
  );
}

interface ExportOptions {
  pixelRatio?: number;
  format?: "png" | "svg";
  backgroundColor?: string;
}

/** A rectangle in flow (canvas) coordinates. */
export interface FlowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The smallest rectangle holding `base` and every one of `rects`. */
export function unionRects(base: FlowRect, rects: readonly FlowRect[]): FlowRect {
  let { x, y } = base;
  let right = x + base.width;
  let bottom = y + base.height;
  for (const r of rects) {
    x = Math.min(x, r.x);
    y = Math.min(y, r.y);
    right = Math.max(right, r.x + r.width);
    bottom = Math.max(bottom, r.y + r.height);
  }
  return { x, y, width: right - x, height: bottom - y };
}

/** Where the drawn cables and their labels are, in flow coordinates (#491). Read off the
 *  canvas itself: label sizes exist nowhere else. Stub tags are nodes, so not included. */
export function measureCables(viewportEl: HTMLElement): FlowRect[] {
  const rects: FlowRect[] = [];
  for (const path of viewportEl.querySelectorAll<SVGPathElement>(".react-flow__edge-path")) {
    const box = path.getBBox();
    if (!(box.width > 0 || box.height > 0)) continue; // not routed yet: nothing drawn
    const half = (parseFloat(getComputedStyle(path).strokeWidth) || 0) / 2;
    rects.push({ x: box.x - half, y: box.y - half, width: box.width + half * 2, height: box.height + half * 2 });
  }
  const labels = viewportEl.querySelectorAll<HTMLElement>("[data-cable-label]");
  if (labels.length > 0) {
    // On screen the viewport's own box starts at the flow origin, scaled by the zoom.
    const origin = viewportEl.getBoundingClientRect();
    const zoom = new DOMMatrixReadOnly(getComputedStyle(viewportEl).transform).a;
    for (const label of labels) {
      const r = label.getBoundingClientRect();
      rects.push({
        x: (r.left - origin.left) / zoom,
        y: (r.top - origin.top) / zoom,
        width: r.width / zoom,
        height: r.height / zoom,
      });
    }
  }
  return rects;
}

export interface FlowCaptureOptions {
  /** Requested pixel ratio; capped by `budget` (may fall below 1 to downsample). */
  pixelRatio: number;
  format: "png" | "svg";
  backgroundColor: string;
  budget?: RasterBudget;
  /** Capture even if the tab is hidden, where the browser draws no animation frames. */
  worksHidden?: boolean;
  /** Give up (and put the canvas styling back) when this aborts. */
  signal?: AbortSignal;
}

export interface FlowCaptureResult {
  /** null when the browser couldn't encode the raster (canvas too large). */
  blob: Blob | null;
  /** Logical capture size in CSS px (the bitmap is this × pixelRatio). */
  width: number;
  height: number;
  pixelRatio: number;
}

/** Render the schematic canvas cropped to `bounds` (flow coordinates, padded by
 *  EXPORT_PADDING) into an image blob. Shared by File → Export and the MCP
 *  capture_screenshot tool; call it inside runExclusiveCapture. Throws if the canvas isn't
 *  mounted or the capture fails. */
export async function captureFlowRegion(
  bounds: FlowRect,
  options: FlowCaptureOptions,
): Promise<FlowCaptureResult> {
  const { format, backgroundColor, budget = IMAGE_RASTER_BUDGET, signal } = options;

  // Target dimensions with padding
  const width = bounds.width + EXPORT_PADDING * 2;
  const height = bounds.height + EXPORT_PADDING * 2;

  // Compute viewport that fits the region into our export area
  const viewport = getViewportForBounds(bounds, width, height, 0.5, 2, 0);

  const viewportEl = activeViewportElement();
  if (!viewportEl) throw new Error("The schematic canvas is not mounted.");

  // The canvas has to be laid out in the font the capture draws with.
  await abortable(ensureInterFont(), signal);

  const effectivePixelRatio = capExportPixelRatio(options.pixelRatio, width, height, budget);

  // Firefox returns `undefined` from getPropertyValue() for unrecognized CSS
  // properties, but html-to-image calls .trim() on the result without a null
  // check. Patch it to return '' instead while html-to-image runs.
  const origGetPropertyValue = CSSStyleDeclaration.prototype.getPropertyValue;
  CSSStyleDeclaration.prototype.getPropertyValue = function (prop) {
    return origGetPropertyValue.call(this, prop) ?? '';
  };

  // Undone in reverse order, however the capture ends.
  const restores: (() => void)[] = [
    () => { CSSStyleDeclaration.prototype.getPropertyValue = origGetPropertyValue; },
  ];
  try {
    if (options.worksHidden) restores.push(installFrameFallback());

    // Force light-mode colors during capture — see [data-export-capturing] in index.css
    document.documentElement.setAttribute("data-export-capturing", "");
    restores.push(() => document.documentElement.removeAttribute("data-export-capturing"));
    // Let the style override flush before html-to-image reads computed styles
    await abortable(new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    ), signal);

    // Freeze var(--color-…) strokes to concrete colors so Chromium's html-to-image
    // clone keeps the connection lines (#173).
    restores.push(freezeSvgColors(viewportEl));
    // XML-illegal characters in labels make the serialized SVG ill-formed; the
    // capture then rejects with a bare Event (see exportCapturePrep.ts).
    restores.push(scrubXmlIllegalDom(viewportEl));

    const captureOptions = {
      backgroundColor,
      width,
      height,
      pixelRatio: format === "svg" ? 1 : effectivePixelRatio,
      style: {
        width: `${width}px`,
        height: `${height}px`,
        transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
      },
    };
    let blob: Blob | null;
    if (format === "svg") {
      const dataUrl = await abortable(toSvg(viewportEl, captureOptions), signal);
      const svgText = decodeURIComponent(
        dataUrl.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""),
      );
      blob = new Blob([svgText], { type: "image/svg+xml" });
    } else {
      blob = await abortable(toBlob(viewportEl, captureOptions), signal);
    }
    return { blob, width, height, pixelRatio: captureOptions.pixelRatio };
  } finally {
    for (const restore of restores.reverse()) restore();
  }
}

/** Bounds of `nodes` for an image capture, with room for the port addresses while they're shown. */
export function captureBounds(rf: ReactFlowInstance, nodes: ReturnType<ReactFlowInstance["getNodes"]>): FlowRect {
  const bounds = rf.getNodesBounds(nodes);
  if (!useSchematicStore.getState().showPortAddresses) return bounds;
  return boundsWithPortAddresses(bounds, usePortAddressPlan.getState().addresses, new Set(nodes.map((n) => n.id)));
}

export async function exportImage(
  reactFlowInstance: ReactFlowInstance,
  options: ExportOptions = {},
) {
  const {
    pixelRatio = 3,
    format = "png",
    backgroundColor = "#ffffff",
  } = options;

  // From a room's tab, a picture of that room: the rest is on the canvas, but hidden.
  const nodes = reactFlowInstance.getNodes().filter((n) => !n.className?.includes(OUTSIDE_VIEW_CLASS));
  if (nodes.length === 0) return;
  const viewportEl = activeViewportElement();
  if (!viewportEl) return;

  const nodeBounds = captureBounds(reactFlowInstance, nodes);

  // Download from a Blob, never a base64 data URL: the URL doubles the image in
  // memory as a giant string, and Chrome silently drops data-URL downloads past
  // ~2MB — both bite on exactly the large schematics of #383.
  let blob: Blob | null;
  try {
    ({ blob } = await runExclusiveCapture(async () => {
      const bounds = unionRects(nodeBounds, measureCables(viewportEl));
      const stall = stallSignal();
      try {
        return await captureFlowRegion(bounds, { pixelRatio, format, backgroundColor, signal: stall.signal });
      } finally {
        stall.done();
      }
    }));
  } catch (err) {
    // Callers fire-and-forget exportImage: without this, a failed capture is
    // an unhandled rejection with no feedback at all.
    console.error(`${format.toUpperCase()} export failed:`, err);
    useSchematicStore
      .getState()
      .addToast(`${format.toUpperCase()} export failed — ${describeExportError(err)}`, "error");
    return;
  }
  // canvas.toBlob resolves null when the browser can't encode the raster (iOS
  // Safari caps canvas area well below our own limits) — say so instead of a
  // silent no-op.
  if (!blob) {
    useSchematicStore
      .getState()
      .addToast("Export failed — the schematic is too large for this browser to render as an image.", "error");
    return;
  }

  // Trigger download
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.download = `schematic.${format}`;
  link.href = url;
  link.click();
  // The click only queues the download; revoke after it has been picked up.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
