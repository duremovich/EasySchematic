import { create } from "zustand";
import { fitPicture, prepareImage, type PreparedImage } from "./canvasImages";
import type { PdfPages } from "./pdfPages";
import { useSchematicStore } from "./store";
import { addToActiveView } from "./paneStore";

/** Sharp enough to read the small text on a drawing sheet. */
const PDF_LONG_SIDE = 4000;

export const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);
export const isPictureFile = (file: File) => file.type.startsWith("image/") || isPdf(file);

/** The PDF whose page is being picked, for PdfPageDialog. `pick` takes null for "none". */
export const usePdfPagePick = create<{ asking: { name: string; pdf: PdfPages; pick: (page: number | null) => void } | null }>(
  () => ({ asking: null }),
);

const askForPage = (name: string, pdf: PdfPages) => new Promise<number | null>((resolve) => {
  usePdfPagePick.setState({
    asking: { name, pdf, pick: (page) => { usePdfPagePick.setState({ asking: null }); resolve(page); } },
  });
});

/** Null when the user picked no page. */
async function preparePdf(file: File): Promise<(PreparedImage & { name: string }) | null> {
  const { openPdf } = await import("./pdfPages");
  const pdf = await openPdf(file);
  try {
    const page = pdf.pageCount === 1 ? 1 : await askForPage(file.name, pdf);
    if (page === null) return null;
    const drawn = await pdf.draw(page, PDF_LONG_SIDE);
    const name = pdf.pageCount === 1 ? file.name : `${file.name}, page ${page}`;
    return { ...(await fitPicture(drawn, drawn.width, drawn.height, PDF_LONG_SIDE)), name };
  } finally {
    pdf.close();
  }
}

function problemWith(file: File, err: unknown): string {
  if (!isPdf(file)) return `Couldn't add ${file.name}. Use a PNG, JPG, WebP, SVG or PDF file.`;
  if (err instanceof Error && err.name === "PasswordException") return `Couldn't add ${file.name} because it needs a password to open.`;
  if (!navigator.onLine) return `Couldn't add ${file.name}. Adding a PDF needs an internet connection.`;
  return `Couldn't read ${file.name}. It may be damaged.`;
}

/** Reads picture and PDF files and puts them on the canvas, each a step further along. */
export async function insertImageFiles(files: File[], center: { x: number; y: number }) {
  const { docSeq, addToast } = useSchematicStore.getState();
  for (const [i, file] of files.entries()) {
    try {
      const picture = isPdf(file) ? await preparePdf(file) : { ...(await prepareImage(file)), name: file.name };
      const state = useSchematicStore.getState();
      if (state.docSeq !== docSeq) return; // another schematic was opened meanwhile
      if (picture) addToActiveView(() => state.addImage(picture, { x: center.x + i * 32, y: center.y + i * 32 }));
    } catch (err) {
      console.error(`Couldn't add ${file.name}:`, err);
      addToast(problemWith(file, err), "error");
    }
  }
}
