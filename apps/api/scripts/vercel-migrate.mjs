// Runs during `npm run vercel-build`.
// Applies migrations on production deployments (or on previews with MIGRATE_ON_PREVIEW=true),
// using Neon's direct connection when it is available, then seeds if SEED_ON_DEPLOY=true.
import { execSync } from 'node:child_process';

// Which environment.
const env = process.env.VERCEL_ENV ?? 'development';
// Only production, unless asked.
const shouldMigrate = env === 'production' || process.env.MIGRATE_ON_PREVIEW === 'true';
if (!shouldMigrate) {
  console.log(`[deploy] VERCEL_ENV=${env}: skipping migrations (set MIGRATE_ON_PREVIEW=true to run them).`);
  process.exit(0);
}
// Prefer the direct address.
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
// No database: stop.
if (!url) {
  console.error(
    '[deploy] DATABASE_URL is not set. Connect a Postgres database (for example Neon) to this project.',
  );
  process.exit(1);
}
// run: a command against that database.
const run = (cmd) => execSync(cmd, { stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } });
// Apply migrations.
run('npx prisma migrate deploy');
// Add starter data if asked.
if (process.env.SEED_ON_DEPLOY === 'true') run('npx prisma db seed');
