import { prepareImage } from "./canvasImages";
import { useSchematicStore } from "./store";

/** Reads picture files and puts them on the canvas, each a step further along. */
export async function insertImageFiles(files: File[], center: { x: number; y: number }) {
  const { docSeq, addToast } = useSchematicStore.getState();
  for (const [i, file] of files.entries()) {
    try {
      const picture = await prepareImage(file);
      const state = useSchematicStore.getState();
      if (state.docSeq !== docSeq) return; // another schematic was opened meanwhile
      state.addImage({ ...picture, name: file.name }, { x: center.x + i * 32, y: center.y + i * 32 });
    } catch {
      addToast(`Couldn't add ${file.name}. Use a PNG, JPG, WebP or SVG picture.`, "error");
    }
  }
}
