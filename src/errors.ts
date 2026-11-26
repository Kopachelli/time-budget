/** Thrown when work exceeds its deadline. */
export class DeadlineExceededError extends Error {
  readonly budget: string;
  readonly elapsedMs: number;
  readonly limitMs: number;
  constructor(budget: string, elapsedMs: number, limitMs: number) {
    super(`deadline exceeded for ${budget}: ${elapsedMs}ms > ${limitMs}ms`);
    this.name = 'DeadlineExceededError';
    this.budget = budget;
    this.elapsedMs = elapsedMs;
    this.limitMs = limitMs;
  }
}
