import { getDocument, GlobalWorkerOptions, OPS, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import PdfWorker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker";

/** Reads PDF pages as pictures (#186). Big, so import it only once someone picks a PDF. */
export interface PdfPages {
  pageCount: number;
  /** Draws a page, counted from 1, with its longer side this many pixels, or a little fewer. */
  draw: (page: number, longSide: number) => Promise<HTMLCanvasElement>;
  close: () => void;
}

/** Largest surface to draw on, in pixels a side. Browsers allow more, but it takes memory. */
const MAX_SURFACE = 8000;
/** The reader crops a pattern tile bigger than both this and the canvas it draws on. */
const TILE_LIMIT = 3000;

/** How big the page's largest pattern tile is, at a scale of 1. Some print drivers put a logo in
 *  a tile wider than the page, so the canvas has to have room for it or the logo is lost. */
async function largestTile(page: PDFPageProxy): Promise<{ width: number; height: number }> {
  const { fnArray, argsArray } = await page.getOperatorList();
  let width = 0, height = 0;
  fnArray.forEach((fn: number, i: number) => {
    if ((fn !== OPS.setFillColorN && fn !== OPS.setStrokeColorN) || argsArray[i][0] !== "TilingPattern") return;
    const [, , , matrix, [x0, y0, x1, y1]] = argsArray[i];
    const [a, b, c, d] = matrix ?? [1, 0, 0, 1];
    const scale = Math.max(Math.hypot(a, b), Math.hypot(c, d));
    width = Math.max(width, scale * (x1 - x0));
    height = Math.max(height, scale * (y1 - y0));
  });
  return { width, height };
}

export async function openPdf(file: File): Promise<PdfPages> {
  GlobalWorkerOptions.workerPort ??= new PdfWorker();
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    // The live site's security header blocks both of these. The reader does without.
    useWasm: false,
    isEvalSupported: false,
    // Served by the pdfReaderFiles plugin in vite.config.ts.
    cMapUrl: "/pdfjs/cmaps/",
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
  });
  const doc = await task.promise.catch((err: unknown) => {
    void task.destroy();
    throw err;
  });
  let last: PDFPageProxy | null = null;
  return {
    pageCount: doc.numPages,
    draw: async (number, longSide) => {
      const page = await doc.getPage(number);
      // Frees a page's pictures only on moving to another: some damaged scans decode just once.
      if (last !== page) last?.cleanup();
      last = page;
      const full = page.getViewport({ scale: 1 });
      const fullSide = Math.max(full.width, full.height);
      const drawAt = async (scale: number, tile = { width: 0, height: 0 }) => {
        const viewport = page.getViewport({ scale });
        const width = Math.max(1, Math.round(viewport.width)), height = Math.max(1, Math.round(viewport.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(width, Math.min(MAX_SURFACE, Math.ceil(tile.width * scale) + 1));
        canvas.height = Math.max(height, Math.min(MAX_SURFACE, Math.ceil(tile.height * scale) + 1));
        await page.render({ canvas, viewport }).promise;
        if (canvas.width === width && canvas.height === height) return canvas;
        const trimmed = Object.assign(document.createElement("canvas"), { width, height });
        trimmed.getContext("2d")!.drawImage(canvas, 0, 0);
        return trimmed;
      };

      const scale = longSide / fullSide;
      const drawn = await drawAt(scale);
      // Only now, as reading the page's contents before drawing it is what spoils those scans.
      const tile = await largestTile(page);
      if (tile.width * scale <= Math.max(TILE_LIMIT, drawn.width) && tile.height * scale <= Math.max(TILE_LIMIT, drawn.height)) {
        return drawn;
      }
      return drawAt(Math.min(scale, Math.max(TILE_LIMIT / fullSide, (MAX_SURFACE - 2) / Math.max(tile.width, tile.height))), tile);
    },
    close: () => void task.destroy(),
  };
}
