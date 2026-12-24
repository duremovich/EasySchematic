import type { AnnotationNode } from "./types";

/** Smallest shape, by drag or typed. */
export const MIN_SHAPE_WIDTH = 60;
export const MIN_SHAPE_HEIGHT = 40;
const MAX_SHAPE_SIZE = 20000;

/** A shape's size in canvas pixels, to two decimals. */
export function annotationSize(node: AnnotationNode): { width: number; height: number } {
  const round = (v: number) => Math.round(v * 100) / 100;
  return {
    width: round(node.width ?? (node.style?.width as number | undefined) ?? node.measured?.width ?? 200),
    height: round(node.height ?? (node.style?.height as number | undefined) ?? node.measured?.height ?? 100),
  };
}

/** Read typed dimensions (#496): the size, or what is wrong with it. */
export function parseShapeSize(width: string, height: string): { width: number; height: number } | { error: string } {
  const w = width.trim() === "" ? NaN : Number(width);
  const h = height.trim() === "" ? NaN : Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return { error: "Enter a number for width and height." };
  if (w < MIN_SHAPE_WIDTH || h < MIN_SHAPE_HEIGHT) {
    return { error: `The smallest size is ${MIN_SHAPE_WIDTH} × ${MIN_SHAPE_HEIGHT} px.` };
  }
  if (w > MAX_SHAPE_SIZE || h > MAX_SHAPE_SIZE) return { error: `The largest size is ${MAX_SHAPE_SIZE} px.` };
  return { width: w, height: h };
}
