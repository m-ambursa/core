#!/usr/bin/env node
// Smoke test: runs the acceptance checks against a running API (default http://localhost:4000).
// Needs a freshly seeded database with demo data (SEED_DEMO=true) and BACHS_WEBHOOK_SECRET set.
import { runAll } from './acceptance.mjs';

// The API to test.
const base = process.argv[2] ?? process.env.API_URL ?? 'http://localhost:4000';
console.log(`NexCove Ledger smoke test → ${base}`);
// Stop early if it is not running.
const health = await fetch(`${base}/health`).catch(() => null);
if (!health?.ok) {
  console.error('The API is not reachable. Start it with `npm run dev:api` and try again.');
  process.exit(1);
}
// Run every check and report.
const failed = await runAll(base);
console.log(failed ? `\n${failed} check failed.` : '\nAll acceptance checks passed.');
process.exit(failed ? 1 : 0);
