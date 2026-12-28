import './src/env';
import path from 'node:path';
import { defineConfig } from 'prisma/config';

// Neon gives two addresses: the app uses the pooled one, migrations need the direct one.
if (process.env.DATABASE_URL_UNPOOLED) process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED;

// Where Prisma finds things.
export default defineConfig({
  schema: path.join('prisma', 'schema.prisma'),
  migrations: {
    path: path.join('prisma', 'migrations'),
    seed: 'ts-node --transpile-only prisma/seed.ts',
  },
});
