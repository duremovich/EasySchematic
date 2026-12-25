import { useEffect, useRef, useState } from "react";
import { usePdfPagePick } from "../insertImage";

type Asking = NonNullable<ReturnType<typeof usePdfPagePick.getState>["asking"]>;

/** Asks which page of a PDF to put on the canvas (#186). */
export default function PdfPageDialog() {
  const asking = usePdfPagePick((s) => s.asking);
  return asking ? <PickPage {...asking} /> : null;
}

function PickPage({ name, pdf, pick }: Asking) {
  const [page, setPage] = useState(1);
  /** What is in the page box, which may be half typed. */
  const [typed, setTyped] = useState("1");
  const [failed, setFailed] = useState(false);
  const preview = useRef<HTMLDivElement>(null);

  const goTo = (to: number) => {
    const next = Math.min(pdf.pageCount, Math.max(1, to));
    setPage(next);
    setTyped(String(next));
  };

  useEffect(() => {
    let current = true;
    pdf.draw(page, 1100).then((canvas) => {
      if (!current) return;
      canvas.className = "max-w-full max-h-full border border-[var(--color-border)]";
      preview.current?.replaceChildren(canvas);
      setFailed(false);
    }).catch(() => { if (current) { preview.current?.replaceChildren(); setFailed(true); } });
    return () => { current = false; };
  }, [pdf, page]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      pick(null);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [pick]);

  const button = "px-3 py-1.5 text-xs rounded border border-[var(--color-border)] hover:bg-[var(--color-surface-hover)] transition-colors cursor-pointer text-[var(--color-text)] disabled:opacity-40 disabled:cursor-default";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={() => pick(null)}>
      <form
        role="dialog"
        aria-label="Choose a page"
        className="bg-white border border-[var(--color-border)] rounded-lg shadow-2xl w-[min(760px,calc(100%-2rem))] flex flex-col"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); pick(page); }}
      >
        <div className="px-5 py-3 border-b border-[var(--color-border)] text-sm font-semibold text-[var(--color-text-heading)] truncate">
          Choose a page from {name}
        </div>
        <div className="relative h-[min(520px,60vh)] p-4">
          <div ref={preview} className="w-full h-full flex items-center justify-center" />
          {failed && <p className="absolute inset-0 flex items-center justify-center text-xs text-[var(--color-text-muted)]">This page can't be shown.</p>}
        </div>
        <div className="flex items-center gap-2 px-5 py-3 border-t border-[var(--color-border)] text-xs text-[var(--color-text)]">
          <button type="button" className={button} disabled={page === 1} onClick={() => goTo(page - 1)}>Previous</button>
          <button type="button" className={button} disabled={page === pdf.pageCount} onClick={() => goTo(page + 1)}>Next</button>
          <label className="flex items-center gap-1.5">
            Page
            <input
              autoFocus
              inputMode="numeric"
              className="w-12 px-1.5 py-1 border border-[var(--color-border)] rounded bg-white text-center"
              value={typed}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                setTyped(e.target.value);
                const n = Number(e.target.value);
                if (Number.isInteger(n) && n >= 1 && n <= pdf.pageCount) setPage(n);
              }}
              onBlur={() => setTyped(String(page))}
            />
            of {pdf.pageCount}
          </label>
          <span className="flex-1" />
          <button type="button" className={button} onClick={() => pick(null)}>Cancel</button>
          <button type="submit" disabled={failed} className="px-3 py-1.5 text-xs rounded bg-blue-600 text-white hover:bg-blue-700 cursor-pointer disabled:opacity-40">Add page {page}</button>
        </div>
      </form>
    </div>
  );
}
