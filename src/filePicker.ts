/**
 * What became of a native file picker (File System Access API). Dismissing it rejects with
 * AbortError; every other rejection means the browser never let the user choose (company
 * policy, a blocked frame, no recent click), which must not pass for a cancel (#492).
 */
export type PickOutcome<T> =
  | { status: "picked"; value: T }
  | { status: "cancelled" }
  | { status: "blocked" };

let pickerOpen = false;

/** Show a picker. While one is already open this does nothing and reports a cancel: the
 *  browser refuses a second one, which would otherwise look like a block. */
export async function runPicker<T>(pick: () => Promise<T>): Promise<PickOutcome<T>> {
  if (pickerOpen) return { status: "cancelled" };
  pickerOpen = true;
  try {
    return { status: "picked", value: await pick() };
  } catch (err) {
    if ((err as { name?: unknown } | null)?.name === "AbortError") return { status: "cancelled" };
    console.warn("The browser's file picker failed:", err);
    return { status: "blocked" };
  } finally {
    pickerOpen = false;
  }
}
