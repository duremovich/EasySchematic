import { createSaveQueue } from "./saveQueue";
import { canvasImagesLoaded, canvasImagesLoading } from "./canvasImages";
import { useSchematicStore } from "./store";
import { checkSession, saveSchematicToCloud, updateSchematicInCloud } from "./templateApi";
import type { SchematicFile } from "./types";

/** How long a save may run before we tell the user, and how long Open waits for one. */
const STILL_SAVING_MS = 10_000;

const currentJson = () => JSON.stringify(useSchematicStore.getState().exportToJSON(), null, 2);

/** Repeated presses refresh the message instead of piling up copies of it. */
function showNotice(message: string, type: "info" | "error" = "info", durationMs = 8000) {
  clearNotice(message);
  useSchematicStore.getState().addToast(message, type, durationMs);
}

function clearNotice(message: string) {
  const { toasts, removeToast } = useSchematicStore.getState();
  for (const t of toasts) if (t.message === message) removeToast(t.id);
}

const reasonOf = (error: unknown) => (error instanceof Error ? ` ${error.message}` : "");

const inMB = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Why the cloud refused a save. When it was too big because of pictures (#186), says so. */
function cloudReasonOf(error: unknown, json: string): string {
  if (!(error instanceof Error && error.message.startsWith("Schematic too large"))) return reasonOf(error);
  const { nodes } = JSON.parse(json) as SchematicFile;
  const pictures = nodes.reduce((sum, n) => sum + (n.type === "image" ? (n.data.src?.length ?? 0) : 0), 0);
  if (pictures === 0) return reasonOf(error);
  return ` It is ${inMB(new Blob([json]).size)} and the limit is 10 MB. Its pictures take up ${inMB(pictures)}. Remove a picture, or save to a file instead.`;
}

/** The last save that failed and left the schematic on screen with nowhere it is saved. */
let lastFailure: { savingTo: string } | null = null;

// ─── Files ───────────────────────────────────────────────────────

async function writeFile(handle: FileSystemFileHandle, json: string): Promise<void> {
  const writable = await handle.createWritable();
  try {
    await writable.write(json);
    // The file on disk only changes here.
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => {});
    throw err;
  }
}

/** Picking the same file twice gives two handles, so ask the browser whether they match. */
async function isSameFile(a: FileSystemFileHandle, b: FileSystemFileHandle): Promise<boolean> {
  try {
    return await a.isSameEntry(b);
  } catch {
    return false;
  }
}

const stillSavingTo = (handle: FileSystemFileHandle) =>
  `Still saving to ${handle.name}. If this doesn't finish, use Save As.`;

const fileSaves = createSaveQueue(isSameFile, writeFile, {
  slowMs: STILL_SAVING_MS,
  onStillSaving: (handle) => showNotice(stillSavingTo(handle)),
  onFinished: (handle) => clearNotice(stillSavingTo(handle)),
});

/**
 * Save the schematic, as it is now, to a file and tell the user how it went. Returns false
 * when it failed and the schematic on screen still needs somewhere to be saved.
 */
export async function saveToFile(handle: FileSystemFileHandle): Promise<boolean> {
  if (canvasImagesLoading()) await canvasImagesLoaded(); // or the file would lack them
  // Taken now rather than when the write starts: by then another schematic may be open.
  const json = currentJson();
  const outcome = await fileSaves.save(handle, json);
  if (outcome.status === "superseded") return true;

  const store = useSchematicStore.getState();
  // False once the user has moved on to another file (Save As, Open, New).
  const isCurrent = store.fileHandle === handle;

  if (outcome.status === "failed") {
    store.addToast(`Couldn't save to ${handle.name}.${reasonOf(outcome.error)}`, "error");
    if (outcome.newerQueued || !isCurrent) return true;
    lastFailure = { savingTo: handle.name };
    return false;
  }

  if (!isCurrent) {
    store.addToast(`Saved to ${handle.name}`, "success", 1500);
    return true;
  }
  // Write confirmed: resume autosave if a failed hydrate paused it (#240). Only now, because
  // arming it before the write settles would clobber the recoverable copy on failure.
  store.resumeAutosave();
  if (currentJson() === json) {
    store.addToast("Saved", "success", 1500);
  } else {
    store.addToast("Saved, but changes made during the save aren't in the file yet. Save again to include them.", "info", 5000);
  }
  return true;
}

// ─── Cloud ───────────────────────────────────────────────────────

/** Identifies the schematic on screen, to tell later whether it is still the one open. */
function currentDocument() {
  const { docSeq, fileHandle } = useSchematicStore.getState();
  return { docSeq, fileHandle };
}

/** Open, New and the like raise docSeq. Picking a new file (Save As) detaches from the cloud,
 *  so that counts as moving on too; merely forgetting a file after a failed save doesn't. */
function isStillOpen(doc: ReturnType<typeof currentDocument>): boolean {
  const now = currentDocument();
  return now.docSeq === doc.docSeq && (now.fileHandle === null || now.fileHandle === doc.fileHandle);
}

interface CloudCopy {
  /** Null until the first save has created it. */
  id: string | null;
  doc: ReturnType<typeof currentDocument>;
}

class SignedOutError extends Error {}

