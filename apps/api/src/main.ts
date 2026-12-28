import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { assertConfig, config } from './config';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';

/** Builds the API. Used by the local server, by Vercel (api/index.js) and by the tests. */
export async function createApp() {
  assertConfig();
  // rawBody lets the Bachs webhook verify its HMAC against the exact bytes received.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    logger: ['error', 'warn', 'log'],
  });
  // Behind a proxy, read the real visitor address.
  app.set('trust proxy', 1);
  // Security headers.
  app.use(helmet());
  // Read cookies.
  app.use(cookieParser());
  // Accept bodies up to 3 MB.
  app.useBodyParser('json', { limit: '3mb' });
  // Check all input, and refuse unknown fields.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  // Friendly database errors.
  app.useGlobalFilters(new PrismaExceptionFilter());
  // Close cleanly on shutdown.
  app.enableShutdownHooks();
  return app;
}

// bootstrap: start the server.
async function bootstrap() {
  const app = await createApp();
  await app.listen(config.port);
  new Logger('Bootstrap').log(`NexCove Ledger API listening on :${config.port}`);
}

// Only when run directly, not when imported.
if (require.main === module) {
  bootstrap().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
