/** What became of one requested save. */
export type SaveOutcome<R> =
  /** This content is in place and nothing newer is waiting. */
  | { status: "saved"; result: R }
  /** A newer save to the same place takes over, and that one reports the result. */
  | { status: "superseded" }
  | { status: "failed"; error: unknown; newerQueued: boolean };

interface Job<T, C, R> {
  target: T;
  content: C;
  resolve: (outcome: SaveOutcome<R>) => void;
}

interface Lane<T, C, R> {
  target: T;
  /** The one save waiting for the running one. A newer save replaces it. */
  next: Job<T, C, R> | null;
  /** Resolves when the lane empties: whether the last save worked. */
  done: Promise<boolean>;
}

export interface SaveNotices<T> {
  /** How long a save may run before `onStillSaving`. */
  slowMs: number;
  /** A save is taking long, or another was requested while it runs. A save can hang for good
   *  (a dropped network drive), and later ones then wait behind it, so the user must hear. */
  onStillSaving: (target: T) => void;
  onFinished: (target: T) => void;
}

/**
 * Runs saves to the same place strictly one after another, so a slow older save can't land
 * on top of a newer one. Saves that pile up skip straight to the latest. Different places
 * don't wait for each other, and a failed save doesn't hold up the ones behind it.
 */
export function createSaveQueue<T, C, R>(
  isSamePlace: (a: T, b: T) => boolean | Promise<boolean>,
  write: (target: T, content: C) => Promise<R>,
  notices: SaveNotices<T>,
) {
  /** Places with a save running right now. */
  const lanes: Lane<T, C, R>[] = [];
  // Comparing places can be async, so lookups take turns to keep saves in the order requested.
  let lookup: Promise<void> = Promise.resolve();

  function withLane(target: T, use: (lane: Lane<T, C, R> | undefined) => void) {
    lookup = lookup.then(async () => {
      let found: Lane<T, C, R> | undefined;
      for (const lane of [...lanes]) {
        if (lane.target === target || (await isSamePlace(lane.target, target))) {
          found = lane;
          break;
        }
      }
      // It may have finished while we were comparing.
      use(found && lanes.includes(found) ? found : undefined);
    });
  }

  async function run(lane: Lane<T, C, R>, first: Job<T, C, R>): Promise<boolean> {
    let job: Job<T, C, R> | null = first;
    let worked = false;
    while (job) {
      let outcome: SaveOutcome<R>;
      const { target } = job;
      const slow = setTimeout(() => notices.onStillSaving(target), notices.slowMs);
      try {
        const result = await write(job.target, job.content);
        outcome = lane.next ? { status: "superseded" } : { status: "saved", result };
      } catch (error) {
        outcome = { status: "failed", error, newerQueued: lane.next !== null };
      }
      clearTimeout(slow);
      notices.onFinished(target);
      worked = outcome.status !== "failed";
      job.resolve(outcome);
      job = lane.next;
      lane.next = null;
    }
    lanes.splice(lanes.indexOf(lane), 1);
    return worked;
  }

  return {
    /** Never rejects. Pass finished content: it may be written well after this call. */
    save(target: T, content: C): Promise<SaveOutcome<R>> {
      return new Promise((resolve) => {
        const job = { target, content, resolve };
        withLane(target, (busy) => {
          if (busy) {
            busy.next?.resolve({ status: "superseded" });
            busy.next = job;
            notices.onStillSaving(target);
            return;
          }
          const lane: Lane<T, C, R> = { target, next: null, done: Promise.resolve(true) };
          lanes.push(lane);
          lane.done = run(lane, job);
        });
      });
    },

    /** Wait, up to `slowMs`, until no save to this place is running or waiting. `onWait` is
     *  called when there is one. */
    settled(target: T, onWait: () => void): Promise<"settled" | "failed" | "stuck"> {
      return new Promise((resolve) => {
        const limit = setTimeout(() => resolve("stuck"), notices.slowMs);
        withLane(target, async (busy) => {
          if (busy) onWait();
          const worked = busy ? await busy.done : true;
          clearTimeout(limit);
          resolve(worked ? "settled" : "failed");
        });
      });
    },
  };
}
