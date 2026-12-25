/**
 * Makes sure the canvas is really drawn in Inter.
 *
 * Labels are sized by the browser in whatever font the page has, while exports carry their own
 * copy of Inter. If the page's copy didn't load (an ad blocker or privacy setting that blocks web
 * fonts, a dropped request), the canvas falls back to the system font, and an export then draws
 * slightly wider text into boxes measured for the other font: names lose their last letters and
 * room titles wrap. Fetching the file ourselves isn't treated as a web font request, so it gets through.
 */
const FACES = [
  { weight: "400", url: "/fonts/Inter-Regular.ttf" },
  { weight: "700", url: "/fonts/Inter-Bold.ttf" },
] as const;

/** A font request that never answers must not hold an export up. */
const LOAD_TIMEOUT_MS = 5_000;

const withTimeout = <T>(promise: Promise<T>) =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Timed out loading Inter")), LOAD_TIMEOUT_MS)),
  ]);

const isLoaded = (weight: string) =>
  [...document.fonts].some((f) =>
    // Firefox keeps the quotes around the family name.
    f.family.replace(/["']/g, "") === "Inter" && f.weight === weight && f.status === "loaded");

async function ensureFace({ weight, url }: (typeof FACES)[number]): Promise<boolean> {
  await withTimeout(document.fonts.load(`${weight} 12px Inter`)).catch(() => undefined);
  if (isLoaded(weight)) return true;
  try {
    const res = await withTimeout(fetch(url));
    if (!res.ok) return false;
    const face = new FontFace("Inter", await withTimeout(res.arrayBuffer()), { weight, style: "normal" });
    await face.load();
    document.fonts.add(face);
    return true;
  } catch {
    return false;
  }
}

let pending: Promise<boolean> | null = null;

/** Resolves once Inter is in use on the page, or false if it can't be. Never rejects; a failed
 *  attempt is tried again on the next call. */
export function ensureInterFont(): Promise<boolean> {
  if (typeof document === "undefined" || !document.fonts || typeof FontFace === "undefined") return Promise.resolve(false);
  pending ??= Promise.all(FACES.map(ensureFace)).then((loaded) => {
    const ok = loaded.every(Boolean);
    if (!ok) pending = null;
    return ok;
  });
  return pending;
}
