// End-to-end acceptance spec. Boots the compiled API in-process on a random port and
// runs every acceptance check in order. Requires `npm run build -w apps/api` and a
// freshly seeded database (demo data). Run with: npm run test:e2e
import { test, before, after } from 'node:test';
import { createRequire } from 'node:module';
import { makeContext, steps } from '../../../scripts/acceptance.mjs';

const require = createRequire(import.meta.url);
let app;
let ctx;

before(async () => {
  process.env.BACHS_WEBHOOK_SECRET ||= 'whsec_acceptance_only_not_a_real_secret';
  const { createApp } = require('../dist/main.js');
  app = await createApp();
  await app.listen(0);
  const { port } = app.getHttpServer().address();
  ctx = makeContext(`http://127.0.0.1:${port}`);
});

after(async () => {
  await app?.close();
});

let broken = false;
for (const [name, fn] of steps) {
  test(name, async (t) => {
    if (broken) return t.skip('an earlier step failed');
    try {
      await fn(ctx);
    } catch (e) {
      broken = true;
      throw e;
    }
  });
}
