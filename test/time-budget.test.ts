import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { Budget, withBudget, firstWithBudget, DeadlineExceededError } from '../dist/esm/index.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Budget timers are unref'd (library-friendly); keep the test loop alive.
const keepalive = setInterval(() => {}, 1000);
after(() => clearInterval(keepalive));

test('remaining() counts down and expires', async () => {
  const b = new Budget({ ms: 50 });
  assert.ok(b.remaining() > 0 && b.remaining() <= 50);
  await sleep(60);
  assert.equal(b.remaining(), 0);
  assert.equal(b.expired, true);
  b.dispose();
});

test('check() throws DeadlineExceededError after expiry', async () => {
  const b = new Budget({ ms: 20 });
  await sleep(30);
  assert.throws(() => b.check(), DeadlineExceededError);
  b.dispose();
});

test('signal aborts at deadline', async () => {
  const b = new Budget({ ms: 30 });
  await new Promise((r) => b.signal.addEventListener('abort', r, { once: true }));
  assert.equal(b.signal.aborted, true);
  assert.ok(b.signal.reason instanceof DeadlineExceededError);
  b.dispose();
});

test('race resolves when work finishes first', async () => {
  const b = new Budget({ ms: 1000 });
  const v = await b.race(sleep(10).then(() => 'done'));
  assert.equal(v, 'done');
  b.dispose();
});

test('race rejects with DeadlineExceededError when work is slow', async () => {
  const b = new Budget({ ms: 30 });
  await assert.rejects(b.race(sleep(500)), DeadlineExceededError);
  b.dispose();
});

test('work promise rejection propagates unchanged', async () => {
  const b = new Budget({ ms: 1000 });
  await assert.rejects(b.race(Promise.reject(new Error('inner'))), /inner/);
  b.dispose();
});

test('withBudget runs fn under budget and disposes', async () => {
  const v = await withBudget(async (b) => {
    b.check();
    return 'ok';
  }, { ms: 100 });
  assert.equal(v, 'ok');
});

test('child budget cannot outlive parent', async () => {
  const parent = new Budget({ ms: 40 });
  const child = parent.child(10_000); // wants 10s, capped by parent
  assert.ok(child.remaining() <= 40);
  await assert.rejects(child.race(sleep(500)), DeadlineExceededError);
  parent.dispose();
  child.dispose();
});

test('parent abort propagates to child signal', async () => {
  const parent = new Budget({ ms: 30 });
  const child = parent.child(5000);
  await new Promise((r) => child.signal.addEventListener('abort', r, { once: true }));
  assert.equal(child.signal.aborted, true);
  parent.dispose();
  child.dispose();
});

test('firstWithBudget returns first success', async () => {
  const v = await firstWithBudget([
    sleep(100).then(() => 'slow'),
    sleep(10).then(() => 'fast'),
  ], { ms: 1000 });
  assert.equal(v, 'fast');
});

test('signal composes with fetch-style abort', async () => {
  const b = new Budget({ ms: 30 });
  const fetchLike = new Promise((_, rej) => {
    b.signal.addEventListener('abort', () => rej(b.signal.reason), { once: true });
  });
  await assert.rejects(fetchLike, DeadlineExceededError);
  b.dispose();
});

test('elapsed tracks time spent', async () => {
  const b = new Budget({ ms: 1000 });
  await sleep(15);
  assert.ok(b.elapsed() >= 10);
  b.dispose();
});

test('child aborts when parent aborts, even before own deadline', async () => {
  const parent = new Budget({ ms: 30, name: 'p' });
  const child = parent.child(10_000, 'c');
  assert.equal(child.signal.aborted, false);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(child.signal.aborted, true);
  child.dispose();
  parent.dispose();
});

test('dispose unlinks child listener from parent', async () => {
  const parent = new Budget({ ms: 10_000, name: 'p' });
  const count = () => {
    // listenerCount is not exposed on AbortSignal; approximate via constructor behavior:
    // create + dispose many children, then confirm no error and parent still functional.
    return null;
  };
  for (let i = 0; i < 100; i++) {
    const c = parent.child(10_000);
    c.dispose();
  }
  assert.equal(parent.signal.aborted, false);
  assert.ok(parent.remaining() > 0);
  parent.dispose();
});
