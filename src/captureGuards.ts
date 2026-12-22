/**
 * Guards for canvas captures (image and PDF export, and the MCP bridge's
 * capture_screenshot): one at a time, and none can hang for good.
 */

/** How long a visible tab gets to deliver an animation frame before the fallback runs. */
const FRAME_FALLBACK_MS = 250;

/**
 * Make requestAnimationFrame callbacks run even if no frame is ever drawn: a hidden tab
 * suspends frames, and html-to-image waits for one before it paints the bitmap. Each
 * callback still runs exactly once, on a real frame when there is one. Returns a restore
 * function.
 */
export function installFrameFallback(): () => void {
  const origRequest = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  // Our own ids, counted down so they can't collide with the browser's.
  let nextId = -1;
  const frames = new Map<number, number>();

  const request = (cb: FrameRequestCallback): number => {
    const id = nextId--;
    const run = () => {
      if (!timers.has(id)) return; // already ran, or cancelled
      clearTimeout(timers.get(id));
      timers.delete(id);
      const frame = frames.get(id);
      frames.delete(id);
      if (frame !== undefined) origCancel.call(globalThis, frame);
      cb(performance.now());
    };
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    timers.set(id, setTimeout(run, hidden ? 0 : FRAME_FALLBACK_MS));
    frames.set(id, origRequest.call(globalThis, run));
    return id;
  };
  const cancel = (id: number) => {
    if (!timers.has(id)) {
      origCancel.call(globalThis, id);
      return;
    }
    clearTimeout(timers.get(id));
    timers.delete(id);
    const frame = frames.get(id);
    frames.delete(id);
    if (frame !== undefined) origCancel.call(globalThis, frame);
  };
  globalThis.requestAnimationFrame = request;
  globalThis.cancelAnimationFrame = cancel;
  return () => {
    // Callbacks already queued still run: their timers outlive the restore.
    globalThis.requestAnimationFrame = origRequest;
    globalThis.cancelAnimationFrame = origCancel;
  };
}

/** `promise`, or a rejection with the signal's reason as soon as it aborts. The promise
 *  itself can't be stopped; its late result (or failure) is ignored. */
export function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/** A capture restyles the whole document, moves the canvas and patches a prototype while it
 *  runs, so exports and MCP screenshots take turns. */
let captureQueue: Promise<unknown> = Promise.resolve();

/** Run `job` once every earlier capture has finished. A job that never settles would block
 *  all later ones, so it must bound its waits (see stallSignal). Don't nest calls. */
export function runExclusiveCapture<T>(job: () => Promise<T>): Promise<T> {
  const run = captureQueue.then(job);
  captureQueue = run.catch(() => undefined);
  return run;
}

/** How long an export may sit with the page idle before it counts as stuck. */
export const EXPORT_STALL_SECONDS = 180;

/**
 * A signal that aborts when an export is stuck: html-to-image never settles if the browser
 * can't decode its picture. Only seconds in which the tab is visible and responding count,
 * so a huge schematic that keeps the page busy, or a tab left in the background (which draws
 * no frames), isn't cut short. Call `done` when the work ends.
 */
export function stallSignal(): { signal: AbortSignal; done: () => void } {
  const abort = new AbortController();
  let seconds = 0;
  const timer = setInterval(() => {
    if (document.visibilityState === "hidden" || ++seconds < EXPORT_STALL_SECONDS) return;
    clearInterval(timer);
    abort.abort(new Error("the browser stopped responding to the export. The schematic may be too large to render."));
  }, 1000);
  return { signal: abort.signal, done: () => clearInterval(timer) };
}
