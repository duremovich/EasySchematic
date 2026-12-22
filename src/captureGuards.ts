/**
 * Guards that keep a canvas capture from hanging while the tab is in the background
 * (the MCP bridge's capture_screenshot runs while the user is looking at Claude).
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
