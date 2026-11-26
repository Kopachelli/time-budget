// A payment pipeline where each stage gets a shrinking slice of the budget.
import { Budget, DeadlineExceededError } from '../dist/esm/index.js';

const TOTAL_MS = 800;
const budget = new Budget({ ms: TOTAL_MS, name: 'checkout' });

async function stage(name, workMs, sliceMs) {
  const slice = budget.child(sliceMs, name);
  try {
    const v = await slice.race(
      new Promise((r) => setTimeout(() => r(`${name}:ok`), workMs))
    );
    console.log(v, `(remaining ${Math.round(budget.remaining())}ms)`);
    return v;
  } catch (e) {
    if (e instanceof DeadlineExceededError) {
      console.log(`${name}: SKIPPED — deadline hit`);
      throw e;
    }
    throw e;
  }
}

try {
  await stage('authorize', 100, 400);
  await stage('capture', 200, 400);
  await stage('receipt', 900, 400); // too slow — will lose to parent deadline
} catch (e) {
  console.log('pipeline aborted:', e.message);
}
budget.dispose();
