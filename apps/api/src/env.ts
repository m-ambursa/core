import { config as load } from 'dotenv';
import { resolve } from 'node:path';

/**
 * Loads settings for a run on your own computer. Anything already set wins, then apps/api/.env.
 * Only when neither names a database is .env.local in the project root (written by `neon deploy`) read,
 * so both Neon addresses always come from the same place. Tests never read it: they write to the database.
 */
// Read apps/api/.env.
load();
// No database set, and not testing:
if (!process.env.DATABASE_URL && !process.env.NODE_TEST_CONTEXT) {
  // try .env.local in the project root.
  load({ path: resolve(__dirname, '../../../.env.local') });
}
