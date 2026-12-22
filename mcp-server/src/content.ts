/**
 * Turn a bridge command result into MCP tool content. Results carrying an
 * `image: { mimeType, data }` field (capture_screenshot) become an image block the
 * client can show to the model, plus the remaining fields as JSON text; everything
 * else stays a single JSON text block.
 */
export type ToolContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

interface ImageResult {
  image: { mimeType: string; data: string };
  [key: string]: unknown;
}

function isImageResult(v: unknown): v is ImageResult {
  if (!v || typeof v !== "object") return false;
  const img = (v as { image?: unknown }).image;
  return !!img && typeof img === "object"
    && typeof (img as { data?: unknown }).data === "string"
    && typeof (img as { mimeType?: unknown }).mimeType === "string"
    && (img as { mimeType: string }).mimeType.startsWith("image/");
}

export function toToolContent(result: unknown): ToolContent[] {
  if (isImageResult(result)) {
    const { image, ...meta } = result;
    return [
      { type: "image", data: image.data, mimeType: image.mimeType },
      { type: "text", text: JSON.stringify(meta, null, 2) },
    ];
  }
  return [{ type: "text", text: JSON.stringify(result, null, 2) }];
}
