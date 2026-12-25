import { create } from "zustand";
import type { SchematicNode } from "./types";

/**
 * Pictures on the schematic (#186).
 *
 * The drawing holds only a picture's id. The picture itself would fill the few megabytes the
 * browser gives the autosave, so it is kept in memory and in a database of its own. Saved
 * files and cloud copies do carry the pictures, on the image nodes, so they open anywhere.
 */
const DB_NAME = "easyschematic-images";
const STORE = "images";
/** A picture no drawing opened in this browser has used for this long is removed. */
const UNUSED_MS = 180 * 24 * 60 * 60 * 1000;

interface StoredImage { id: string; src: string; usedAt: number }

/** Picture by id; null once it is known to be missing, absent while it is still loading. */
export const useCanvasImages = create<{ srcs: Record<string, string | null> }>(() => ({ srcs: {} }));

const setSrcs = (srcs: Record<string, string | null>) =>
  useCanvasImages.setState((s) => ({ srcs: { ...s.srcs, ...srcs } }));

/** Only pictures held in the file itself: a link would tell its server who opened the drawing. */
const isPicture = (src: unknown): src is string =>
  typeof src === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(src);

/** The same picture gets the same id, so opening a file again doesn't store it twice. */
export function imageIdOf(src: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `img-${src.length.toString(36)}-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

let db: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((err) => { db = null; throw err; });
  return db;
}

async function inStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const tx = (await openDb()).transaction(STORE, mode);
  const req = run(tx.objectStore(STORE));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

let onNotKept: () => void = () => {};
/** Called when the browser wouldn't store a picture, so only saving the drawing keeps it. */
export function whenImageNotKept(callback: () => void) { onNotKept = callback; }

/** Takes a picture in and returns its id. */
export function addImageSrc(src: string): string {
  const id = imageIdOf(src);
  setSrcs({ [id]: src });
  inStore("readwrite", (s) => s.put({ id, src, usedAt: Date.now() } satisfies StoredImage)).catch(() => onNotKept());
  return id;
}

const loading = new Map<string, Promise<void>>();
export const canvasImagesLoading = () => loading.size > 0;
/** Settles once every picture asked for so far has loaded or turned out to be missing. */
export const canvasImagesLoaded = async () => { await Promise.all(loading.values()); };

function loadImage(id: string) {
  if (useCanvasImages.getState().srcs[id] || loading.has(id)) return;
  loading.set(id, (async () => {
    try {
      const found = await inStore<StoredImage>("readonly", (s) => s.get(id));
      setSrcs({ [id]: found?.src ?? null });
      if (found) await inStore("readwrite", (s) => s.put({ ...found, usedAt: Date.now() }));
    } catch {
      if (!useCanvasImages.getState().srcs[id]) setSrcs({ [id]: null });
    } finally {
      loading.delete(id);
    }
  })());
}

/** Moves the pictures of a drawing being opened out of it, and looks up those it only names. */
export function takeImagesOut(nodes: SchematicNode[]): SchematicNode[] {
  return nodes.map((n) => {
    if (n.type !== "image") return n;
    const { src, ...data } = n.data;
    if (isPicture(src)) return { ...n, data: { ...data, imageId: addImageSrc(src) } };
    loadImage(data.imageId);
    return src === undefined ? n : { ...n, data };
  });
}

/** Puts the pictures back on the image nodes, for a file or a cloud copy. */
export function putImagesIn(nodes: SchematicNode[]): SchematicNode[] {
  const { srcs } = useCanvasImages.getState();
  return nodes.map((n) => {
    const src = n.type === "image" ? srcs[n.data.imageId] : null;
    return src ? { ...n, data: { ...n.data, src } } as SchematicNode : n;
  });
}

/** Clears out pictures long unused. Run once the open drawing's own have been looked up. */
export async function removeUnusedImages(now = Date.now()) {
  await canvasImagesLoaded();
  const { srcs } = useCanvasImages.getState();
  await inStore("readwrite", (store) => {
    store.openCursor().onsuccess = (e) => {
      const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
      if (!cursor) return;
      const { id, usedAt } = cursor.value as StoredImage;
      if (now - usedAt > UNUSED_MS && !srcs[id]) cursor.delete();
      cursor.continue();
    };
  }).catch(() => {});
}

// ─── Reading a picture file ──────────────────────────────────────

/** Sharp enough for a floorplan on a large sheet. */
const MAX_EDGE = 3000;
/** Cloud copies may be 10 MB in all, and a picture grows by a third inside a file. */
const MAX_BYTES = 1.5 * 1024 * 1024;

const readAsDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

export interface PreparedImage { src: string; width: number; height: number }

/** Reads a picture file, scaled down if it is too big to keep in a drawing. */
export async function prepareImage(file: File): Promise<PreparedImage> {
  // Not an object URL: the live site's security header only lets pictures load from data URLs.
  const original = await readAsDataUrl(file);
  const img = new Image();
  img.src = original;
  await img.decode();
  // A drawing without a size of its own (some SVGs) comes out as 0.
  const width = img.naturalWidth || 1000, height = img.naturalHeight || 1000;
  const isVector = file.type === "image/svg+xml";
  if ((file.type === "image/png" || file.type === "image/webp") && file.size <= MAX_BYTES && Math.max(width, height) <= MAX_EDGE) {
    return { src: original, width, height };
  }
  return fitPicture(img, width, height, MAX_EDGE, isVector);
}

/** Scales a picture down until it is small enough to keep. A vector one starts at full size. */
export async function fitPicture(
  picture: CanvasImageSource, width: number, height: number, maxEdge: number, isVector = false,
): Promise<PreparedImage> {
  for (let edge = maxEdge; edge >= 700; edge *= 0.75) {
    const scale = isVector ? edge / Math.max(width, height) : Math.min(1, edge / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
    // Where WebP can't be written this gives a PNG, which only fits when smaller.
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.9));
    if (blob && blob.size <= MAX_BYTES) return { src: await readAsDataUrl(blob), width, height };
  }
  throw new Error("too big");
}
