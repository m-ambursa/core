#!/usr/bin/env node
// Smoke test: runs the acceptance checks against a running API (default http://localhost:4000).
// Needs a freshly seeded database with demo data (SEED_DEMO=true) and PAYSTACK_VERIFY_WEBHOOKS=false.
import { runAll } from './acceptance.mjs';

const base = process.argv[2] ?? process.env.API_URL ?? 'http://localhost:4000';
console.log(`NexCove Ledger smoke test → ${base}`);
const health = await fetch(`${base}/health`).catch(() => null);
if (!health?.ok) {
  console.error('The API is not reachable. Start it with `npm run dev:api` and try again.');
  process.exit(1);
}
const failed = await runAll(base);
console.log(failed ? `\n${failed} check failed.` : '\nAll acceptance checks passed.');
process.exit(failed ? 1 : 0);
