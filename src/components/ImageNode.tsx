import { memo } from "react";
import { NodeResizer, type NodeProps } from "@xyflow/react";
import type { ImageNode as ImageNodeType } from "../types";
import { useCanvasImages } from "../canvasImages";
import { useSchematicStore } from "../store";

/** A picture behind the devices and cables (#186). */
function ImageNodeComponent({ data, selected }: NodeProps<ImageNodeType>) {
  const src = useCanvasImages((s) => s.srcs[data.imageId]);
  return (
    <>
      <NodeResizer
        isVisible={!!selected && !data.locked}
        keepAspectRatio
        minWidth={40}
        minHeight={40}
        onResizeStart={() => useSchematicStore.getState().pushSnapshot()}
        onResizeEnd={() => useSchematicStore.getState().reparentAllDevices({ skipUndo: true })}
      />
      <div className={`w-full h-full ${selected ? "outline outline-1 outline-blue-400" : ""}`}>
        {src ? (
          <img src={src} alt={data.name ?? ""} draggable={false} className="block w-full h-full" style={{ opacity: (data.opacity ?? 100) / 100 }} />
        ) : src === null ? (
          <div className="w-full h-full flex items-center justify-center text-center text-xs p-2 border border-dashed border-[var(--color-border)] text-[var(--color-text-muted)]">
            {data.name ? `${data.name}: picture not found` : "Picture not found"}
          </div>
        ) : null}
      </div>
    </>
  );
}

export default memo(ImageNodeComponent);
