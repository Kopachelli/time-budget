# time-budget

[![npm](https://img.shields.io/npm/v/time-budget)](https://www.npmjs.com/package/time-budget) [![minzip](https://img.shields.io/bundlephobia/minzip/time-budget)](https://bundlephobia.com/package/time-budget) [![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](https://www.npmjs.com/package/time-budget?activeTab=dependencies)

Deadline propagation for async pipelines. Named time budgets with `AbortSignal` integration, remaining-time math, and child budgets that can't outlive their parent. Zero dependencies.

```ts
import { Budget, DeadlineExceededError, withBudget } from 'time-budget';

const budget = new Budget({ ms: 5000, name: 'agent-run' });

// Pass the signal to anything abort-aware (fetch, streams, workers)
const res = await fetch(url, { signal: budget.signal });

// Guard between pipeline stages
budget.check(); // throws DeadlineExceededError if expired

// Or race arbitrary work
const data = await budget.race(slowOperation());

// One-shot form
const result = await withBudget(async (b) => {
  b.check();
  return doWork(b.signal);
}, { ms: 1000, name: 'step' });
```

## Why not `AbortSignal.timeout()` / `p-timeout`?

Those give you a timer. A **budget** gives you a *propagating deadline*: `remaining()` tells downstream stages how much is actually left, `child()` creates sub-budgets bounded by the parent, and `DeadlineExceededError` carries structured context (`budget`, `elapsedMs`, `limitMs`) instead of a bare `TimeoutError`.

## API

```ts
new Budget({ ms, name?, parent?, now? })
budget.signal            // AbortSignal, fires at deadline
budget.remaining()       // ms left (0 when expired)
budget.elapsed()         // ms spent
budget.expired           // boolean
budget.check()           // throwIfExpired
budget.child(ms, name?)  // sub-budget, capped by parent deadline
budget.race(promise)     // reject with DeadlineExceededError on expiry
budget.dispose()         // clear the timer

withBudget(fn, options)  // fresh budget around fn
firstWithBudget(promise[], options)  // Promise.any under one deadline
DeadlineExceededError    // .budget .elapsedMs .limitMs
```

## Notes

- Timers are `unref`'d — an undisposed budget won't hold a Node process open (in tests, keep your own ref'd handle).
- `race()` rejects on expiry but cannot cancel arbitrary promises — pass `budget.signal` into abort-aware APIs for real cancellation.
- `child()` aborts when the parent aborts; a child can never outlive its parent. Listener registrations on the parent are removed when the child settles or is disposed, so long-lived parent budgets don't accumulate listeners.

## Install

```sh
npm install time-budget
```

## Related packages

- [one-flight](https://github.com/Kopachelli/one-flight) — request deduplication
- [effect-ledger](https://github.com/Kopachelli/effect-ledger) — exactly-once execution

All by the same author; zero dependencies, MIT.
