import { AsyncLocalStorage } from 'async_hooks';

/**
 * What happens to a call while another one is still running:
 * - `allow`: both run at the same time
 * - `skip`: the new one does not run
 * - `queue`: the new one waits, all of them run one after another
 */
export type Overlap = 'allow' | 'skip' | 'queue';

export interface OverlapOptions {
  /** What to do with a call while another one is running, `allow` by default */
  overlap?: Overlap;

  /** Longest time in milliseconds that `stop()` waits for running calls, 30 seconds by default */
  stopTimeout?: number;
}

/** Result of a call that did not run */
export const SKIPPED = Symbol('skipped');

/**
 * Runs functions and keeps track of those that are not finished yet. An error frees the
 * place as well.
 */
export class CoreTaskRunner {
  private readonly overlap: Overlap;

  private readonly running = new Map<object, Promise<unknown>>();

  private waiting: ((run: boolean) => void)[] = [];

  private isTaken = false;

  /** Set within a call, also in everything it calls */
  private readonly inside = new AsyncLocalStorage<object>();

  constructor(overlap: Overlap = 'allow') {
    if (!['allow', 'skip', 'queue'].includes(overlap)) {
      throw new Error(`Unknown overlap: ${overlap}`);
    }
    this.overlap = overlap;
  }

  isActive(): boolean {
    return this.running.size > 0;
  }

  /** @returns the result of the function, or {@link SKIPPED} if it did not run */
  async run<T>(fn: () => Promise<T>): Promise<T | typeof SKIPPED> {
    if (this.overlap === 'skip' && this.isActive()) {
      return SKIPPED;
    }
    if (this.overlap === 'queue') {
      const isNext = this.isTaken
        ? await new Promise<boolean>((resolve) => {
            this.waiting.push(resolve);
          })
        : true;
      if (!isNext) {
        return SKIPPED;
      }
      this.isTaken = true;
    }
    const call = {};
    const task = this.inside.run(call, async () => fn());
    this.running.set(call, task);
    try {
      return await task;
    } finally {
      this.running.delete(call);
      const next = this.waiting.shift();
      if (next) {
        // The place stays taken, a new call cannot get in between
        next(true);
      } else {
        this.isTaken = false;
      }
    }
  }

  /**
   * Drop the calls that are waiting, and wait for the running ones
   * @param timeout longest time in milliseconds
   * @returns false if some are still running. Within a call it does not wait for itself.
   */
  async finish(timeout: number): Promise<boolean> {
    this.waiting.splice(0).forEach((next) => next(false));
    const call = this.inside.getStore();
    if (!this.isActive() || (call && this.running.has(call))) {
      return true;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.allSettled(this.running.values()).then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), timeout);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
