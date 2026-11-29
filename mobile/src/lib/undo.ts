// An answer waits a few seconds before it is saved, so it can be taken back.
// Nothing is written until then, so there is nothing to reverse: no sync rows,
// no stored pairs. Framework-free, so the timing is testable.

export interface Waiting {
  /** What was answered, so its card can be brought back. */
  key: string;
  /** What the undo bar says happened. */
  message: string;
  save: () => Promise<void>;
}

export const UNDO_MS = 6000;

export function createUndoQueue(onChange: (waiting: Waiting | null) => void, delayMs: number = UNDO_MS) {
  let waiting: Waiting | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const take = () => {
    clearTimeout(timer);
    const taken = waiting;
    waiting = null;
    if (taken) onChange(null);
    return taken;
  };

  /** Saves what is waiting now, e.g. when the screen is left. */
  const flush = async () => {
    await take()?.save();
  };

  return {
    /** Only the latest answer can be undone: an earlier one is saved at once. */
    hold(next: Waiting) {
      void flush();
      waiting = next;
      onChange(next);
      timer = setTimeout(() => void flush(), delayMs);
    },
    /** Drops the waiting answer unsaved and says which it was. */
    undo: take,
    flush,
  };
}