async function writeCloud(copy: CloudCopy, json: string) {
  // Checked in here because two checks can finish out of order.
  if (!(await checkSession())) throw new SignedOutError();
  const data: unknown = JSON.parse(json);
  if (copy.id) return updateSchematicInCloud(copy.id, data);

  const created = await saveSchematicToCloud(data);
  copy.id = created.id;
  // Never link whatever else is open by now: its next save would overwrite this copy.
  if (isStillOpen(copy.doc)) {
    useSchematicStore.getState().setCloudSchematicId(created.id);
  } else {
    const { name } = data as { name: string };
    useSchematicStore.getState().addToast(`Saved "${name}" to the cloud as a separate copy. The schematic now open isn't linked to it.`, "success");
  }
  return created;
}

const STILL_SAVING_CLOUD =
  "Still saving to the cloud. If this doesn't finish, use Save As to keep a copy on your computer.";

const cloudSaves = createSaveQueue(
  (a: CloudCopy, b: CloudCopy) => a.id !== null && a.id === b.id,
  writeCloud,
  {
    slowMs: STILL_SAVING_MS,
    onStillSaving: () => showNotice(STILL_SAVING_CLOUD),
    onFinished: () => clearNotice(STILL_SAVING_CLOUD),
  },
);

/** The cloud copy being created right now. A second save of the same schematic joins it
 *  instead of creating another. */
let creating: CloudCopy | null = null;

/** Save the schematic, as it is now, to its cloud copy, creating one if it has none. */
export async function saveToCloud(): Promise<"saved" | "superseded" | "failed" | "signed-out"> {
  if (canvasImagesLoading()) await canvasImagesLoaded();
  const json = currentJson();
  const { cloudSchematicId: id, schematicName } = useSchematicStore.getState();
  const doc = currentDocument();
  let copy: CloudCopy;
  if (id) copy = { id, doc };
  else if (creating && isStillOpen(creating.doc)) copy = creating;
  else copy = creating = { id: null, doc };

  const outcome = await cloudSaves.save(copy, json);
  if (outcome.status === "superseded") return "superseded";
  // After a failure, a newer save may still be waiting to create it.
  if (creating === copy && !(outcome.status === "failed" && outcome.newerQueued)) creating = null;

  const store = useSchematicStore.getState();
  if (outcome.status === "failed") {
    if (!outcome.newerQueued && isStillOpen(doc) && !store.fileHandle) lastFailure = { savingTo: "the cloud" };
    if (outcome.error instanceof SignedOutError) {
      // checkSession also answers null when it can't reach the server.
      showNotice(`"${schematicName}" wasn't saved to the cloud, because we couldn't confirm you're signed in.`, "error");
      return "signed-out";
    }
    store.addToast(`Couldn't save "${schematicName}" to the cloud.${cloudReasonOf(outcome.error, json)}`, "error", 10_000);
    return "failed";
  }
  // Another schematic may have been opened meanwhile; this result isn't about that one.
  if (store.cloudSchematicId === copy.id && isStillOpen(doc)) {
    store.setCloudSavedAt(outcome.result.updated_at);
    // Work is durable in the cloud, so it is safe to resume autosave if a failed
    // hydrate had paused it (#240).
    store.resumeAutosave();
  }
  return "saved";
}

// ─── Opening ─────────────────────────────────────────────────────

/**
 * Call when the user asks to open something, before they pick it. Loading through the result
 * first waits for a save still going to the same place, which would otherwise give us the
 * older version. It tells the user and returns null, leaving the current schematic alone,
 * when that save fails or is stuck, when any save of the current schematic failed since they
 * asked, or when they changed it during the wait.
 */
export function prepareOpen() {
  let failureBefore = lastFailure;

  async function open<R>(
    name: string,
    settled: (onWait: () => void) => ReturnType<typeof fileSaves.settled>,
    stillSaving: string,
    load: () => Promise<R>,
  ): Promise<R | null> {
    const { docSeq } = useSchematicStore.getState();
    const before = currentJson();
    const waiting = `Finishing the save to ${name} before opening…`;
    let waited = false;
    const saves = await settled(() => {
      waited = true;
      showNotice(waiting, "info", STILL_SAVING_MS);
    });
    clearNotice(waiting);

    const store = useSchematicStore.getState();
    if (store.docSeq !== docSeq) return null; // something else was opened while we waited
    if (saves === "stuck") {
      clearNotice(stillSaving);
      store.addToast(`${name} is still being saved, so it wasn't opened. Your current schematic is unchanged. If the save doesn't finish, keep your work with Save As, then reload the page to open ${name}.`, "info", 12000);
      return null;
    }
    if (saves === "failed" || lastFailure !== failureBefore) {
      const failed = saves === "failed" ? name : lastFailure!.savingTo;
      failureBefore = lastFailure; // they have been told, so asking again opens it
      store.addToast(`Nothing was opened, because saving to ${failed} failed. Your current schematic is unchanged. Use Save As to keep it.`, "error");
      return null;
    }

    const loaded = await load();
    if (waited && currentJson() !== before) {
      store.addToast(`${name} wasn't opened, because the current schematic changed while its save was finishing. Your changes are still here. Save them, then open ${name} again.`, "info", 8000);
      return null;
    }
    return loaded;
  }

  return {
    file: (handle: FileSystemFileHandle): Promise<File | null> =>
      open(handle.name, (onWait) => fileSaves.settled(handle, onWait), stillSavingTo(handle), () => handle.getFile()),
    cloud: <R>(id: string, name: string, load: () => Promise<R>): Promise<R | null> =>
      open(`"${name}"`, (onWait) => cloudSaves.settled({ id, doc: currentDocument() }, onWait), STILL_SAVING_CLOUD, load),
  };
}
