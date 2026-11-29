import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUndoQueue, UNDO_MS, type Waiting } from './undo';

describe('undo queue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const answer = (key: string): Waiting & { save: ReturnType<typeof vi.fn<() => Promise<void>>> } => ({
    key,
    message: key,
    save: vi.fn(async () => {}),
  });

  it('saves only after the wait', async () => {
    const shown: (string | null)[] = [];
    const queue = createUndoQueue((waiting) => shown.push(waiting?.key ?? null));
    const a = answer('a');
    queue.hold(a);

    await vi.advanceTimersByTimeAsync(UNDO_MS - 1);
    expect(a.save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(a.save).toHaveBeenCalledTimes(1);
    expect(shown).toEqual(['a', null]);
  });

  it('never saves an answer that was undone', async () => {
    const queue = createUndoQueue(() => {});
    const a = answer('a');
    queue.hold(a);

    expect(queue.undo()?.key).toBe('a');
    await vi.advanceTimersByTimeAsync(UNDO_MS * 2);
    await queue.flush();
    expect(a.save).not.toHaveBeenCalled();
    expect(queue.undo()).toBeNull();
  });

  it('saves the earlier answer at once when another is given', async () => {
    const queue = createUndoQueue(() => {});
    const a = answer('a');
    const b = answer('b');
    queue.hold(a);
    queue.hold(b);

    expect(a.save).toHaveBeenCalledTimes(1);
    expect(b.save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(UNDO_MS);
    expect(a.save).toHaveBeenCalledTimes(1);
    expect(b.save).toHaveBeenCalledTimes(1);
  });

  it('saves what is waiting when the screen is left, and only once', async () => {
    const queue = createUndoQueue(() => {});
    const a = answer('a');
    queue.hold(a);

    await queue.flush();
    await vi.advanceTimersByTimeAsync(UNDO_MS * 2);
    expect(a.save).toHaveBeenCalledTimes(1);
  });
});
