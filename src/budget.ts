import { DeadlineExceededError } from './errors.js';

export interface BudgetOptions {
  /** Total budget in ms. Required. */
  ms: number;
  /** Label for error messages. Default 'budget'. */
  name?: string;
  /** Parent budget — child cannot outlive it. */
  parent?: Budget;
  /** Injectable clock (ms). Default Date.now. */
  now?: () => number;
}

/**
 * A named time budget that propagates deadlines through async pipelines.
 *
 * - `signal` aborts when the deadline hits (composable with fetch, etc.)
 * - `remaining()` tells downstream stages how much is left
 * - `check()` / `throwIfExpired()` for cheap guards between steps
 * - `child(ms)` creates a sub-budget bounded by both its own limit and the parent's
 */
export class Budget {
  readonly name: string;
  private readonly limitMs: number;
  private readonly startedAt: number;
  private readonly deadlineAt: number;
  private readonly parent?: Budget;
  private readonly now: () => number;
  private readonly controller = new AbortController();
  private timer?: ReturnType<typeof setTimeout>;
  private parentAbortHandler?: () => void;

  constructor(options: BudgetOptions) {
    if (!(options.ms > 0)) throw new Error('budget ms must be > 0');
    this.name = options.name ?? 'budget';
    this.limitMs = options.ms;
    this.parent = options.parent;
    this.now = options.now ?? Date.now;
    this.startedAt = this.now();
    const parentRemaining = this.parent ? this.parent.remaining() : Infinity;
    const effectiveMs = Math.min(options.ms, parentRemaining);
    this.deadlineAt = this.startedAt + effectiveMs;
    this.arm(effectiveMs);
    // Propagate parent aborts. The listener self-removes on abort ({once}) or
    // when dispose() runs — without that removal, completed children pile up
    // listeners on a long-lived parent (0.1.x leak).
    if (this.parent) {
      if (this.parent.signal.aborted) {
        this.controller.abort(this.parent.signal.reason);
      } else {
        this.parentAbortHandler = () => this.controller.abort(this.parent!.signal.reason);
        this.parent.signal.addEventListener('abort', this.parentAbortHandler, { once: true });
      }
    }
  }

  private arm(ms: number): void {
    if (ms === Infinity) return;
    this.timer = setTimeout(() => this.controller.abort(new DeadlineExceededError(this.name, this.elapsed(), this.limitMs)), ms);
    // Don't keep the process alive for a timer.
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** Milliseconds until the deadline; 0 when expired; Infinity if unbounded (never — ms required). */
  remaining(): number {
    const r = this.deadlineAt - this.now();
    return r > 0 ? r : 0;
  }

  elapsed(): number {
    return this.now() - this.startedAt;
  }

  get expired(): boolean {
    return this.remaining() === 0;
  }

  /** Aborted when the deadline hits OR a parent signal fires. */
  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** Throw DeadlineExceededError if expired. */
  throwIfExpired(): void {
    if (this.expired) throw new DeadlineExceededError(this.name, this.elapsed(), this.limitMs);
  }

  /** Alias for throwIfExpired — reads well between pipeline stages. */
  check(): void {
    this.throwIfExpired();
  }

  /**
   * Create a child budget: expires at min(now + ms, parent deadline).
   * Aborts when this budget aborts.
   */
  child(ms: number, name?: string): Budget {
    return new Budget({ ms, name: name ?? `${this.name}/child`, parent: this });
  }

  /** Race a promise against the deadline. Rejects with DeadlineExceededError. */
  async race<T>(promise: Promise<T>): Promise<T> {
    if (this.expired) throw new DeadlineExceededError(this.name, this.elapsed(), this.limitMs);
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(this.signal.reason ?? new DeadlineExceededError(this.name, this.elapsed(), this.limitMs));
      this.signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (v) => { this.signal.removeEventListener('abort', onAbort); resolve(v); },
        (e) => { this.signal.removeEventListener('abort', onAbort); reject(e); },
      );
    });
  }

  /** Dispose the timer and unlink from the parent. Does not abort in-flight work. */
  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.parentAbortHandler && this.parent) {
      this.parent.signal.removeEventListener('abort', this.parentAbortHandler);
      this.parentAbortHandler = undefined;
    }
  }
}

/** One-shot: run `fn` under a fresh budget. */
export async function withBudget<T>(fn: (budget: Budget) => Promise<T> | T, options: BudgetOptions): Promise<T> {
  const budget = new Budget(options);
  try {
    return await budget.race(Promise.resolve().then(() => fn(budget)));
  } finally {
    budget.dispose();
  }
}

/** Race several promises against one budget; first success wins, all share the deadline. */
export async function firstWithBudget<T>(promises: Promise<T>[], options: BudgetOptions): Promise<T> {
  return withBudget((b) => Promise.any(promises.map((p) => b.race(p))), options);
}
